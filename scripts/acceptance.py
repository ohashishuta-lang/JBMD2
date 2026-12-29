"""Timed V02 matrix using the actual local A/B processes and exercise clock."""

import argparse
import json
import sys
import tempfile
import time
from concurrent.futures import ThreadPoolExecutor, as_completed
from pathlib import Path

sys.path.insert(0, str(Path(__file__).resolve().parents[1]))
from jbmd.archive import Archive
from jbmd.cases import CASE_IDS
from jbmd.engine import ExerciseClock, digest, logical, run_case


def trial(db_path, case_id, speed):
    started = time.monotonic()
    result = run_case(Archive(db_path), case_id, mode="process", clock=ExerciseClock(speed))
    elapsed = time.monotonic() - started
    if result["status"] != "passed":
        raise ValueError(result["reason"] or result["status"])
    if speed > 0 and elapsed < result["meta"]["end"] / speed:
        raise ValueError("clock ran faster than scheduled")
    return digest(logical(result["frames"])), elapsed, result["meta"]["engine"]


def main():
    ap = argparse.ArgumentParser(description=__doc__)
    ap.add_argument("--workers", type=int, choices=range(1, 11), default=8)
    ap.add_argument("--quick", action="store_true", help="one unpaced run per case without timing checks")
    args = ap.parse_args()
    speeds = {"instant": -1} if args.quick else {"1x": 1, "4x": 4, "instant": -1}
    repeats = 1 if args.quick else 10
    total = repeats * len(CASE_IDS) * len(speeds)
    results = {case: {speed: [] for speed in speeds} for case in CASE_IDS}
    signatures = {case: set() for case in CASE_IDS}
    engines, errors = set(), []
    started = time.monotonic()
    with tempfile.TemporaryDirectory(prefix="jbmd-accept-") as root:
        with ThreadPoolExecutor(max_workers=args.workers) as pool:
            tasks = {}
            for name, rate in speeds.items():
                for i in range(repeats):
                    for case in CASE_IDS:
                        db = Path(root) / f"{case}-{name}-{i}.db"
                        tasks[pool.submit(trial, db, case, rate)] = (case, name, i)
            for n, future in enumerate(as_completed(tasks), 1):
                case, name, iteration = tasks[future]
                try:
                    signature, elapsed, engine = future.result()
                    engines.add(engine)
                    signatures[case].add(signature)
                    results[case][name].append(elapsed)
                except Exception as exc:
                    errors.append(f"{case}/{name}/{iteration + 1}: {exc}")
                if n % args.workers == 0 or n == total:
                    print(f"{n}/{total} completed, {len(errors)} errors", file=sys.stderr, flush=True)
    summary = {}
    if len(engines) != 1:
        errors.append("Engine identity changed or was unavailable")
    for case, groups in results.items():
        if len(signatures[case]) != 1:
            errors.append(f"{case}: expected one logical event stream")
        summary[case] = {
            "logical_sha256": sorted(signatures[case]),
            "clocks": {
                speed: {"count": len(times), "min_s": round(min(times), 3) if times else None,
                        "max_s": round(max(times), 3) if times else None}
                for speed, times in groups.items()
            },
        }
    print(json.dumps({
        "test": "V02 clock matrix", "mode": "process", "workers": args.workers,
        "status": "failed" if errors else "smoke_only" if args.quick else "passed",
        "elapsed_s": round(time.monotonic() - started, 3),
        "scheduled": total, "completed_without_error": total - sum(
            1 for task in tasks if task.exception() is not None
        ),
        "engine_sha256": sorted(engines), "cases": summary, "errors": errors,
        "not_run": ["V01", "V02 slow viewer", "V02 pause/step", "V03", "V04", "V05",
                    "V06 independent setup"] + (["V02 full clock matrix"] if args.quick else []),
    }, indent=2, ensure_ascii=False))
    return int(bool(errors))


if __name__ == "__main__":
    raise SystemExit(main())
