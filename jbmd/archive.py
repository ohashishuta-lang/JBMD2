"""Local JBMD trial log. Checksums detect damage, not authorship or model validity."""

from __future__ import annotations

import csv
import hashlib
import io
import json
import re
import sqlite3
import stat
import struct
import zipfile
import zlib
from contextlib import contextmanager
from pathlib import Path

from .cases import validate_case
from .wire import DeviceError, check_items, check_value


class ArchiveError(ValueError):
    """A trial could not be recorded or its stored history is inconsistent."""


_DONE = {"passed", "failed"}
_STATES = _DONE | {"running", "incomplete"}
MAX_ZIP_BYTES = 4 * 1024 * 1024
_LIMITS = {"manifest.json": 256 * 1024, "events.jsonl": 2 * 1024 * 1024,
           "verification.csv": 1024 * 1024}
_CHOICES = ("apply", "duplicate", "stale")


def _encode(obj):
    try:
        return json.dumps(
            obj, sort_keys=True, allow_nan=False, ensure_ascii=False, separators=(",", ":")
        ).encode("utf-8")
    except (ValueError, TypeError, RecursionError) as exc:
        raise ArchiveError(f"JSONに記録できない値です: {exc}") from exc


def _decode(raw, location):
    try:
        data = json.loads(raw.decode("utf-8"))
        # Both archive/1 and SQLite are written canonically. A byte comparison also
        # catches duplicate object keys, alternate encodings and non-finite numbers.
        if _encode(data) != raw:
            raise ValueError("noncanonical JSON")
    except (TypeError, ValueError, RecursionError) as exc:
        raise ArchiveError(f"{location}: JSONが壊れています") from exc
    if not isinstance(data, dict):
        raise ArchiveError(f"{location}: オブジェクトが必要です")
    return data


def _sha(raw):
    return hashlib.sha256(raw).hexdigest()


def _check_meta(meta):
    if not isinstance(meta, dict) or not isinstance(meta.get("run"), str) or not re.fullmatch(
        r"[A-Za-z0-9_-]{1,100}", meta["run"]
    ):
        raise ArchiveError("試行IDが不正です")
    if type(meta.get("end")) is not int or not 0 <= meta["end"] < 2**63 - 1:
        raise ArchiveError("終了刻みが不正です")
    if not isinstance(meta.get("case"), str) or not isinstance(meta.get("scenario"), dict):
        raise ArchiveError("事例IDとシナリオが必要です")
    scenario = meta["scenario"]
    if (scenario.get("id") != meta["case"] or type(scenario.get("end", meta["end"])) is not int
            or scenario.get("end", meta["end"]) != meta["end"]):
        raise ArchiveError("記録とシナリオの条件が異なります")
    if (meta.get("mode") not in ("memory", "process")
            or meta.get("receiver") not in ("strict", "last", "external")
            or not all(isinstance(meta.get(k), str) and meta[k] for k in ("started", "engine"))):
        raise ArchiveError("実行条件が不正です")
    # The low-level recorder also supports unversioned, scenario-free unit records.
    fields = {"run", "case", "scenario", "end", "mode", "engine", "receiver", "started"}
    if meta.keys() == fields and scenario.keys() == {"id"}:
        return
    if (meta.keys() != fields | {"schema", "version", "runtime", "input", "components"}
            or type(meta["schema"]) is not int or meta["schema"] != 1
            or not isinstance(meta["version"], str) or not meta["version"]
            or not isinstance(meta["runtime"], dict)
            or meta["runtime"].keys() != {"sqlite", "python"}
            or not all(isinstance(v, str) and v for v in meta["runtime"].values())):
        raise ArchiveError("試行の仕様版または環境情報が不正です")
    try:
        validate_case(scenario)
    except ValueError as exc:
        raise ArchiveError(f"記録のシナリオが不正です: {exc}") from exc
    parts = meta["components"]
    if (not isinstance(parts, dict) or not parts
            or not all(isinstance(v, str) and re.fullmatch("[0-9a-f]{64}", v)
                       for v in parts.values())
            or _sha(_encode(parts)) != meta["engine"] or _sha(_encode(scenario)) != meta["input"]):
        raise ArchiveError("エンジンまたは入力の識別値が不一致です")


