"""Schema 1. Only fictional sectors, one JSON line per request and response."""

import json
import re
import sys

MAX_LINE = 65536  # includes LF
FIELDS = {"id", "rev", "zone", "seq"}
DELIVERY = FIELDS | {"schema", "run", "source", "sent", "at", "attempt"}
HEADER = {"schema", "run", "device", "op"}


class DeviceError(RuntimeError):
    """Equipment or protocol failure, distinct from simulated message loss."""


def require(condition, code):
    if not condition:
        raise DeviceError(code)


def integer(value, minimum=0):
    return type(value) is int and minimum <= value < 2**53


def _unique(pairs):
    obj = dict(pairs)
    require(len(obj) == len(pairs), "DUPLICATE_KEY")
    return obj


def decode(line):
    require(line, "PROCESS_EOF")
    require(len(line) <= MAX_LINE and line.endswith(b"\n"), "BAD_FRAME")
    try:
        obj = json.loads(line.decode("utf-8"), object_pairs_hook=_unique)
    except (ValueError, RecursionError) as exc:
        raise DeviceError("BAD_JSON") from exc
    require(isinstance(obj, dict), "BAD_OBJECT")
    return obj


def encode(obj):
    data = json.dumps(obj, allow_nan=False, separators=(",", ":")).encode() + b"\n"
    require(len(data) <= MAX_LINE, "BAD_FRAME")
    return data


def check_header(msg, run, device, op):
    require(type(msg.get("schema")) is int and msg["schema"] == 1, "BAD_SCHEMA")
    require(msg.get("run") == run, "WRONG_RUN")
    require(msg.get("device") == device, "WRONG_DEVICE")
    require(msg.get("op") == op, "BAD_OPERATION")


def check_value(key, value):
    require(isinstance(key, str) and re.fullmatch(r"T-[0-9]{2}", key), "BAD_ID")
    require(integer(value["rev"], 1), "BAD_REVISION")
    require(value["zone"] in ("A", "B", "C", "D", None), "BAD_ZONE")


def check_items(run, role, tick, items):
    require(integer(tick), "BAD_TICK")
    require(isinstance(items, list), "BAD_LIST")
    previous = (0, 0)
    for item in items:
        keys = FIELDS if role == "A" else DELIVERY
        require(isinstance(item, dict) and item.keys() == keys, "BAD_FIELDS")
        check_value(item["id"], item)
        require(integer(item["seq"], 1), "BAD_SEQ")
        if role == "B":
            require(type(item["schema"]) is int and item["schema"] == 1, "BAD_SCHEMA")
            require(item["run"] == run, "WRONG_RUN")
            require(item["source"] == "A", "WRONG_SOURCE")
            require(integer(item["sent"]) and item["sent"] <= tick, "BAD_SENT")
            require(integer(item["at"]) and item["at"] == tick, "BAD_ARRIVAL")
            require(integer(item["attempt"], 1), "BAD_ATTEMPT")
        order = (item["seq"], item.get("attempt", 0))
        require(order > previous, "UNSORTED")
        previous = order


def publish(run, tick, items):
    return [dict(item, schema=1, run=run, source="A", sent=tick) for item in items]


def reduce_reports(state, seen, items, receiver):
    """One transaction. Never modify the previous snapshot on failure."""
    state, seen = state.copy(), seen.copy()
    decisions = []
    for item in items:
        key, rev, zone = item["id"], item["rev"], item["zone"]
        old = state.get(key)
        identity = (key, rev)
        require(identity not in seen or seen[identity] == zone, "CONFLICT")
        seen[identity] = zone
        if old and rev == old["rev"]:
            decisions.append("duplicate")
        elif old and rev < old["rev"] and receiver == "strict":
            decisions.append("stale")
        else:
            # The negative control deliberately accepts outdated revisions.
            require(not old or rev < old["rev"] or old["zone"] is not None, "AFTER_END")
            state[key] = {"rev": rev, "zone": zone}
            decisions.append("apply")
    return state, seen, decisions


class Session:
    """One independent endpoint. B never receives the plan or the answer key."""

    def __init__(self, role, receiver="strict"):
        self.role, self.receiver = role, receiver
        self.run = None
        self.state, self.seen = {}, {}
        self.tick, self.count, self.max_seq = -1, 0, 0

    def handle(self, msg):
        if self.run is None:
            run = msg.get("run")
            require(isinstance(run, str) and 0 < len(run) <= 128, "BAD_RUN")
            check_header(msg, run, self.role, "hello")
            require(msg.keys() == HEADER, "BAD_FIELDS")
            self.run = run
            return dict(msg, op="ready")

        if msg.get("op") == "stop":
            check_header(msg, self.run, self.role, "stop")
            require(msg.keys() == HEADER, "BAD_FIELDS")
            return dict(msg, op="stopped", tick=self.tick, count=self.count, max_seq=self.max_seq)

        check_header(msg, self.run, self.role, "step")
        require(msg.keys() == HEADER | {"tick", "items"}, "BAD_FIELDS")
        tick, items = msg["tick"], msg["items"]
        check_items(self.run, self.role, tick, items)
        require(tick > self.tick, "TICK_ORDER")
        if self.role == "A":
            require(not items or items[0]["seq"] > self.max_seq, "SEQ_ORDER")
            result = {"reports": publish(self.run, tick, items)}
        else:
            self.state, self.seen, decisions = reduce_reports(
                self.state, self.seen, items, self.receiver
            )
            result = {"decisions": decisions, "state": self.state}
        self.tick = tick
        self.count += len(items)
        if items:
            self.max_seq = max(self.max_seq, items[-1]["seq"])
        return dict(schema=1, run=self.run, device=self.role, op="done", tick=tick, **result)


def main():
    if sys.argv[1:] not in (["A"], ["B"], ["B", "strict"], ["B", "last"]):
        raise SystemExit("python -m jbmd.wire A | B [strict | last]")
    session = Session(*sys.argv[1:])
    while True:
        line = sys.stdin.buffer.readline(MAX_LINE + 1)
        if not line:
            return 1
        try:
            result = session.handle(decode(line))
            data = encode(result)
        except DeviceError as exc:
            print(json.dumps({"error": str(exc)}), flush=True)
            return 1
        sys.stdout.buffer.write(data)
        sys.stdout.buffer.flush()
        if result["op"] == "stopped":
            return 0


if __name__ == "__main__":
    raise SystemExit(main())
