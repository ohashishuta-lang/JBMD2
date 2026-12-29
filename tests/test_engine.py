"""Integrated acceptance checks for recorded runs. No application server needed."""

import sys
import tempfile
import unittest
from concurrent.futures import ThreadPoolExecutor
from copy import deepcopy
from pathlib import Path
from queue import Queue, Empty
from unittest.mock import patch

from jbmd.archive import Archive
from jbmd.cases import CASE_IDS
from jbmd.devices import DeviceError
from jbmd.engine import (
    ExerciseClock, comparison, execute, logical, metadata, recompute, run_case,
)
from jbmd.wire import DELIVERY, Session


class EngineTests(unittest.TestCase):
    def setUp(self):
        temp = tempfile.TemporaryDirectory()
        self.addCleanup(temp.cleanup)
        self.root = Path(temp.name)
        self.db = Archive(self.root / "lab.sqlite")

    def test_v01_reference_and_negative_control(self):
        normal = run_case(self.db, "S00")
        delayed = run_case(self.db, "S01")
        broken = run_case(self.db, "S01", receiver="last")
        self.assertEqual([normal["status"], delayed["status"], broken["status"]],
                         ["passed", "passed", "failed"])
        self.assertEqual(comparison(normal, delayed, "delay")["changed"], [13, 14])
        self.assertEqual(comparison(delayed, broken, "receiver")["changed"], [18, 19, 20])
        self.assertEqual(delayed["frames"][18]["decisions"], ["stale"])
        self.assertEqual(delayed["frames"][18]["state"]["T-07"], {"rev": 3, "zone": None})
        self.assertEqual(broken["frames"][18]["state"]["T-07"], {"rev": 2, "zone": "B"})
        self.assertFalse(any(f["errors"] for f in broken["frames"][:18]))
        self.assertIn("T-07", broken["reason"])

    def test_s06_temporary_regression_before_end(self):
        strict = run_case(self.db, "S06")
        last = run_case(self.db, "S06", receiver="last")
        self.assertEqual((strict["status"], last["status"]), ("passed", "failed"))
        for trial, decision, zone, rev in ((strict, "stale", "B", 2), (last, "apply", "A", 1)):
            frames = trial["frames"]
            self.assertNotIn("T-07", frames[12]["state"])
            self.assertEqual(frames[13]["state"]["T-07"], {"rev": 2, "zone": "B"})
            self.assertEqual(frames[14]["delivered"][0]["rev"], 1)
            self.assertEqual(frames[14]["decisions"], [decision])
            self.assertEqual(frames[14]["state"]["T-07"], {"rev": rev, "zone": zone})
            self.assertEqual(frames[15]["state"]["T-07"], {"rev": 3, "zone": None})
        self.assertEqual(comparison(strict, last, "receiver")["changed"], [14])
        self.assertEqual([f["tick"] for f in last["frames"] if f["errors"]], [14])

    def test_v02_pause_step_and_observer_reconnect(self):
        # A deliberately stalled reader only sees frame 0, then reconnects after completion.
        clock = ExerciseClock()
        meta = metadata("S04", "process", "strict")
        self.db.start(meta)
        committed = Queue()
        with ThreadPoolExecutor(max_workers=1) as pool:
            future = pool.submit(execute, self.db, meta, clock, notify=committed.put)
            try:
                self.assertEqual(committed.get(timeout=5), 0)
                observed = self.db.get(meta["run"])["frames"]
                self.assertEqual(len(observed), 1)
                with self.assertRaises(Empty):
                    committed.get(timeout=0.05)
                for t in range(1, 4):
                    clock.command("step")
                    self.assertEqual(committed.get(timeout=2), t)
                with self.assertRaises(Empty):
                    committed.get(timeout=0.05)
                clock.command("finish")
                trial = future.result(timeout=5)
            finally:
                clock.command("stop")
        expected = run_case(self.db, "S04", mode="process")
        recovered = self.db.get(meta["run"])["frames"]
        self.assertEqual(observed, recovered[:1])
        self.assertEqual([f["tick"] for f in recovered], list(range(21)))
        self.assertTrue(comparison(trial, expected)["same"])
        self.assertEqual(logical(recovered), logical(expected["frames"]))
        with self.assertRaises(ValueError):
            ExerciseClock(1).command("step")

    def test_v03_all_cases_and_receiver_boundary(self):
        handle = Session.handle
        observed = []

        def monitor(endpoint, msg):
            if endpoint.role == "B" and msg["op"] == "step":
                self.assertEqual(set(msg), {"device", "schema", "op", "run", "tick", "items"})
                for item in msg["items"]:
                    self.assertEqual(item.keys(), DELIVERY)
                    self.assertEqual(item["at"], msg["tick"])
                    self.assertLessEqual(item["sent"], msg["tick"])
                observed.append(msg["tick"])
            return handle(endpoint, msg)

        for case in CASE_IDS:
            with self.subTest(case=case), patch.object(Session, "handle", monitor):
                observed.clear()
                trial = run_case(self.db, case, mode="memory")
                self.assertEqual(observed, list(range(21)))
                self.assertEqual(trial["status"], "passed")
                for f in trial["frames"]:
                    self.assertEqual(f["state"], f["expected"]["state"])
                    self.assertEqual(f["decisions"], f["expected"]["decisions"])

    def test_v04_stopped_run_is_not_a_simulated_loss(self):
        complete = run_case(self.db, "S03")
        self.assertEqual(complete["status"], "passed")
        clock = ExerciseClock(-1)
        meta = metadata("S03", "process", "strict")
        self.db.start(meta)
        partial = execute(self.db, meta, clock, notify=lambda t: clock.command("stop") if t == 2 else None)
        self.assertEqual(partial["status"], "incomplete")
        self.assertEqual(len(partial["frames"]), 3)
        self.assertFalse(comparison(partial, complete)["comparable"])
        with self.assertRaises(ValueError):
            recompute(self.db, partial)

    def test_v04_receiver_exits(self):
        cmd = [sys.executable, "-B", "-c", "import sys; sys.exit(2)"]
        with self.assertRaises(DeviceError):
            run_case(self.db, "S03", receiver_cmd=cmd)
        record = self.db.get(self.db.list_runs()[0]["run"])
        self.assertEqual(record["status"], "incomplete")
        self.assertTrue(record["reason"])
        self.assertEqual(record["frames"], [])

    def test_v05_read_only_replay_then_recompute(self):
        original = run_case(self.db, "S02", mode="memory")
        key = original["meta"]["run"]
        with patch("jbmd.engine.Devices", side_effect=AssertionError("Replay started a device")):
            restored = Archive.verify(self.db.export(key, self.root / "export"))
            self.assertEqual(restored, original)
            self.assertEqual(len(self.db.list_runs()), 1)
        result = recompute(self.db, restored)
        self.assertNotEqual(result["run"], key)
        self.assertEqual(len(self.db.list_runs()), 2)
        self.assertTrue(result["same"])
        self.assertEqual(result["changed"], [])
        self.assertEqual(self.db.get(key), original)

    def test_v05_undeclared_differences_are_not_comparable(self):
        base = run_case(self.db, "S01", mode="memory")
        changed = deepcopy(base)
        changed["meta"]["scenario"]["messages"][0]["arrivals"] = [7]
        for other in (changed, run_case(self.db, "S00", mode="memory"),
                      run_case(self.db, "S01", mode="process"),
                      run_case(self.db, "S01", mode="memory", receiver="last")):
            result = comparison(base, other)
            self.assertFalse(result["comparable"])
            self.assertTrue(result["reasons"])
            self.assertIsNone(result["changed"])
            self.assertIsNone(result["same"])
        with self.assertRaises(ValueError):
            recompute(self.db, changed)
        changed["meta"]["scenario"] = base["meta"]["scenario"]
        changed["meta"]["engine"] = "old"
        self.assertFalse(comparison(base, changed)["comparable"])
        with self.assertRaises(ValueError):
            recompute(self.db, changed)

    def test_v05_unversioned_receiver_cannot_be_compared(self):
        cmd = [sys.executable, "-B", "-m", "jbmd.wire", "B", "strict"]
        external = run_case(self.db, "S01", receiver_cmd=cmd)
        self.assertEqual(external["status"], "passed")
        self.assertFalse(comparison(external, external)["comparable"])
        with self.assertRaises(ValueError):
            recompute(self.db, external)
