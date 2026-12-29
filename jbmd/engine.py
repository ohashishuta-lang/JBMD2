"""One logical clock. No renderer or socket controls message order."""
from __future__ import annotations

import hashlib
import json
import platform
import sqlite3
import threading
import uuid
from collections import defaultdict
from datetime import datetime, timezone
from pathlib import Path

from . import __version__
from .cases import load_case, expected, check_frame
from .devices import Devices

ROOT = Path(__file__).parent
FINAL = {"passed", "failed"}


def digest(obj):
    raw = json.dumps(obj, ensure_ascii=False, allow_nan=False, sort_keys=True,
                     separators=(",", ":")).encode()
    return hashlib.sha256(raw).hexdigest()


def identity():
    return {name: hashlib.sha256((ROOT / name).read_bytes().replace(b"\r\n", b"\n")).hexdigest()
            for name in ("engine.py", "cases.py", "devices.py", "wire.py", "data/expected.json")}


def logical(frames):
    """Remove per-invocation identifiers only. Keep content and order, even on retries."""
    return [{**{k: v for k, v in f.items() if k != "run"},
             **{field: [{k: v for k, v in item.items() if k != "run"} for item in f[field]]
                for field in ("emitted", "delivered")}} for f in frames]


def comparison(left, right, change="none"):
    """Only an explicitly named experimental factor may differ."""
    if change not in ("none", "receiver", "delay"):
        raise ValueError("比較条件が不明です")
    a, b = left["meta"], right["meta"]
    issues = []
    if left["status"] not in FINAL or right["status"] not in FINAL:
        issues.append("未完了の試行")
    for field in ("engine", "runtime", "end", "version", "schema"):
        if a[field] != b[field]:
            issues.append(field)
    if change != "receiver" and a["receiver"] != b["receiver"]:
        issues.append("受信機の相違")
    if change == "delay":
        if {a["case"], b["case"]} != {"S00", "S01"}:
            issues.append("遅延比較はS00とS01のみ")
    elif a["case"] != b["case"]:
        issues.append("事例の相違")
    for side in (a, b):
        if side["scenario"] != load_case(side["case"]):
            issues.append("入力条件が標準事例と異なる")
    if "external" in (a["receiver"], b["receiver"]):
        issues.append("外部装置の版を確認できません")
    if a["mode"] != b["mode"]:
        issues.append("実行方式の相違")
    if issues:
        return {"comparable": False, "reasons": issues, "changed": None, "same": None}
    lf, rf = logical(left["frames"]), logical(right["frames"])
    changed = [f["tick"] for f, g in zip(lf, rf, strict=True) if f["state"] != g["state"]]
    return {"comparable": True, "reasons": [], "changed": changed,
            "same": digest(lf) == digest(rf), "left": digest(lf), "right": digest(rf)}


class ExerciseClock:
    """Pace model ticks. Manual steps are consumed only while paused."""
    def __init__(self, speed=0):
        self.condition = threading.Condition()
        self.speed = speed
        self.credits = 0
        self.cancelled = False
        self.epoch = 0

    def command(self, action):
        with self.condition:
            if action == "stop":
                self.cancelled = True
            elif action == "step":
                if self.speed:
                    raise ValueError("1秒送りは一時停止中のみ可能です")
                self.credits += 1
            elif action in ("pause", "play", "fast", "finish"):
                self.speed = {"pause": 0, "play": 1, "fast": 4, "finish": -1}[action]
                self.credits = 0
            else:
                raise ValueError("不明な時計操作です")
            self.epoch += 1
            self.condition.notify_all()

    def advance(self):
        with self.condition:
            while not self.cancelled:
                if self.speed < 0:
                    return True
                if self.speed == 0:
                    if self.credits:
                        self.credits -= 1
                        return True
                    self.condition.wait()
                else:
                    seq = self.epoch
                    if not self.condition.wait_for(lambda: self.epoch != seq, 1 / self.speed):
                        return True
            return False


def metadata(case_id, mode, receiver):
    case = load_case(case_id)
    parts = identity()
    return {"schema": 1, "version": __version__, "case": case_id, "scenario": case,
            "run": uuid.uuid4().hex, "receiver": receiver, "mode": mode, "end": case["end"],
            "engine": digest(parts), "components": parts, "input": digest(case),
            "runtime": {"python": platform.python_version(), "sqlite": sqlite3.sqlite_version},
            "started": datetime.now(timezone.utc).isoformat(timespec="seconds")}


def frames(meta, devices, clock=None):
    """No oracle or arrival schedule is sent to the receiving process."""
    queue = defaultdict(list)
    origin = {}
    messages = meta["scenario"]["messages"]
    for t in range(meta["end"] + 1):
        if t and clock and not clock.advance():
            return
        scheduled = [m for m in messages if m["sent"] == t]
        output = devices.emit(t, [{k: m[k] for k in ("id", "rev", "zone", "seq")}
                                  for m in scheduled])
        for msg, row in zip(output, scheduled, strict=True):
            origin[msg["id"]] = {"rev": msg["rev"], "zone": msg["zone"]}
            for attempt, at in enumerate(row["arrivals"], 1):
                queue[at].append(dict(msg, attempt=attempt, at=at))
        arriving = sorted(queue.pop(t, []), key=lambda m: (m["source"], m["seq"], m["attempt"]))
        received = devices.receive(t, arriving)
        frame = {"run": meta["run"], "tick": t, "emitted": output, "delivered": arriving,
                 "source": origin.copy(), "state": received["state"],
                 "decisions": received["decisions"], "expected": expected(meta["case"], t)}
        frame["errors"] = check_frame(meta["case"], frame)
        yield frame


def execute(db, meta, clock=None, receiver_cmd=None, timeout=5, notify=None):
    """Call db.start(meta) once before this call. Only publish committed frames."""
    run = meta["run"]
    errors = []
    last = -1
    try:
        receiver = "strict" if receiver_cmd else meta["receiver"]
        with Devices(run, mode=meta["mode"], receiver=receiver, receiver_cmd=receiver_cmd,
                     timeout=timeout) as devices:
            for f in frames(meta, devices, clock):
                db.append(run, f)
                last = f["tick"]
                errors.extend(f["errors"])
                if notify:
                    notify(last)
        if last != meta["end"]:
            db.finish(run, "incomplete", "手動停止")
        else:
            db.finish(run, "failed" if errors else "passed", errors[0] if errors else "")
    except BaseException as exc:
        db.finish(run, "incomplete", str(exc)[:500] or type(exc).__name__)
        raise
    return db.get(run)


def run_case(db, case_id="S01", mode="process", receiver="strict", *, receiver_cmd=None,
             clock=None, timeout=5):
    meta = metadata(case_id, mode, "external" if receiver_cmd else receiver)
    db.start(meta)
    return execute(db, meta, clock, receiver_cmd, timeout)


def recompute(db, trial):
    """Run a *new* local trial. Never execute a command obtained from an archive."""
    meta = trial["meta"]
    if (trial["status"] not in FINAL or meta.get("receiver") not in {"strict", "last"}
            or meta["scenario"] != load_case(meta["case"])
            or meta["engine"] != digest(identity())):
        raise ValueError("再計算には現在版と同一の内蔵事例・装置・完了記録が必要です")
    fresh = run_case(db, meta["case"], meta["mode"], meta["receiver"])
    return {"run": fresh["meta"]["run"], **comparison(trial, fresh)}
