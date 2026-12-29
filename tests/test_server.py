"""Local HTTP / WebSocket integration. CLI-only installations can skip this suite."""

import base64
import io
import json
import socket
import tempfile
import threading
import time
import unittest
import zipfile
from xml.etree import ElementTree
from concurrent.futures import ThreadPoolExecutor
from pathlib import Path
from unittest.mock import patch
from urllib.error import HTTPError
from urllib.request import ProxyHandler, Request, build_opener

from jbmd.archive import Archive, MAX_ZIP_BYTES
from jbmd.devices import DeviceError
from jbmd.engine import logical, recompute
from jbmd.suite import run_suite

try:
    import uvicorn
    from websockets.sync.client import connect
    from jbmd.server import Supervisor, create_app
except ModuleNotFoundError as exc:
    if exc.name.split(".")[0] not in {"uvicorn", "fastapi", "websockets", "starlette", "pydantic"}:
        raise
    raise unittest.SkipTest("Web dependencies are optional. Install requirements.txt.") from exc


class ConsoleTests(unittest.TestCase):
    def setUp(self):
        temp = tempfile.TemporaryDirectory()
        self.addCleanup(temp.cleanup)
        self.directory = Path(temp.name)
        sock = socket.socket()
        self.addCleanup(sock.close)
        sock.bind(("127.0.0.1", 0))
        self.origin = f"http://127.0.0.1:{sock.getsockname()[1]}"
        self.http = build_opener(ProxyHandler({}))
        config = uvicorn.Config(
            create_app(self.directory / "test.sqlite"), log_level="error",
            access_log=False, proxy_headers=False, ws="websockets-sansio",
        )
        self.server = uvicorn.Server(config)
        self.thread = threading.Thread(
            target=self.server.run, kwargs={"sockets": [sock]}, daemon=True
        )
        self.thread.start()
        self.addCleanup(self.shutdown)
        deadline = time.monotonic() + 5
        while not self.server.started:
            if not self.thread.is_alive() or time.monotonic() > deadline:
                self.fail("Loopback test server failed to start")
            time.sleep(.01)

    def shutdown(self):
        self.server.should_exit = True
        self.thread.join(timeout=15)
        self.assertFalse(self.thread.is_alive())

    def test_offline_japan_map_has_both_local_gsi_layers(self):
        with self.http.open(self.origin + "/japan.svg", timeout=5) as response:
            self.assertEqual(response.headers.get_content_type(), "image/svg+xml")
            root = ElementTree.fromstring(response.read())
        ns = "{http://www.w3.org/2000/svg}"
        self.assertIn("国土地理院", root.findtext(ns + "title"))
        self.assertEqual(root.get("viewBox"), "0 0 1792 1792")
        land, lines = root.findall(ns + "g")
        for group, expected in ((land, 22), (lines, 49)):
            tiles = group.findall(ns + "image")
            self.assertEqual(len(tiles), expected)
            positions = set()
            for tile in tiles:
                prefix, content = tile.get("href").split(",", 1)
                self.assertEqual(prefix, "data:image/png;base64")
                data = base64.b64decode(content, validate=True)
                self.assertTrue(data.startswith(b"\x89PNG\r\n\x1a\n"))
                positions.add((int(tile.get("x")), int(tile.get("y"))))
            self.assertEqual(len(positions), expected)
            self.assertLessEqual(positions, {(i*256, j*256) for i in range(7) for j in range(7)})

    def test_offline_globe_coastlines_and_relief_grid(self):
        with self.http.open(self.origin + "/land.json", timeout=5) as response:
            self.assertEqual(response.headers.get_content_type(), "application/json")
            rings = json.load(response)
        self.assertEqual(len(rings), 1421)
        for ring in rings:
            self.assertGreaterEqual(len(ring), 4)
            self.assertEqual(ring[0], ring[-1])
            for (lon, lat), (next_lon, _) in zip(ring, ring[1:]):
                self.assertTrue(-180 <= lon <= 180 and -90 <= lat <= 90)
                self.assertLessEqual(abs(next_lon - lon), 10)

        with self.http.open(self.origin + "/relief.txt", timeout=5) as response:
            self.assertEqual(response.headers.get_content_type(), "text/plain")
            grid = base64.b64decode(response.read(), validate=True)
        self.assertEqual(len(grid), 361 * 281)
        # Tenths of a degree, row-major from the north-west corner.
        def height(lon10, lat10):
            return 16 * grid[(480 - lat10) * 361 + lon10 - 1200]

        self.assertGreater(height(1377, 364), 1000)  # Japanese Alps
        self.assertGreater(height(1430, 435), 500)   # Hokkaido
        self.assertEqual(height(1500, 310), 0)       # Pacific Ocean
        self.assertEqual(height(1480, 220), 0)

    def ws(self):
        return connect(self.origin.replace("http:", "ws:") + "/ws",
                       origin=self.origin, proxy=None, max_queue=1, close_timeout=1)

    def api(self, path, body=None, *, status=200, origin=None):
        headers = {"Content-Type": "application/json", "X-JBMD": "1",
                   "Origin": origin or self.origin}
        data = None if body is None else json.dumps(body).encode()
        request = Request(self.origin + "/api/" + path, data=data, headers=headers)
        try:
            result = self.http.open(request, timeout=5)
        except HTTPError as error:
            result = error
        with result:
            self.assertEqual(result.status, status, path)
            return json.load(result)

    def start(self, case="S01", pace="finish", receiver="strict"):
        return self.api("runs", dict(case=case, pace=pace, receiver=receiver))["run"]

    def upload(self, data, status=200, content_type="application/zip"):
        request = Request(self.origin + "/api/verify", data=data, headers={
            "Content-Type": content_type, "X-JBMD": "1", "Origin": self.origin,
        })
        try:
            response = self.http.open(request, timeout=5)
        except HTTPError as error:
            response = error
        with response:
            self.assertEqual(response.status, status)
            return json.load(response)

    def wait_suite(self, suite_id):
        deadline = time.monotonic() + 10
        while time.monotonic() < deadline:
            state = self.api("state")
            suite = state["suite"]
            self.assertEqual(suite["id"], suite_id)
            self.assertIsNone(state["active"])
            if suite["status"] != "running":
                return state
            time.sleep(.02)
        self.fail("Timed out waiting for suite")

    def wait(self, run, tick=None):
        deadline = time.monotonic() + 8
        while time.monotonic() < deadline:
            state = self.api("state")
            if tick is None and state["active"] is None:
                return self.api(f"runs/{run}")
            if tick is not None and state["active"] == run and state["tick"] == tick:
                return self.api(f"runs/{run}")
            time.sleep(.02)
        self.fail(f"Timeout for run {run}, target {tick}, state {state}")

    def test_static_console_preview_and_validation(self):
        with self.http.open(self.origin + "/", timeout=5) as index:
            html = index.read().decode()
            self.assertIn("JBMD2", html)
            self.assertIn("default-src 'self'", index.headers["Content-Security-Policy"])
            self.assertEqual(index.headers["Cache-Control"], "no-store")
        for asset in ("/ui.css", "/ui.js"):
            self.assertIn(asset, html)
            with self.http.open(self.origin + asset, timeout=5) as response:
                self.assertTrue(response.read())
        self.assertEqual(len(self.api("cases")), 7)
        preview = self.api("example/S01?receiver=last")
        self.assertEqual(preview["status"], "example")
        self.assertTrue(preview["frames"][18]["errors"])
        self.api("runs", {"case": "S01"}, status=403, origin="http://localhost:1")
        self.api("runs", {"case": "S01", "extra": False}, status=422)
        self.api("runs", {"case": "unknown"}, status=400)
        self.assertEqual(self.api("runs"), [])

    def test_v02_v04_unread_websocket_disconnect_and_recovery(self):
        baseline = self.wait(self.start())
        self.assertEqual(baseline["status"], "passed")
        run = self.start(pace="pause")
        first = self.wait(run, 0)
        self.api("runs", {"case": "S00"}, status=409)
        with self.ws() as ws:
            snapshot = json.loads(ws.recv(timeout=3))
            self.assertEqual((snapshot["active"], snapshot["tick"]), (run, 0))
            # Deliberately leave notifications unread, then disconnect.
            for tick in range(1, 4):
                self.api(f"runs/{run}/control/step", {})
                self.wait(run, tick)
        self.api(f"runs/{run}/control/step", {})
        partial = self.wait(run, 4)
        with self.ws() as ws:
            restored = json.loads(ws.recv(timeout=3))
            self.assertEqual(restored["instance"], snapshot["instance"])
            self.assertGreater(restored["revision"], snapshot["revision"])
            self.assertEqual((restored["active"], restored["tick"]), (run, 4))
            self.assertEqual(self.api(f"runs/{run}")["frames"], partial["frames"])
            self.api(f"runs/{run}/control/finish", {})
            result = self.wait(run)
            notice = json.loads(ws.recv(timeout=3))
            self.assertGreater(notice["revision"], restored["revision"])
        self.assertEqual(result["status"], "passed")
        self.assertEqual(result["frames"][:1], first["frames"])
        self.assertEqual(result["frames"][:5], partial["frames"])
        self.assertEqual([f["tick"] for f in result["frames"]], list(range(21)))
        self.assertEqual(logical(result["frames"]), logical(baseline["frames"]))
        self.api(f"runs/{run}/control/step", {}, status=409)

    def test_v04_incomplete_and_fault_recovery(self):
        stopped = self.start("S03", "pause")
        self.wait(stopped, 0)
        self.api(f"runs/{stopped}/control/stop", {})
        self.assertEqual(self.wait(stopped)["status"], "incomplete")
        self.api(f"runs/{stopped}/recompute", {}, status=400)
        with patch("jbmd.engine.Devices", side_effect=DeviceError("PROCESS_EXIT")):
            broken = self.wait(self.start("S03"))
        self.assertEqual(broken["status"], "incomplete")
        self.assertEqual(broken["frames"], [])
        self.assertIn("PROCESS_EXIT", self.api("state")["fault"])
        valid = self.start("S03")
        self.assertEqual(self.wait(valid)["status"], "passed")
        self.assertFalse(self.api("state")["fault"])
        comparison = self.api(f"compare?left={stopped}&right={valid}&change=none")
        self.assertFalse(comparison["comparable"])

    def test_v05_comparison_zip_and_new_trial(self):
        normal = self.start("S00")
        self.assertEqual(self.wait(normal)["status"], "passed")
        delayed = self.start()
        original = self.wait(delayed)
        broken = self.start(receiver="last")
        self.assertEqual(self.wait(broken)["status"], "failed")
        delay = self.api(f"compare?left={normal}&right={delayed}&change=delay")
        self.assertEqual(delay["changed"], [13, 14])
        receiver = self.api(f"compare?left={delayed}&right={broken}&change=receiver")
        self.assertEqual(receiver["changed"], [18, 19, 20])
        with self.http.open(self.origin + f"/api/runs/{delayed}/export", timeout=5) as response:
            self.assertEqual(response.headers.get_content_type(), "application/zip")
            self.assertIn(delayed, response.headers["Content-Disposition"])
            with zipfile.ZipFile(io.BytesIO(response.read())) as archive:
                self.assertEqual(sorted(archive.namelist()),
                                 ["events.jsonl", "manifest.json", "verification.csv"])
                for name in archive.namelist():
                    (self.directory / name).write_bytes(archive.read(name))
        self.assertEqual(Archive.verify(self.directory), original)
        rerun = self.api(f"runs/{delayed}/recompute", {})
        self.assertTrue(rerun["same"])
        self.assertNotEqual(delayed, rerun["run"])
        self.assertEqual(self.api(f"runs/{delayed}"), original)
        self.assertEqual(len(self.api("runs")), 4)

    def test_suite_live_progress_and_exclusion(self):
        self.assertIsNone(self.api("state")["suite"])
        self.api("suite", {"receiver_cmd": ["unused"]}, status=422)
        self.api("suite", {}, status=403, origin="http://localhost:1")
        paused = self.start(pace="pause")
        self.wait(paused, 0)
        self.api("suite", {}, status=409)
        self.api(f"runs/{paused}/recompute", {}, status=409)
        self.api(f"runs/{paused}/control/finish", {})
        self.wait(paused)
        ready, release = threading.Event(), threading.Event()

        def hold_after_one_pair(db, *, progress):
            def send(snapshot):
                progress(snapshot)
                if len(snapshot["rows"]) == 1:
                    ready.set()
                    release.wait(5)
            return run_suite(db, progress=send)

        with patch("jbmd.server.run_suite", side_effect=hold_after_one_pair):
            suite_id = self.api("suite", {})["id"]
            try:
                self.assertTrue(ready.wait(5))
                with self.ws() as ws:
                    state = json.loads(ws.recv(timeout=3))
                self.assertEqual(self.api("state"), state)
                self.assertEqual(state["suite"]["status"], "running")
                self.assertEqual(len(state["suite"]["rows"]), 1)
                self.assertEqual(state["suite"]["id"], suite_id)
                self.assertIsNone(state["active"])
                self.api("runs", {"case": "S01"}, status=409)
                self.api("suite", {}, status=409)
                self.api(f"runs/{paused}/recompute", {}, status=409)
            finally:
                release.set()
            final = self.wait_suite(suite_id)
        self.assertGreaterEqual(final["revision"] - state["revision"], 5)
        self.assertEqual(len(self.api("runs")), 15)
        result = final["suite"]
        self.assertEqual(result["status"], "failed")
        self.assertEqual(result["rows"][1]["failed_ticks"], [18, 19, 20])
        self.assertEqual(result["rows"][6]["failed_ticks"], [14])
        with self.ws() as ws:
            self.assertEqual(json.loads(ws.recv(timeout=3)), final)
        self.assertTrue(self.api(f"runs/{paused}/recompute", {})["same"])
        self.wait(self.start())
        self.assertEqual(self.api("state")["suite"], result)

    def test_recompute_has_exclusive_slot_and_releases_on_error(self):
        run = self.start()
        self.wait(run)
        path = f"runs/{run}/recompute"
        ready, release = threading.Event(), threading.Event()

        def held(db, trial):
            ready.set()
            release.wait(5)
            return recompute(db, trial)

        with ThreadPoolExecutor(1) as pool, patch("jbmd.server.recompute", side_effect=held):
            pending = pool.submit(self.api, path, {})
            try:
                self.assertTrue(ready.wait(3))
                self.assertTrue(self.api("state")["recomputing"])
                self.api("runs", {"case": "S01"}, status=409)
                self.api("suite", {}, status=409)
                self.api(path, {}, status=409)
            finally:
                release.set()
            self.assertTrue(pending.result(timeout=5)["same"])
        self.api("runs/not-a-run/recompute", {}, status=400)
        self.assertFalse(self.api("state")["recomputing"])
        self.assertEqual(len(self.api("runs")), 2)

    def test_suite_fault_releases_slot(self):
        with patch("jbmd.server.run_suite", side_effect=RuntimeError("suite failure")):
            first = self.api("suite", {})["id"]
            state = self.wait_suite(first)
        self.assertEqual(state["suite"]["status"], "incomplete")
        self.assertEqual(state["fault"], "suite failure")
        with patch("jbmd.engine.Devices", side_effect=DeviceError("PROCESS_EXIT")):
            second = self.api("suite", {})["id"]
            state = self.wait_suite(second)
        self.assertNotEqual(first, second)
        self.assertEqual(state["suite"]["status"], "incomplete")
        self.assertIn("PROCESS_EXIT", state["suite"]["rows"][0]["reason"])
        self.assertEqual(self.wait(self.start())["status"], "passed")

    def test_shutdown_waits_for_current_pair_without_starting_next(self):
        supervisor = Supervisor(Archive(self.directory / "shutdown.sqlite"))
        supervisor.start_suite()
        supervisor.close()
        self.assertFalse(supervisor.thread.is_alive())
        snapshot = supervisor.state()
        self.assertEqual(snapshot["suite"]["status"], "incomplete")
        self.assertEqual(len(snapshot["suite"]["rows"]), 1)
        snapshot["suite"]["rows"].clear()
        self.assertEqual(len(supervisor.state()["suite"]["rows"]), 1)
        self.assertEqual(len(supervisor.db.list_runs()), 2)

    def test_zip_stream_verification_never_imports_a_trial(self):
        run = self.start(receiver="last")
        original = self.wait(run)
        with self.http.open(self.origin + f"/api/runs/{run}/export", timeout=5) as response:
            data = response.read()
        before = self.api("runs")
        with patch("subprocess.Popen", side_effect=AssertionError("unexpected launch")):
            result = self.upload(iter([data[:31], data[31:]]))
            self.assertEqual(result, dict(
                run=run, case="S01", receiver="last", status="failed", frames=21,
                version=original["meta"]["version"], failed_ticks=[18, 19, 20], integrity="ok",
            ))
            self.upload(data[:-1], status=400)
            self.upload(data, status=415, content_type="application/json")
            self.upload(iter([b"x" * MAX_ZIP_BYTES, b"x"]), status=413)
            with patch.object(Archive, "verify_zip", return_value={"meta": {}}):
                self.upload(data, status=400)
        self.assertEqual(self.api("runs"), before)
        self.assertEqual(self.api(f"runs/{run}"), original)
