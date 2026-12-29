"""The recorder is tested independently of model calculations and fixture oracles."""

import io
import json
import sqlite3
import stat
import tempfile
import unittest
import zipfile
from concurrent.futures import ThreadPoolExecutor
from copy import deepcopy
from pathlib import Path
from unittest.mock import patch

from jbmd.archive import MAX_ZIP_BYTES, Archive, ArchiveError, _files
from jbmd.engine import run_case


def meta(run="unit"):
    return dict(run=run, case="sample", scenario={"id": "sample"}, end=1,
                mode="memory", engine="test", receiver="strict", started="test")


def frame(tick):
    return dict(tick=tick, emitted=[], delivered=[], decisions=[], state={}, errors=[])


def pack(entries, method=zipfile.ZIP_DEFLATED):
    stream = io.BytesIO()
    with zipfile.ZipFile(stream, "w", compression=method) as archive:
        for name, contents in entries:
            archive.writestr(name, contents)
    return stream.getvalue()


class ArchiveTests(unittest.TestCase):
    def setUp(self):
        tmp = tempfile.TemporaryDirectory()
        self.addCleanup(tmp.cleanup)
        self.root = Path(tmp.name)
        self.path = self.root / "trials.db"
        self.db = Archive(self.path)
        self.db.start(meta())

    def complete_run(self):
        for t in range(2):
            self.db.append("unit", frame(t))
        self.db.finish("unit", "passed")

    def test_progress_and_frame_commit_together(self):
        # Abort between the history and progress writes; neither may survive.
        with sqlite3.connect(self.path) as db:
            db.execute("""CREATE TRIGGER stop_write BEFORE UPDATE OF progress ON trials
                          BEGIN SELECT RAISE(ABORT, 'interrupted'); END""")
        db.close()
        with self.assertRaises(ArchiveError):
            self.db.append("unit", frame(0))
        again = Archive(self.path)
        self.assertEqual(again.get("unit")["frames"], [])
        with self.assertRaises(ArchiveError):
            again.finish("unit", "passed")
        again.finish("unit", "incomplete", "試行中断")
        record = again.get("unit")
        self.assertEqual(record["status"], "incomplete")
        self.assertEqual(Archive.verify(again.export("unit", self.root)), record)

    def test_bad_sequence_wrong_run_and_nonfinite_values(self):
        with self.assertRaises(ArchiveError):
            self.db.start(meta("../other"))
        with self.assertRaises(ArchiveError):
            self.db.start(meta())
        for bad in (frame(1), frame(False), dict(frame(0), emitted=[dict(run="other")]),
                    dict(frame(0), state={"a": float("nan")}), dict(frame(0), decisions=["stale"])):
            with self.subTest(bad=bad), self.assertRaises(ArchiveError):
                self.db.append("unit", bad)
        self.db.append("unit", frame(0))
        with self.assertRaises(ArchiveError):
            self.db.append("unit", frame(0))
        self.db.append("unit", dict(frame(1), errors=["不一致"]))
        with self.assertRaises(ArchiveError):
            self.db.finish("unit", "passed")
        self.db.finish("unit", "failed")
        self.assertEqual(self.db.get("unit")["status"], "failed")

    def test_concurrent_append_and_closed_trial(self):
        def attempt(_):
            try:
                self.db.append("unit", frame(0))
                return True
            except ArchiveError:
                return False

        with ThreadPoolExecutor(max_workers=4) as pool:
            self.assertEqual(sum(pool.map(attempt, range(4))), 1)
        self.db.finish("unit", "incomplete")
        with self.assertRaises(ArchiveError):
            self.db.append("unit", frame(1))
        with self.assertRaises(ArchiveError):
            self.db.finish("unit", "incomplete")
        self.db.start(meta("new"))
        self.assertEqual([r["run"] for r in self.db.list_runs()], ["new", "unit"])
        self.assertEqual(self.db.get("unit")["frames"], [frame(0)])

    def test_round_trip_and_no_overwrite(self):
        self.complete_run()
        folder = self.db.export("unit", self.root)
        self.assertEqual(folder, self.root / "unit")
        with self.assertRaises(ArchiveError):
            self.db.export("unit", self.root)
        data = Archive.verify(folder)
        self.assertEqual(data, self.db.get("unit"))
        self.assertEqual(data["frames"], [frame(0), frame(1)])
        self.assertEqual(data["meta"], meta())

    def test_corrupted_database_entry(self):
        self.complete_run()
        with sqlite3.connect(self.path) as db:
            db.execute("UPDATE ticks SET payload=? WHERE tick=1", (b"{}",))
        db.close()
        with self.assertRaisesRegex(ArchiveError, "刻み 1"):
            self.db.get("unit")

    def test_corrupted_export(self):
        self.complete_run()
        folder = self.db.export("unit", self.root)
        manifest = json.loads((folder / "manifest.json").read_bytes())
        manifest["meta"]["receiver"] = "changed"
        for name, damage, message in (
            ("events.jsonl", b"{}\n", "件数"),
            ("events.jsonl", b"{}\n{}\n", "刻み 0"),
            ("verification.csv", b"bad", "verification.csv"),
            ("manifest.json", json.dumps(manifest).encode(), "manifest.json"),
        ):
            with self.subTest(name=name):
                file = folder / name
                original = file.read_bytes()
                file.write_bytes(damage)
                with self.assertRaisesRegex(ArchiveError, message):
                    Archive.verify(folder)
                file.write_bytes(original)
        self.assertEqual(Archive.verify(folder), self.db.get("unit"))

    def test_inconsistent_final_verdict(self):
        for t in range(2):
            self.db.append("unit", frame(t))
        with self.assertRaises(ArchiveError):
            self.db.finish("unit", "failed")
        self.db.finish("unit", "passed")
        with sqlite3.connect(self.path) as db:
            db.execute("UPDATE trials SET status='failed' WHERE run='unit'")
        db.close()
        with self.assertRaises(ArchiveError):
            self.db.get("unit")

    def test_ambiguous_or_reencoded_manifest(self):
        self.complete_run()
        files = _files(self.db.get("unit"))
        raw = files["manifest.json"]
        for bad in (raw.replace(b'"end":1', b'"end":0,"end":1'), raw + b" ",
                    raw.decode().encode("utf-16"), raw.replace(b'"end":1', b'"end":NaN')):
            with self.subTest(prefix=bad[:10]), self.assertRaisesRegex(ArchiveError, "manifest.json"):
                Archive.verify_zip(pack({**files, "manifest.json": bad}.items()))

    def test_zip_browser_export_without_database_or_extraction(self):
        trial = run_case(self.db, "S01", mode="memory", receiver="last")
        self.assertEqual(trial["status"], "failed")
        folder = self.db.export(trial["meta"]["run"], self.root)
        path = self.root / "example.zip"
        with zipfile.ZipFile(path, "w", zipfile.ZIP_DEFLATED) as archive:
            for file in sorted(folder.iterdir()):
                archive.write(file, file.name)
        before = set(self.root.iterdir())
        with patch("sqlite3.connect", side_effect=AssertionError("database accessed")), \
                patch("subprocess.Popen", side_effect=AssertionError("receiver started")):
            self.assertEqual(Archive.verify(path), trial)
            self.assertEqual(Archive.verify_zip(path.read_bytes()), trial)
            self.assertEqual(Archive.verify_zip(pack(_files(trial).items(), zipfile.ZIP_STORED)), trial)
        self.assertEqual(before, set(self.root.iterdir()))

    def test_zip_contents_limits_and_names(self):
        self.complete_run()
        files = _files(self.db.get("unit"))
        entries = list(files.items())
        link = zipfile.ZipInfo("events.jsonl")
        link.external_attr = (stat.S_IFLNK | 0o777) << 16
        invalid = [
            b"not a zip", pack(entries)[:-5], pack(entries) + b"foo", b"0" * (MAX_ZIP_BYTES + 1),
            pack(entries[1:]), pack(entries + [("extra", b"")]),
            pack([("../events.jsonl", entries[0][1]), *entries[1:]]),
            pack([(link, entries[0][1]), *entries[1:]]),
            pack({**files, "manifest.json": b"0" * (256 * 1024 + 1)}.items()),
            pack({**files, "events.jsonl": b"0" * (2 * 1024 * 1024 + 1)}.items()),
            pack({**files, "verification.csv": b"0" * (1024 * 1024 + 1)}.items()),
        ]
        with self.assertWarns(UserWarning):
            invalid.append(pack([entries[0], entries[0], entries[2]]))
        for i, data in enumerate(invalid):
            with self.subTest(index=i), self.assertRaises(ArchiveError):
                Archive.verify_zip(data)

    def test_schema_and_verdict_checked_even_with_matching_checksums(self):
        trial = run_case(self.db, "S01", mode="memory")
        trial["meta"]["version"] = "0.1.0"
        self.assertEqual(Archive.verify_zip(pack(_files(trial).items())), trial)
        for path, value in (
            (("meta", "schema"), True),
            (("meta", "runtime", "python"), 3.11),
            (("meta", "input"), "0" * 64),
            (("meta", "scenario", "messages", 0, "sent"), False),
            (("frames", 1, "state", "T-12", "rev"), True),
            (("frames", 1, "delivered", 0, "at"), True),
            (("frames", 1, "decisions"), ["stale"]),
            (("frames", 0, "emitted", 0, "rev"), True),
            (("frames", 0, "expected", "state"), {"T-07": {"zone": "A", "rev": 1}}),
            (("status",), "failed"),
        ):
            changed = deepcopy(trial)
            target = changed
            for key in path[:-1]:
                target = target[key]
            target[path[-1]] = value
            with self.subTest(path=path), self.assertRaises(ArchiveError):
                Archive.verify_zip(pack(_files(changed).items()))
