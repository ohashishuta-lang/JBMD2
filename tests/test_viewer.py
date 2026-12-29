"""Exercise both HTTP listeners on loopback only. Never inspect or bind a LAN IP."""

import io
import json
import socket
import tempfile
import threading
import time
import unittest
from concurrent.futures import ThreadPoolExecutor
from contextlib import redirect_stderr
from pathlib import Path
from unittest.mock import patch
from urllib.error import HTTPError
from urllib.request import ProxyHandler, Request, build_opener

from jbmd.__main__ import main

try:
    import uvicorn
    from jbmd.server import create_app
    from jbmd.viewer import Broadcast, IDLE, LIFETIME, MAX_BODY, validate_update
except ModuleNotFoundError as exc:
    if exc.name.split(".")[0] not in {"uvicorn", "fastapi", "starlette", "pydantic"}:
        raise
    raise unittest.SkipTest("Install the optional console dependencies for this test.") from exc


CONFIG = dict(pattern="swarm", duration=60, gravity=100, seed=247, interval=2,
              delay=2, jitter=3, loss=12, duplicate=15, policy="strict")
FRAME = dict(config=CONFIG, time=18.2, speed=.5, seq=7)
LOCAL = "127.0.0.1"


class ValidationTests(unittest.TestCase):
    def test_opt_in_requires_both_flags_and_separate_port(self):
        with redirect_stderr(io.StringIO()):
            for argv in (["--viewer-host", LOCAL], ["--viewer-port", "8737"],
                         ["--viewer-host", LOCAL, "--viewer-port", "8712"],
                         ["--viewer-host", LOCAL, "--viewer-port", "80"]):
                with self.assertRaises(SystemExit):
                    main(["serve", *argv])
        with patch("jbmd.server.serve") as serve:
            self.assertEqual(main(["serve", "--viewer-host", LOCAL, "--viewer-port", "8737"]), 0)
            self.assertEqual(serve.call_args.kwargs["viewer"], (LOCAL, 8737))

    def test_address_allow_list(self):
        for host in ("localhost", "0.0.0.0", "127.0.0.2", "::", "10.0.0.1:9", "192.0.2.1",
                     "172.32.0.1", "169.254.1.2", "100.64.0.1", "255.255.255.255"):
            with self.subTest(host=host), self.assertRaises(ValueError):
                Broadcast((host, 8888))
        # Constructor validation only, no network I/O.
        for host in (LOCAL, "10.0.0.1", "172.31.2.1", "192.168.0.1"):
            self.assertIsNone(Broadcast((host, 8888)).key)

    def test_numeric_limits_and_no_extra_fields(self):
        for speed in (0, .5, 1, 2, 4, 8):
            self.assertTrue(validate_update(dict(FRAME, speed=speed)))
        for bad in (None, {}, dict(FRAME, notes="x"), dict(FRAME, time=float("nan")),
                    dict(FRAME, time=-1), dict(FRAME, time=61), dict(FRAME, time=False),
                    dict(FRAME, speed=True), dict(FRAME, speed=-1), dict(FRAME, seq=1.0),
                    dict(FRAME, seq=0), dict(FRAME, seq=10**9+1)):
            self.assertFalse(validate_update(bad))
        for name, value in (("seed", 0), ("seed", 1000000), ("loss", 81), ("delay", -1),
                            ("jitter", 7), ("duplicate", 51), ("gravity", 101), ("interval", True),
                            ("duration", 301), ("pattern", []), ("policy", "x"), ("name", "x")):
            self.assertFalse(validate_update(dict(FRAME, config={**CONFIG, name: value})))


