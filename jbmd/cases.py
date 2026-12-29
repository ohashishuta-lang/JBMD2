"""Synthetic inputs and an independent, hand-authored receiver oracle (schema 1)."""

import json
import re
from functools import lru_cache
from importlib.resources import files

CASE_IDS = tuple(f"S{i:02d}" for i in range(7))
END = 20
_TRACK = re.compile(r"T-[0-9]{2}")
_ZONES = ("A", "B", "C", "D", None)


def _require(ok: bool, description: str) -> None:
    if not ok:
        raise ValueError(description)


def _tick(value: object) -> bool:
    return type(value) is int and 0 <= value <= END


def _object(pairs):
    obj = dict(pairs)
    _require(len(pairs) == len(obj), "JSONのキーが重複しています。")
    return obj


def _read(name: str) -> dict:
    raw = files("jbmd").joinpath("data", name).read_text(encoding="utf-8")
    return json.loads(raw, object_pairs_hook=_object)


def _header(doc, keys: set[str]) -> None:
    _require(isinstance(doc, dict) and doc.keys() == keys, "定義の項目に過不足があります。")
    _require(type(doc["schema"]) is int and doc["schema"] == 1, "仕様版が異なります。")
    _require(_tick(doc["end"]) and doc["end"] == END, f"終了時刻は{END}秒です。")


def validate_case(doc: dict) -> None:
    """Reject invalid source sequences, without confusing delivery loss with malformed input."""
    _header(doc, {"id", "schema", "end", "title", "description", "messages"})
    _require(doc["id"] in CASE_IDS, "未対応の事例IDです。")
    for key in ("title", "description"):
        _require(isinstance(doc[key], str) and doc[key].strip(), f"{key}が必要です。")
    rows = doc["messages"]
    _require(isinstance(rows, list) and rows, "報告一覧が必要です。")
    revisions = {}
    ended = set()
    previous = 0
    for seq, row in enumerate(rows, 1):
        label = f"報告{seq}"
        keys = {"id", "rev", "seq", "sent", "arrivals", "zone"}
        _require(isinstance(row, dict) and row.keys() == keys, f"{label}の項目が不正です。")
        name, sent, rev = row["id"], row["sent"], row["rev"]
        _require(isinstance(name, str) and _TRACK.fullmatch(name), f"{label}の航跡IDが不正です。")
        _require(name not in ended, f"{name}は終了済みです。")
        _require(type(row["seq"]) is int and row["seq"] == seq, f"{label}の送信連番が不正です。")
        _require(_tick(sent) and previous <= sent, f"{label}の発行時刻が不正です。")
        _require(type(rev) is int and rev == revisions.get(name, 0) + 1,
                 f"{label}の版番号が不正です。")
        _require(row["zone"] in _ZONES, f"{label}の区画が不正です。")
        arrivals = row["arrivals"]
        _require(isinstance(arrivals, list) and all(_tick(a) and sent <= a for a in arrivals)
                 and arrivals == sorted(arrivals), f"{label}の到着時刻が不正です。")
        previous = sent
        revisions[name] = rev
        if row["zone"] is None:
            ended.add(name)


def load_case(case_id: str) -> dict:
    """Read a fresh, validated copy of one built-in case. No arbitrary filenames."""
    _require(case_id in CASE_IDS, "未対応の事例IDです。")
    doc = _read(f"{case_id}.json")
    validate_case(doc)
    _require(doc["id"] == case_id, "事例IDとファイル名が一致しません。")
    return doc


@lru_cache(maxsize=1)
def _oracle() -> dict:
    """Validate the separately reviewed answers without running a simulation."""
    doc = _read("expected.json")
    _header(doc, {"schema", "end", "common", "cases"})
    _require(isinstance(doc["cases"], dict) and set(doc["cases"]) == set(CASE_IDS),
             "正解表の事例が不足または重複しています。")
    for block in [doc["common"], *doc["cases"].values()]:
        _require(isinstance(block, dict) and block.keys() == {"tracks", "decisions"}
                 and isinstance(block["tracks"], dict) and isinstance(block["decisions"], dict),
                 "正解表の項目が不正です。")
        for name, rows in block["tracks"].items():
            _require(_TRACK.fullmatch(name) and isinstance(rows, list) and rows,
                     "正解表の航跡が不正です。")
            previous = -1
            for row in rows:
                _require(isinstance(row, list) and len(row) == 3, "正解表に3項目が必要です。")
                start, rev, zone = row
                _require(_tick(start) and previous < start and type(rev) is int and rev > 0
                         and zone in _ZONES, f"正解表の{name}が不正です。")
                previous = start
        for t, choices in block["decisions"].items():
            _require(t in {str(i) for i in range(END + 1)} and isinstance(choices, list)
                     and choices and all(c in ("apply", "duplicate", "stale") for c in choices),
                     "正解表の時刻または判定が不正です。")
    for case in doc["cases"].values():
        for key in ("tracks", "decisions"):
            _require(not case[key].keys() & doc["common"][key].keys(),
                     f"正解表の共通部と個別部で{key}が重複しています。")
    return doc


def expected(case_id: str, tick: int) -> dict:
    """Look up fixed intervals, never derive answers from inputs or receiver logic."""
    _require(case_id in CASE_IDS, "未対応の事例IDです。")
    _require(_tick(tick), "演習時刻が範囲外です。")
    doc = _oracle()
    state, decisions = {}, []
    for block in (doc["common"], doc["cases"][case_id]):
        for name, rows in block["tracks"].items():
            for start, rev, zone in reversed(rows):
                if start <= tick:
                    state[name] = {"rev": rev, "zone": zone}
                    break
        decisions.extend(block["decisions"].get(str(tick), ()))
    return {"state": state, "decisions": decisions}


def check_frame(case_id: str, frame: dict) -> list[str]:
    """Compare all receiver state, including tombstones and decision order."""
    tick = frame.get("tick")
    want = expected(case_id, tick)
    errors = []
    state = frame.get("state")
    if not isinstance(state, dict):
        errors.append(f"{tick}秒 受信状態が欠落または不正です。")
    else:
        for name in sorted(state.keys() | want["state"].keys(), key=str):
            goal = want["state"].get(name)
            actual = state.get(name)
            if name not in want["state"] or actual != goal or type(actual["rev"]) is not int:
                errors.append(f"{tick}秒 {name} の状態 期待 {goal!r} ／ 実際 {actual!r}")
    if frame.get("decisions") != want["decisions"]:
        errors.append(f"{tick}秒 判定 期待 {want['decisions']} ／ 実際 {frame.get('decisions')}")
    return errors
