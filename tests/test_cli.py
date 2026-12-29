"""Exercise the public CLI on a temporary database. Never connect to the network."""

import io
import json
import subprocess
import sys
import tempfile
import unittest
from contextlib import redirect_stderr, redirect_stdout
from pathlib import Path
from types import SimpleNamespace
from unittest.mock import Mock, patch

from jbmd.__main__ import main


class CliTests(unittest.TestCase):
    def setUp(self):
        temp = tempfile.TemporaryDirectory()
        self.addCleanup(temp.cleanup)
        self.root = Path(temp.name)
        self.db = self.root / "history.sqlite3"

    def invoke(self, *argv, code=0):
        out, err = io.StringIO(), io.StringIO()
        with redirect_stdout(out), redirect_stderr(err):
            result = main(["--db", str(self.db), *map(str, argv)])
        self.assertEqual(result, code, (out.getvalue(), err.getvalue()))
        if err.getvalue():
            self.assertNotEqual(result, 0)
            self.assertFalse(out.getvalue())
            return json.loads(err.getvalue())
        return json.loads(out.getvalue())

    def test_cli_process_entrypoint(self):
        result = subprocess.run(
            [sys.executable, "-B", "-m", "jbmd", "--db", str(self.db), "run", "S04"],
            cwd=Path(__file__).resolve().parents[1], capture_output=True, encoding="utf-8", timeout=15,
        )
        self.assertEqual(result.returncode, 0, result.stderr)
        summary = json.loads(result.stdout)
        self.assertEqual(summary["status"], "passed")
        self.assertEqual(summary["mode"], "process")
        self.assertEqual(self.invoke("list")[0]["run"], summary["run"])

    def test_replay_does_not_run_devices(self):
        result = self.invoke("run", "S01", "--mode", "memory")
        self.assertEqual(result["frames"], 21)
        run = result["run"]
        with patch("subprocess.Popen", side_effect=AssertionError("unexpected program launch")):
            trial = self.invoke("replay", run)
            self.assertEqual(len(self.invoke("list")), 1)
            self.assertEqual(trial["frames"][0], self.invoke("replay", run, "--tick", 0))
            self.assertEqual(self.invoke("replay", run, "--tick", 18)["decisions"], ["stale"])
            self.assertIn("error", self.invoke("replay", run, "--tick", -1, code=1))
            self.assertIn("error", self.invoke("replay", run, "--tick", 21, code=1))
        fresh = self.invoke("recompute", run)
        self.assertTrue(fresh["same"])
        self.assertNotEqual(fresh["run"], run)
        self.assertEqual(len(self.invoke("list")), 2)

    def test_controlled_differences(self):
        left = self.invoke("run", "S00", "--mode", "memory")["run"]
        right = self.invoke("run", "S01", "--mode", "memory")["run"]
        broken = self.invoke("run", "S01", "--mode", "memory", "--receiver", "last", code=1)
        self.assertEqual(broken["failed_ticks"], [18, 19, 20])
        self.assertFalse(self.invoke("compare", left, right, code=1)["comparable"])
        self.assertEqual(self.invoke("compare", left, right, "--change", "delay")["changed"], [13, 14])
        comparison = self.invoke("compare", right, broken["run"], "--change", "receiver")
        self.assertEqual(comparison["changed"], broken["failed_ticks"])
        self.assertFalse(comparison["same"])

    def test_export_verification_does_not_use_database(self):
        result = self.invoke("run", "S03", "--mode", "memory", "--export", self.root)
        saved = Path(result["export"])
        copy = self.invoke("export", result["run"], self.root / "copy")
        self.assertEqual(saved.name, result["run"])
        self.assertEqual(Path(copy["export"]).name, result["run"])
        self.assertIn("error", self.invoke("export", result["run"], self.root, code=1))
        self.db = self.root / "unused.sqlite3"
        with patch("subprocess.Popen", side_effect=AssertionError("unexpected program launch")):
            self.assertEqual(self.invoke("verify", saved)["integrity"], "ok")
            (saved / "events.jsonl").write_bytes(b"truncated")
            self.assertIn("error", self.invoke("verify", saved, code=1))
        self.assertFalse(self.db.exists())

    def test_explicit_receiver_only(self):
        receiver = [sys.executable, "-B", "-m", "jbmd.wire", "B", "strict"]
        result = self.invoke("run", "S05", "--receiver-cmd", *receiver)
        self.assertEqual(result["receiver"], "external")
        run = result["run"]
        with patch("subprocess.Popen", side_effect=AssertionError("unexpected program launch")):
            self.assertNotIn(sys.executable, json.dumps(self.invoke("replay", run)))
            self.assertIn("error", self.invoke("recompute", run, code=1))
            self.assertFalse(self.invoke("compare", run, run, code=1)["comparable"])

    def test_arguments_and_optional_web_stack(self):
        for invalid in (["run", "S05", "--receiver-cmd"],
                        ["run", "S05", "--receiver", "strict", "--receiver-cmd", "x"],
                        ["run", "S05", "--mode", "memory", "--receiver-cmd", "x"],
                        ["run", "S05", "--receiver-c", "x"],
                        ["serve", "--port", "66000"]):
            with self.subTest(arg=invalid), redirect_stderr(io.StringIO()), self.assertRaises(SystemExit) as err:
                main(invalid)
            self.assertEqual(err.exception.code, 2)
        web = SimpleNamespace(serve=Mock())
        with patch.dict(sys.modules, {"jbmd.server": web}):
            self.assertEqual(main(["--db", str(self.db), "serve", "--open"]), 0)
            web.serve.assert_called_once_with(self.db, 8712, open_browser=True)


if __name__ == "__main__":
    unittest.main()