class _HttpTest(unittest.TestCase):
    separate = False

    def setUp(self):
        temp = tempfile.TemporaryDirectory()
        self.addCleanup(temp.cleanup)
        sock = socket.socket()
        self.addCleanup(sock.close)
        sock.bind((LOCAL, 0))
        self.local = "http://%s:%d" % sock.getsockname()
        self.remote = self.local
        viewer = None
        if self.separate:
            with socket.socket() as reserve:
                reserve.bind((LOCAL, 0))
                viewer = reserve.getsockname()
                self.remote = "http://%s:%d" % viewer
        app = create_app(Path(temp.name) / "test.db", viewer=viewer)
        self.server = uvicorn.Server(uvicorn.Config(
            app, log_level="error", access_log=False, proxy_headers=False, ws="none"))
        self.thread = threading.Thread(
            target=self.server.run, kwargs={"sockets": [sock]}, daemon=True)
        self.thread.start()
        self.addCleanup(self.shutdown)
        deadline = time.monotonic() + 5
        while not self.server.started:
            if not self.thread.is_alive() or time.monotonic() > deadline:
                self.fail("Local viewer did not start")
            time.sleep(.01)

    def shutdown(self):
        self.server.should_exit = True
        self.thread.join(timeout=10)
        self.assertFalse(self.thread.is_alive())
        if self.separate:
            with socket.socket() as check:
                check.settimeout(1)
                self.assertNotEqual(check.connect_ex((LOCAL, int(self.remote.split(":")[-1]))), 0)

    def request(self, path, *, remote=False, key=None, data=None, status=200, headers=None):
        url = self.remote if remote else self.local
        h = {}
        if data is not None:
            if not isinstance(data, bytes):
                data = json.dumps(data).encode()
            h.update({"Origin": url, "X-JBMD": "1", "Content-Type": "application/json"})
        if key is not None:
            h["X-Viewer-Key"] = key
        req = Request(url + path, data=data, headers={**h, **(headers or {})})
        try:
            response = build_opener(ProxyHandler({})).open(req, timeout=5)
        except HTTPError as error:
            response = error
        with response:
            self.assertEqual(response.status, status, path)
            self.assertEqual(response.headers["Cache-Control"], "no-store")
            if response.headers.get_content_type() == "application/json":
                return json.load(response)
            return response.read()

    def watch(self, key=None, status=200):
        return self.request("/api/watch", remote=True, key=key, status=status)

    def begin(self):
        started = self.request("/api/share/start", data={})
        self.assertTrue(started["active"])
        self.assertEqual(len(started["key"]), 22)
        self.assertEqual(started["url"], self.remote + "/viewer")
        self.assertEqual(started["remaining"], LIFETIME)
        self.assertFalse(started["lan"])
        self.publisher = started["publisher"]
        self.assertNotEqual(started["key"], self.publisher)
        return started["key"]


class LocalViewerTests(_HttpTest):
    def test_separate_publisher_and_reader_codes(self):
        key = self.begin()
        self.assertNotIn("publisher", self.request("/api/share"))
        self.request("/api/share/update", key=key, data=FRAME, status=403)
        self.request("/api/share/stop", key=key, data={}, status=403)
        self.watch(self.publisher, 403)
        self.assertEqual(self.watch(key), {"waiting": True})

    def test_default_local_viewer(self):
        self.assertTrue(self.request("/viewer"))
        key = self.begin()
        self.request("/api/share/update", data=FRAME, key=self.publisher)
        self.assertEqual(self.request("/api/watch", key=key)["seq"], FRAME["seq"])


