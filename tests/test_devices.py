"""V03 input boundaries and V04 actual device failures."""

import sys
import unittest

from jbmd.devices import Devices, DeviceError
from jbmd.wire import decode


def item(rev, zone, at, **changes):
    row = dict(schema=1, source="A", run="r", id="T-07", zone=zone,
               sent=0, rev=rev, seq=rev, attempt=1, at=at)
    return row | changes


def command(body):
    return [sys.executable, "-B", "-c", "import json,sys,time\n" + body]


HELLO = """
hello = json.loads(input())
assert set(hello) == {"op", "schema", "device", "run"}
assert hello["device"] == "B" and hello["op"] == "hello"
print(json.dumps(dict(hello, op="ready")), flush=True)
"""


class DeviceTests(unittest.TestCase):
    def test_strict_and_negative_control(self):
        for mode in ("memory", "process"):
            for receiver in ("strict", "last"):
                with self.subTest(mode=mode, receiver=receiver), Devices("r", mode, receiver) as d:
                    self.assertEqual(d.emit(0, []), [])
                    self.assertEqual(d.receive(0, []), {"state": {}, "decisions": []})
                    first = d.receive(1, [item(1, "A", 1)])
                    first["state"]["T-07"]["rev"] = 55
                    self.assertEqual(d.receive(2, [])["state"]["T-07"]["rev"], 1)
                    d.receive(3, [item(3, None, 3)])
                    result = d.receive(4, [item(2, "B", 4)])
                    decision, rev, zone = ("stale", 3, None) if receiver == "strict" else ("apply", 2, "B")
                    self.assertEqual(result["decisions"], [decision])
                    self.assertEqual(result["state"], {"T-07": {"rev": rev, "zone": zone}})

    def test_invalid_frames(self):
        for line in (b"{}", b"[]\n", b'{"x":0,"x":1}\n', b"{}{}\n", b"\xff\n"):
            with self.subTest(line=line), self.assertRaises(DeviceError):
                decode(line)

    def test_invalid_delivery_rejected_before_processing(self):
        invalid = [
            ({"run": "other"}, "WRONG_RUN"), ({"schema": 2}, "BAD_SCHEMA"),
            ({"schema": True}, "BAD_SCHEMA"), ({"rev": False}, "BAD_REVISION"),
            ({"source": "B"}, "WRONG_SOURCE"), ({"sent": 2}, "BAD_SENT"),
            ({"at": 0}, "BAD_ARRIVAL"), ({"at": True}, "BAD_ARRIVAL"),
            ({"seq": 0}, "BAD_SEQ"), ({"attempt": 0}, "BAD_ATTEMPT"),
            ({"id": "not-a-track"}, "BAD_ID"), ({"zone": "?"}, "BAD_ZONE"),
            ({"future": []}, "BAD_FIELDS"),
        ]
        with Devices("r", "memory") as d:
            for change, code in invalid:
                with self.subTest(change=change), self.assertRaisesRegex(DeviceError, code):
                    d.receive(1, [item(1, "A", 1) | change])
            with self.assertRaisesRegex(DeviceError, "UNSORTED"):
                d.receive(1, [item(2, "B", 1), item(1, "A", 1)])
            with self.assertRaisesRegex(DeviceError, "BAD_FIELDS"):
                d.receive(1, [{}])
            self.assertEqual(d.receive(1, [])["state"], {})

    def test_conflicting_version_and_reopening_are_rejected(self):
        for mode in ("memory", "process"):
            with self.assertRaisesRegex(DeviceError, "CONFLICT"), Devices("r", mode) as d:
                d.receive(1, [item(1, "A", 1), item(2, "B", 1)])
                d.receive(2, [item(1, "C", 2, attempt=2)])
            with self.assertRaisesRegex(DeviceError, "AFTER_END"), Devices("r", mode) as d:
                d.receive(1, [item(2, None, 1)])
                d.receive(2, [item(3, "B", 2)])

    def test_replace_receiver(self):
        cmd = [sys.executable, "-B", "-m", "jbmd.wire", "B", "last"]
        with Devices("r", receiver_cmd=cmd) as d:
            d.receive(2, [item(3, None, 2)])
            self.assertEqual(d.receive(3, [item(2, "B", 3)])["decisions"], ["apply"])

    def test_b_receives_only_delivered_items_and_empty_ticks(self):
        cmd = command(HELLO + """
step = json.loads(input())
assert step == dict(hello, op="step", tick=1, items=[])
print(json.dumps(dict(hello, op="done", tick=1, decisions=[], state={})), flush=True)
assert json.loads(input()) == dict(hello, op="stop")
print(json.dumps(dict(hello, op="stopped", tick=1, count=0, max_seq=0)), flush=True)
""")
        with Devices("r", receiver_cmd=cmd) as d:
            d.emit(1, [dict(id="T-07", rev=1, seq=1, zone="A")])
            self.assertEqual(d.receive(1, []), {"decisions": [], "state": {}})

    def test_stop_counts_are_checked(self):
        cmd = command(HELLO + """
input()
print(json.dumps(dict(hello, op="stopped", tick=-1, count=3, max_seq=0)), flush=True)
""")
        with self.assertRaisesRegex(DeviceError, "COUNT_MISMATCH"), Devices("r", receiver_cmd=cmd):
            pass

    def test_device_exit_aborts_instead_of_simulating_loss(self):
        cmd = command(HELLO + "input()\nsys.exit(7)")
        with self.assertRaisesRegex(DeviceError, "PROCESS_EOF"), Devices("r", receiver_cmd=cmd) as d:
            d.receive(0, [])
        self.assertEqual(d.devices, {})

    def test_unresponsive_device_aborts(self):
        cmd = command("time.sleep(20)")
        with self.assertRaisesRegex(DeviceError, "PROCESS_TIMEOUT"):
            with Devices("r", receiver_cmd=cmd, timeout=.5):
                self.fail("An unresponsive receiver must not pass the handshake")
