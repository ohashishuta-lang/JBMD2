"""Qualify a receiver against the synthetic cases in a fixed order."""

from copy import deepcopy

from .cases import CASE_IDS
from .devices import DeviceError
from .engine import comparison, execute, metadata


def _trial(db, row, side, mode, receiver, command=None):
    # Use run_case's two phases explicitly: an endpoint may fail after the
    # archive has accepted the ID, before execute can return the trial.
    row[side + "_status"] = "incomplete"
    meta = metadata(row["case"], mode, receiver)
    db.start(meta)
    row[side] = meta["run"]
    trial = execute(db, meta, receiver_cmd=command)
    row[side + "_status"] = trial["status"]
    ticks = [frame["tick"] for frame in trial["frames"] if frame["errors"]]
    if side == "baseline":
        row["baseline_failed_ticks"] = ticks
    else:
        row["failed_ticks"] = ticks
        row["decision_ticks"] = [f["tick"] for f in trial["frames"]
                                 if f["decisions"] != f["expected"]["decisions"]]
    return trial


def _pair(db, row, mode, receiver, command):
    baseline = _trial(db, row, "baseline", mode, "strict")
    if baseline["status"] != "passed":
        row["reason"] = "基準試行が合格しませんでした。" + baseline["reason"]
        return
    candidate = _trial(db, row, "candidate", mode, receiver, command)
    row["reason"] = candidate["reason"]
    if candidate["status"] not in ("passed", "failed"):
        return
    if receiver == "external":
        # The independent oracle can still grade each tick. No version or
        # repeatability claim is possible for the caller's executable.
        row["comparison"] = "skipped"
    else:
        result = comparison(baseline, candidate, change="receiver")
        if not result["comparable"]:
            row["reason"] = "比較不可 " + "、".join(result["reasons"])
            return
        row["comparison"] = "compared"
        row["changed"] = result["changed"]
        if candidate["status"] == "passed" and not result["same"]:
            row["reason"] = "合格した試行の論理イベント列が基準と異なります。"
            return
    row["status"] = candidate["status"]


def run_suite(db, *, mode="process", receiver_cmd=None, progress=None):
    """Record one pair per case. An invalid baseline or device fault stops the suite.

    The callback receives a detached JSON snapshot after each pair, including
    the terminal snapshot. External programs are explicitly supplied by the
    caller, never read back from a stored run.
    """
    if mode not in ("memory", "process"):
        raise ValueError("実行方式が不正です")
    if receiver_cmd is not None:
        if (mode != "process" or not isinstance(receiver_cmd, list) or not receiver_cmd
                or not all(isinstance(a, str) and "\0" not in a for a in receiver_cmd)
                or not receiver_cmd[0].strip()):
            raise ValueError("外部受信機には process モードと起動コマンドが必要です")
        receiver_cmd = receiver_cmd.copy()
    receiver = "external" if receiver_cmd else "last"
    report = dict(status="running", rows=[], total=len(CASE_IDS), receiver=receiver, mode=mode)
    for case in CASE_IDS:
        row = dict(case=case, status="incomplete", baseline=None, candidate=None,
                   baseline_status="skipped", candidate_status="skipped", failed_ticks=[],
                   baseline_failed_ticks=[], decision_ticks=[], changed=None,
                   comparison="unavailable", reason="")
        try:
            _pair(db, row, mode, receiver, receiver_cmd)
        except (DeviceError, ValueError, OSError) as exc:
            row["reason"] = str(exc)[:500] or type(exc).__name__
        report["rows"].append(row)
        if row["status"] == "incomplete":
            report["status"] = "incomplete"
        elif len(report["rows"]) == report["total"]:
            ok = all(r["status"] == "passed" for r in report["rows"])
            report["status"] = "passed" if ok else "failed"
        if progress is not None:
            progress(deepcopy(report))
        if report["status"] != "running":
            break
    return report