def _check_frame(frame, tick, meta):
    run_id = meta["run"]
    if (not isinstance(frame, dict) or type(frame.get("tick")) is not int
            or frame["tick"] != tick or frame.get("run", run_id) != run_id):
        raise ArchiveError(f"試行IDまたは刻みが不一致です (期待値 {tick})")
    if not isinstance(frame.get("state"), dict):
        raise ArchiveError(f"刻み {tick}: 受信状態がありません")
    for field in ("decisions", "errors"):
        if not isinstance(frame.get(field), list) or not all(isinstance(v, str) for v in frame[field]):
            raise ArchiveError(f"刻み {tick}: {field} が不正です")
    for field in ("emitted", "delivered"):
        if not isinstance(frame.get(field), list) or any(
            not isinstance(v, dict) or v.get("run", run_id) != run_id for v in frame[field]
        ):
            raise ArchiveError(f"刻み {tick}: {field} の形式または試行IDが不正です")
    if len(frame["decisions"]) != len(frame["delivered"]):
        raise ArchiveError(f"刻み {tick}: 配信件数と判定数が異なります")
    if "schema" not in meta:
        return
    if (frame.keys() != {"run", "tick", "emitted", "delivered", "decisions", "state",
                         "source", "expected", "errors"}
            or not isinstance(frame["expected"], dict)
            or frame["expected"].keys() != {"state", "decisions"}):
        raise ArchiveError(f"刻み {tick}: 記録の項目が不正です")
    expected = frame["expected"]
    for decisions in (frame["decisions"], expected["decisions"]):
        if not isinstance(decisions, list) or not all(d in _CHOICES for d in decisions):
            raise ArchiveError(f"刻み {tick}: 判定が不正です")
    try:
        check_items(run_id, "B", tick, frame["delivered"])
        for message in frame["emitted"]:
            if (message.keys() != {"run", "source", "schema", "sent", "seq", "id", "rev", "zone"}
                    or message["sent"] != tick):
                raise ArchiveError(f"刻み {tick}: 発行情報が不正です")
        check_items(run_id, "B", tick, [dict(m, at=tick, attempt=1) for m in frame["emitted"]])
        for state in (frame["state"], frame["source"], expected["state"]):
            if not isinstance(state, dict):
                raise ArchiveError(f"刻み {tick}: 状態の形式が不正です")
            for name, item in state.items():
                if not isinstance(item, dict) or item.keys() != {"rev", "zone"}:
                    raise ArchiveError(f"刻み {tick}: 航跡の形式が不正です")
                check_value(name, item)
    except DeviceError as exc:
        raise ArchiveError(f"刻み {tick}: 連接仕様に合いません ({exc})") from exc
    differs = any(frame[k] != expected[k] for k in ("state", "decisions"))
    if differs != bool(frame["errors"]):
        raise ArchiveError(f"刻み {tick}: 期待値との照合結果が不一致です")


def _check_run(meta, status, reason, frames):
    _check_meta(meta)
    if not isinstance(status, str) or status not in _STATES or not isinstance(reason, str):
        raise ArchiveError("試行の状態または理由が不正です")
    if len(frames) > meta["end"] + 1 or (status in _DONE and len(frames) != meta["end"] + 1):
        raise ArchiveError("試行の刻み数が終了条件と一致しません")
    for tick, frame in enumerate(frames):
        _check_frame(frame, tick, meta)
        if status == "passed" and frame["errors"]:
            raise ArchiveError(f"刻み {tick}: 不一致を含む試行は合格にできません")
    if status == "failed" and not any(f["errors"] for f in frames):
        raise ArchiveError("不一致のない試行は不合格にできません")
    if status == "passed" and reason:
        raise ArchiveError("合格と不合格理由が矛盾しています")


def _files(trial):
    events = bytearray()
    stream = io.StringIO(newline="")
    writer = csv.writer(stream, lineterminator="\n")
    writer.writerow(["tick", "emitted", "delivered", "decisions", "errors", "frame_status"])
    signatures = []
    for frame in trial["frames"]:
        raw = _encode(frame)
        events.extend(raw + b"\n")
        signatures.append(_sha(raw))
        writer.writerow([
            frame["tick"], len(frame["emitted"]), len(frame["delivered"]),
            _encode(frame["decisions"]).decode(), _encode(frame["errors"]).decode(),
            "failed" if frame["errors"] else "passed",
        ])
    verification = stream.getvalue().encode("utf-8")
    manifest = {
        "format": "jbmd.archive/1", "meta": trial["meta"], "status": trial["status"],
        "reason": trial["reason"], "count": len(signatures), "frame_sha256": signatures,
        "events_sha256": _sha(events), "verification_sha256": _sha(verification),
    }
    manifest["manifest_sha256"] = _sha(_encode(manifest))
    return {"events.jsonl": bytes(events), "verification.csv": verification,
            "manifest.json": _encode(manifest) + b"\n"}


def _read_file(path, limit):
    if path.is_symlink() or not path.is_file():
        raise ArchiveError(f"{path.name}: 通常のファイルが必要です")
    with path.open("rb") as handle:
        data = handle.read(limit + 1)
    if len(data) > limit:
        raise ArchiveError(f"{path.name}: ファイルのサイズが上限を超えています")
    return data