class ViewerTests(_HttpTest):
    separate = True

    def test_two_readers_reconnect_and_out_of_order_updates(self):
        self.assertEqual(self.request("/api/share"), dict(
            active=False, url=self.remote + "/viewer", lan=False, remaining=0))
        self.watch(status=403)
        key = self.begin()
        self.assertNotIn("key", self.request("/api/share"))
        self.request("/api/share/start", data={}, status=409)
        self.watch("not-a-valid-key", 403)
        self.assertEqual(self.watch(key), {"waiting": True})
        self.request("/api/share/update", data=FRAME, status=403)
        self.request("/api/share/update", key=self.publisher, data=FRAME)
        with ThreadPoolExecutor(max_workers=2) as pool:
            for value in pool.map(self.watch, (key, key)):
                self.assertGreaterEqual(value.pop("age"), 0)
                self.assertEqual(value, FRAME)
        for seq in (7, 6):
            self.request("/api/share/update", key=self.publisher, data=dict(FRAME, seq=seq, time=1))
        self.assertEqual(self.watch(key)["time"], FRAME["time"])
        self.request("/api/share/update", key=self.publisher, data=dict(FRAME, seq=8, time=3))
        self.assertEqual(self.watch(key)["time"], 3)
        self.assertEqual(self.request("/api/runs"), [])

    def test_viewer_map_assets_match_bundle(self):
        files = Path(__file__).resolve().parents[1] / "jbmd" / "static"
        opener = build_opener(ProxyHandler({}))
        for name, mime in (("japan.svg", "image/svg+xml"), ("relief.txt", "text/plain"),
                           ("land.json", "application/json")):
            path = "/" + name
            with self.subTest(name=name), opener.open(self.remote + path, timeout=5) as response:
                self.assertEqual(response.status, 200)
                self.assertEqual(response.headers.get_content_type(), mime)
                self.assertEqual(response.headers["Cache-Control"], "no-store")
                self.assertEqual(response.headers["Cross-Origin-Resource-Policy"], "same-origin")
                self.assertEqual(response.read(), (files / name).read_bytes())
            self.request(path + "?v=1", remote=True, status=403)
            self.request(path, remote=True, data={}, status=403)
            self.request(path, remote=True, headers={"Origin": self.local}, status=403)

    def test_read_only_listener_and_local_origin_check(self):
        for resource in ("/viewer", "/ui.js", "/ui.css"):
            self.assertTrue(self.request(resource, remote=True))
        key = self.begin()
        for path in ("/", "/api/state", "/api/share", "/api/runs", "/api/cases", "/ws",
                     "/docs", "/openapi.json", "/city.json", "/index.html", "/ui.js.LEGAL.txt",
                     "/static/japan.svg", "/japan.svg/", "/land.json/", "/relief.txt/"):
            self.request(path, remote=True, key=key, status=404)
        for path in ("/api/share/stop", "/api/share/update", "/api/watch", "/api/suite"):
            self.request(path, remote=True, key=key, data={}, status=403)
        self.request("/api/share/stop", data={}, headers={"Origin": self.remote}, status=403)
        self.request("/api/share/stop", data={}, headers={"X-JBMD": "0"}, status=403)
        self.request("/api/watch", remote=True, key=key, headers={"Origin": self.local}, status=403)
        self.request("/api/watch", remote=True, key=key, headers={"Host": "localhost"}, status=403)
        self.request("/api/watch?code=test", remote=True, key=key, status=403)
        self.assertEqual(self.watch(key), {"waiting": True})

    def test_revocation_rotation_and_delayed_pagehide(self):
        key = self.begin()
        self.request("/api/share/update", key=self.publisher, data=FRAME)
        self.request("/api/share/stop", key=self.publisher, data={})
        self.watch(key, 403)
        old_publisher = self.publisher
        new_key = self.begin()
        self.request("/api/share/stop", key=old_publisher, data={}, status=403)
        self.request("/api/share/update", key=old_publisher, data=FRAME, status=403)
        self.assertEqual(self.watch(new_key), {"waiting": True})
        for _ in range(2):
            self.assertFalse(self.request("/api/share/stop", data={})["active"])
        self.watch(new_key, 403)

    def test_stale_and_invalid_updates_do_not_extend_expiry(self):
        key = self.begin()
        self.request("/api/share/update", data=FRAME, key=self.publisher)
        with patch("jbmd.viewer.time") as clock:
            clock.time.return_value = time.time()
            clock.monotonic.return_value = time.monotonic() + IDLE - 1
            self.request("/api/share/update", data=FRAME, key=self.publisher)
            self.request("/api/share/update", data=dict(FRAME, name="x"), key=self.publisher, status=400)
            self.watch(key)
            clock.monotonic.return_value += 2
            self.watch(key, 403)
        self.assertFalse(self.request("/api/share")["active"])

    def test_lifetime_is_absolute(self):
        key = self.begin()
        with patch("jbmd.viewer.time") as clock:
            for seq in range(1, LIFETIME // 15):
                clock.time.return_value = time.time() + 15 * seq
                clock.monotonic.return_value = time.monotonic() + 15 * seq
                self.request("/api/share/update", data=dict(FRAME, seq=seq), key=self.publisher)
            clock.time.return_value = time.time() + LIFETIME
            self.watch(key, 403)
        self.assertFalse(self.request("/api/share")["active"])

    def test_bounded_body_cannot_publish_text_or_arbitrary_content(self):
        self.request("/api/share/start", data={"name": "sample"}, status=400)
        key = self.begin()
        for payload, status in ((dict(FRAME, note="example"), 400),
                                (dict(FRAME, config=dict(CONFIG, name="example")), 400),
                                (b"{}", 400), (b"[", 400), (b" "*(MAX_BODY+1), 413)):
            self.request("/api/share/update", key=self.publisher, data=payload, status=status)
        self.request("/api/share/update", key=self.publisher, data=FRAME, status=415,
                     headers={"Content-Type": "text/plain"})
        self.assertEqual(self.watch(key), {"waiting": True})
