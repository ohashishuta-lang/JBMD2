"""Receiver qualification across all built-in scenarios, including error paths."""

import io
import json
import subprocess
import sys
import tempfile
import unittest
from contextlib import redirect_stderr
from pathlib import Path
from unittest.mock import patch

from jbmd.__main__ import main
from jbmd.archive import Archive
from jbmd.cases import CASE_IDS
from jbmd.devices import DeviceError
from jbmd.engine import execute
from jbmd.suite import run_suite


class SuiteTests(unittest.TestCase):
    def setUp(self):
        temp = tempfile.TemporaryDirectory()
        self.addCleanup(temp.cleanup)
        self.db = Archive(Path(temp.name) / "trials.sqlite3")

    def cli(self, *argv, code=1):
        result = subprocess.run(
            [sys.executable, "-B", "-m", "jbmd", "--db", str(self.db.path), "suite", *argv],
            cwd=Path(__file__).resolve().parents[1],
            capture_output=True, encoding="utf-8", timeout=30,
        )
        self.assertEqual(result.returncode, code, result.stderr)
        self.assertFalse(result.stderr)
        return json.loads(result.stdout)

    def test_default_suite_cli_finds_negative_control(self):
        report = self.cli()
        self.assertEqual(report["mode"], "process")
        self.assertEqual(report["receiver"], "last")
        self.assertEqual(report["status"], "failed")
        self.assertEqual(report["total"], len(CASE_IDS))
        rows = report["rows"]
        self.assertEqual([r["case"] for r in rows], list(CASE_IDS))
        runs = {row["run"] for row in self.db.list_runs()}
        self.assertEqual(len(runs), 2 * len(CASE_IDS))
        self.assertEqual(runs, {r[key] for r in rows for key in ("baseline", "candidate")})
        for row in rows:
            ticks = {"S01": [18, 19, 20], "S06": [14]}.get(row["case"], [])
            self.assertEqual(row["baseline_status"], "passed")
            self.assertEqual(row["baseline_failed_ticks"], [])
            self.assertEqual(row["candidate_status"], "failed" if ticks else "passed")
            self.assertEqual(row["status"], row["candidate_status"])
            self.assertEqual(row["comparison"], "compared")
            self.assertEqual(row["changed"], ticks)
            self.assertEqual(row["failed_ticks"], row["changed"])
            self.assertEqual(row["decision_ticks"], ticks[:1])
            self.assertEqual(row["reason"], self.db.get(row["candidate"])["reason"])

    def test_snapshots_do_not_change_or_mutate_the_report(self):
        snapshots = []
        with patch("subprocess.Popen", side_effect=AssertionError("unexpected launch")):
            report = run_suite(self.db, mode="memory", progress=snapshots.append)
        count = len(CASE_IDS)
        self.assertEqual([len(r["rows"]) for r in snapshots], list(range(1, count + 1)))
        self.assertEqual([r["status"] for r in snapshots], ["running"] * (count - 1) + ["failed"])
        self.assertEqual(snapshots[-1], report)
        snapshots[1]["rows"][1]["failed_ticks"].clear()
        self.assertEqual(snapshots[-1]["rows"][1]["failed_ticks"], [18, 19, 20])
        self.assertEqual(snapshots[-1], report)

    def test_external_cli_scores_oracle_only(self):
        report = self.cli("--receiver-cmd", sys.executable, "-B", "-m", "jbmd.wire",
                          "B", "strict", code=0)
        self.assertEqual(report["receiver"], "external")
        self.assertEqual(report["status"], "passed")
        self.assertEqual(len(report["rows"]), len(CASE_IDS))
        self.assertNotIn(sys.executable, json.dumps(report))
        for row in report["rows"]:
            self.assertEqual(row["comparison"], "skipped")
            self.assertIsNone(row["changed"])
            self.assertFalse(row["failed_ticks"])
            trial = self.db.get(row["candidate"])
            self.assertEqual(trial["meta"]["receiver"], "external")
            self.assertEqual(trial["status"], "passed")
            self.assertNotIn(sys.executable, json.dumps(trial))

    def test_external_exit_retains_ids_and_stops(self):
        report = self.cli("--receiver-cmd", sys.executable, "-B", "-c", "raise SystemExit(2)")
        self.assertEqual(report["status"], "incomplete")
        row, = report["rows"]
        self.assertEqual(len(self.db.list_runs()), 2)
        self.assertEqual(self.db.get(row["candidate"])["status"], "incomplete")
        self.assertEqual(self.db.get(row["baseline"])["status"], "passed")
        self.assertEqual(row["candidate_status"], "incomplete")
        self.assertEqual(row["comparison"], "unavailable")
        self.assertIsNone(row["changed"])
        self.assertTrue(row["reason"])

    def test_baseline_fault_prevents_candidate(self):
        snapshots = []
        with patch("jbmd.engine.Devices", side_effect=DeviceError("PROCESS_START")):
            report = run_suite(self.db, mode="memory", progress=snapshots.append)
        self.assertEqual(snapshots, [report])
        row, = report["rows"]
        self.assertEqual(report["status"], "incomplete")
        self.assertEqual(row["reason"], "PROCESS_START")
        self.assertEqual(row["baseline_status"], "incomplete")
        self.assertEqual(self.db.get(row["baseline"])["status"], "incomplete")
        self.assertEqual(row["candidate_status"], "skipped")
        self.assertIsNone(row["candidate"])

    def test_invalid_baseline_does_not_score_the_candidate(self):
        def invalid(db, meta, **kwargs):
            trial = execute(db, meta, **kwargs)
            return dict(trial, status="failed", reason="oracle mismatch")

        with patch("jbmd.suite.execute", side_effect=invalid):
            report = run_suite(self.db, mode="memory")
        self.assertEqual(report["status"], "incomplete")
        row, = report["rows"]
        self.assertEqual(row["baseline_status"], "failed")
        self.assertEqual(row["candidate_status"], "skipped")
        self.assertIn("oracle mismatch", row["reason"])

    def test_refuse_unverified_comparison(self):
        with patch("jbmd.suite.comparison", return_value={"comparable": False, "reasons": ["version"]}):
            report = run_suite(self.db, mode="memory")
        self.assertEqual(report["status"], "incomplete")
        row, = report["rows"]
        self.assertIsNone(row["changed"])
        self.assertIn("version", row["reason"])

    def test_invalid_options_rejected_before_running(self):
        for args in (["--receiver-cmd"], ["--mode", "memory", "--receiver-cmd", "x"],
                     ["--receiver-c", "x"], ["--mode", "other"]):
            with self.subTest(args=args), redirect_stderr(io.StringIO()), self.assertRaises(SystemExit) as err:
                main(["--db", str(self.db.path), "suite", *args])
            self.assertEqual(err.exception.code, 2)
        for kwargs in ({"receiver_cmd": []}, {"receiver_cmd": ["  "]}, {"receiver_cmd": "x"},
                       {"receiver_cmd": ["x"], "mode": "memory"}, {"mode": "other"}):
            with self.subTest(kwargs=kwargs), self.assertRaises(ValueError):
                run_suite(self.db, **kwargs)
        self.assertEqual(self.db.list_runs(), [])