def _read_zip(data):
    if not isinstance(data, bytes) or len(data) > MAX_ZIP_BYTES:
        raise ArchiveError("試行のZIPファイルは4 MiB以下にしてください")
    # Browser downloads are single-volume, unannotated ZIPs. Bound the central
    # directory before zipfile allocates a ZipInfo per entry.
    if len(data) < 22 or not data.startswith(b"PK\x03\x04"):
        raise ArchiveError("ZIPの形式が不正です")
    signature, disk, start, count, total, size, offset, comment = struct.unpack(
        "<4s4H2IH", data[-22:]
    )
    if (signature != b"PK\x05\x06" or disk or start or comment or count != total
            or total != len(_LIMITS) or size > 64 * 1024 or offset + size != len(data) - 22):
        raise ArchiveError("JBMDの試行を保存した3ファイルのZIPを指定してください")
    result = {}
    try:
        with zipfile.ZipFile(io.BytesIO(data)) as archive:
            entries = archive.infolist()
            if len(entries) != len(_LIMITS) or set(archive.namelist()) != _LIMITS.keys():
                raise ArchiveError("ZIPのファイル名または件数が不正です")
            for item in entries:
                name = item.filename
                if (item.orig_filename != name or item.flag_bits & 1
                        or stat.S_IFMT(item.external_attr >> 16) not in (0, stat.S_IFREG)
                        or item.compress_type not in (zipfile.ZIP_STORED, zipfile.ZIP_DEFLATED)):
                    raise ArchiveError(f"{name}: ZIPの格納形式が不正です")
                if item.file_size > _LIMITS[name]:
                    raise ArchiveError(f"{name}: 展開サイズが上限を超えています")
                with archive.open(item) as stream:
                    result[name] = stream.read(_LIMITS[name] + 1)
                if len(result[name]) != item.file_size:
                    raise ArchiveError(f"{name}: 展開サイズが一致しません")
    except (zipfile.BadZipFile, zlib.error, struct.error, EOFError, OSError,
            RuntimeError, UnicodeError) as exc:
        raise ArchiveError("ZIPを読み込めません。破損または未対応の形式です") from exc
    return result


class Archive:
    """One file per local archive. Connections are short-lived and never cross threads."""

    def __init__(self, db_path):
        if str(db_path) == ":memory:":
            raise ArchiveError("試行の保存先にはファイルを指定してください")
        self.path = Path(db_path)
        self.path.parent.mkdir(parents=True, exist_ok=True)
        with self._transaction(write=True) as db:
            db.execute("""CREATE TABLE IF NOT EXISTS trials (
                run TEXT PRIMARY KEY, metadata BLOB NOT NULL, meta_sha TEXT NOT NULL,
                status TEXT NOT NULL, reason TEXT NOT NULL, progress INTEGER NOT NULL
            )""")
            db.execute("""CREATE TABLE IF NOT EXISTS ticks (
                run TEXT NOT NULL REFERENCES trials(run), tick INTEGER NOT NULL,
                payload BLOB NOT NULL, checksum TEXT NOT NULL, PRIMARY KEY(run,tick)
            )""")

    @contextmanager
    def _transaction(self, write=False):
        try:
            db = sqlite3.connect(self.path, timeout=5)
            try:
                db.row_factory = sqlite3.Row
                db.execute("PRAGMA foreign_keys = ON")
                with db:
                    db.execute("BEGIN IMMEDIATE" if write else "BEGIN")
                    yield db
            finally:
                db.close()
        except sqlite3.Error as exc:
            raise ArchiveError(f"試行データベースの操作に失敗しました: {exc}") from exc

    @staticmethod
    def _row(db, run_id):
        row = db.execute("SELECT * FROM trials WHERE run=?", (run_id,)).fetchone()
        if row is None:
            raise ArchiveError(f"試行がありません: {run_id}")
        return row

    @staticmethod
    def _metadata(row):
        if not isinstance(row["metadata"], bytes) or _sha(row["metadata"]) != row["meta_sha"]:
            raise ArchiveError("試行の設定が破損しています")
        meta = _decode(row["metadata"], "config")
        _check_meta(meta)
        if meta["run"] != row["run"]:
            raise ArchiveError("記録の試行IDが一致しません")
        return meta

    def start(self, meta):
        _check_meta(meta)
        raw = _encode(meta)
        with self._transaction(write=True) as db:
            db.execute("INSERT INTO trials VALUES (?,?,?,'running','',0)",
                       (meta["run"], raw, _sha(raw)))

    def append(self, run_id, frame):
        with self._transaction(write=True) as db:
            row = self._row(db, run_id)
            meta = self._metadata(row)
            tick = row["progress"]
            if row["status"] != "running" or tick > meta["end"]:
                raise ArchiveError("終了した試行には追記できません")
            _check_frame(frame, tick, meta)
            raw = _encode(frame)
            db.execute("INSERT INTO ticks VALUES (?,?,?,?)", (run_id, tick, raw, _sha(raw)))
            db.execute("UPDATE trials SET progress=progress+1 WHERE run=?", (run_id,))

    def _read(self, db, run_id):
        row = self._row(db, run_id)
        meta = self._metadata(row)
        frames = []
        for tick, raw, checksum in db.execute(
            "SELECT tick,payload,checksum FROM ticks WHERE run=? ORDER BY tick", (run_id,)
        ):
            if tick != len(frames) or not isinstance(raw, bytes) or _sha(raw) != checksum:
                raise ArchiveError(f"刻み {len(frames)} の記録が欠落または破損しています")
            frames.append(_decode(raw, f"刻み {tick}"))
        if len(frames) != row["progress"]:
            raise ArchiveError("記録件数と進捗が一致しません")
        _check_run(meta, row["status"], row["reason"], frames)
        return dict(meta=meta, status=row["status"], reason=row["reason"], frames=frames)

    def finish(self, run_id, status, reason=""):
        with self._transaction(write=True) as db:
            trial = self._read(db, run_id)
            if trial["status"] != "running" or status == "running":
                raise ArchiveError("試行の状態を変更できません")
            _check_run(trial["meta"], status, reason, trial["frames"])
            db.execute("UPDATE trials SET status=?,reason=? WHERE run=?", (status, reason, run_id))

    def get(self, run_id):
        with self._transaction() as db:
            return self._read(db, run_id)

    def list_runs(self):
        with self._transaction() as db:
            return [dict(self._metadata(row), status=row["status"], reason=row["reason"])
                    for row in db.execute("SELECT * FROM trials ORDER BY rowid DESC")]

    def export(self, run_id, directory):
        trial = self.get(run_id)
        folder = Path(directory) / trial["meta"]["run"]
        try:
            folder.mkdir(parents=True, exist_ok=False)
            # Write the manifest last. A partial export cannot pass verification.
            for filename, data in _files(trial).items():
                with (folder / filename).open("xb") as stream:
                    stream.write(data)
        except OSError as exc:
            raise ArchiveError(f"実験一式を保存できません: {exc}") from exc
        return folder

    @staticmethod
    def verify(directory):
        """Read a run directory or a browser-exported ZIP. Never extract or replay."""
        path = Path(directory)
        try:
            if path.is_dir():
                return Archive._verify({name: _read_file(path / name, limit)
                                        for name, limit in _LIMITS.items()})
            return Archive.verify_zip(_read_file(path, MAX_ZIP_BYTES))
        except OSError as exc:
            raise ArchiveError(f"記録ファイルを読み込めません: {exc}") from exc

    @staticmethod
    def verify_zip(data: bytes):
        """Check a bounded in-memory ZIP without any filesystem or database writes."""
        return Archive._verify(_read_zip(data))

    @staticmethod
    def _verify(files):
        raw = files["manifest.json"]
        events = files["events.jsonl"]
        report = files["verification.csv"]
        if not raw.endswith(b"\n"):
            raise ArchiveError("manifest.json の終端が不正です")
        manifest = _decode(raw[:-1], "manifest.json")
        if manifest.keys() != {"format", "meta", "status", "reason", "count", "frame_sha256",
                               "events_sha256", "verification_sha256", "manifest_sha256"}:
            raise ArchiveError("manifest.json の項目が不正です")
        digest = manifest.pop("manifest_sha256", None)
        if digest != _sha(_encode(manifest)) or manifest.get("format") != "jbmd.archive/1":
            raise ArchiveError("manifest.json の識別値または形式が一致しません")
        signatures = manifest.get("frame_sha256")
        if (type(manifest["count"]) is not int or not isinstance(signatures, list)
                or len(signatures) != manifest["count"] or events.count(b"\n") != manifest["count"]
                or (events and not events.endswith(b"\n"))):
            raise ArchiveError("events.jsonl の件数が一致しません")
        frames = []
        for tick, row in enumerate(io.BytesIO(events)):
            line = row[:-1]
            if _sha(line) != signatures[tick]:
                raise ArchiveError(f"events.jsonl の刻み {tick} の識別値が一致しません")
            frames.append(_decode(line, f"刻み {tick}"))
        if _sha(events) != manifest.get("events_sha256"):
            raise ArchiveError("events.jsonl の識別値が一致しません")
        trial = dict(meta=manifest.get("meta"), status=manifest.get("status"),
                     reason=manifest.get("reason"), frames=frames)
        _check_run(**trial)
        if _sha(report) != manifest.get("verification_sha256") or report != _files(trial)["verification.csv"]:
            raise ArchiveError("verification.csv の識別値または検査結果が一致しません")
        return trial
