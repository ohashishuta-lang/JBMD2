"""Receiver contract for S00-S05, written from docs/scenarios.md.

The answer key (data/expected.json) and the scorer are stubbed out, so these
checks depend only on the scenario inputs and the two built-in receivers.
"""

import unittest
from unittest.mock import patch

from jbmd import engine
from jbmd.cases import load_case
from jbmd.devices import DeviceError, Devices
from jbmd.wire import Session, reduce_reports

CASES = ("S00", "S01", "S02", "S03", "S04", "S05")
TICKS = range(21)
END = {"rev": 3, "zone": None}
A1 = {"rev": 1, "zone": "A"}
B2 = {"rev": 2, "zone": "B"}

# The six reports shared by every case each arrive alone and are all applied.
COMMON = {1: ["apply"], 2: ["apply"], 4: ["apply"], 6: ["apply"], 8: ["apply"], 9: ["apply"]}
# T-07 under the strict receiver: {tick: decisions}, then {first tick: state}.
T07 = {
    "S00": ({11: ["apply"], 13: ["apply"], 15: ["apply"]}, {11: A1, 13: B2, 15: END}),
    "S01": ({11: ["apply"], 15: ["apply"], 18: ["stale"]}, {11: A1, 15: END}),
    "S02": ({11: ["apply"], 13: ["apply"], 14: ["duplicate"], 15: ["apply"]},
            {11: A1, 13: B2, 15: END}),
    "S03": ({11: ["apply"], 15: ["apply"]}, {11: A1, 15: END}),
    "S04": ({16: ["apply", "apply", "apply"]}, {16: END}),
    "S05": ({11: ["apply"], 15: ["apply", "duplicate", "apply"]}, {11: A1, 15: END}),
}


def play(case, receiver):
    """Run one case in memory. Return its frames and the batches B really received."""
    batches = {}
    handle = Session.handle

    def spy(session, msg):
        if session.role == "B" and msg["op"] == "step":
            batches[msg["tick"]] = [dict(item) for item in msg["items"]]
        return handle(session, msg)

    scenario = load_case(case)
    run = f"{case}-{receiver}"
    meta = {"run": run, "case": case, "scenario": scenario, "end": scenario["end"]}
    with patch.object(engine, "expected", return_value=None), \
            patch.object(engine, "check_frame", return_value=[]), \
            patch.object(Session, "handle", spy), \
            Devices(run, mode="memory", receiver=receiver) as devices:
        frames = list(engine.frames(meta, devices))
    return frames, batches


def differing(left, right, field):
    return [a["tick"] for a, b in zip(left, right, strict=True) if a[field] != b[field]]


class ReceiverContractTests(unittest.TestCase):
    @classmethod
    def setUpClass(cls):
        cls.runs = {(case, receiver): play(case, receiver)
                    for case in CASES for receiver in ("strict", "last")}

    def frames(self, case, receiver="strict"):
        return self.runs[case, receiver][0]

    def test_all_runs_cover_every_tick(self):
        for key, (frames, batches) in self.runs.items():
            with self.subTest(run=key):
                self.assertEqual([f["tick"] for f in frames], list(TICKS))
                self.assertEqual(list(batches), list(TICKS))

    def test_strict_timeline_matches_scenario_document(self):
        for case, (decisions, states) in T07.items():
            timeline = {**COMMON, **decisions}
            current = None
            for frame in self.frames(case):
                tick = frame["tick"]
                current = states.get(tick, current)
                with self.subTest(case=case, tick=tick):
                    self.assertEqual(frame["decisions"], timeline.get(tick, []))
                    self.assertEqual(frame["state"].get("T-07"), current)

    def test_receivers_differ_only_in_s01(self):
        for case in CASES:
            strict, last = self.frames(case), self.frames(case, "last")
            with self.subTest(case=case):
                # A wrong decision lasts one tick, but the wrong state persists.
                self.assertEqual(differing(strict, last, "decisions"),
                                 [18] if case == "S01" else [])
                self.assertEqual(differing(strict, last, "state"),
                                 [18, 19, 20] if case == "S01" else [])

    def test_delay_alone_changes_s00_to_s01(self):
        left, right = self.frames("S00"), self.frames("S01")
        self.assertEqual(differing(left, right, "state"), [13, 14])
        self.assertEqual(differing(left, right, "decisions"), [13, 18])

    def test_s01_after_termination(self):
        for receiver, decision, final in (("strict", "stale", END), ("last", "apply", B2)):
            frames = self.frames("S01", receiver)
            with self.subTest(receiver=receiver):
                self.assertEqual([frames[t]["state"]["T-07"] for t in (15, 16, 17)], [END] * 3)
                self.assertEqual(frames[18]["decisions"], [decision])
                self.assertEqual([frames[t]["state"]["T-07"] for t in (18, 19, 20)], [final] * 3)
                # Only T-07 may be touched by the late report.
                for name in ("T-12", "T-23"):
                    self.assertEqual(frames[20]["state"][name], frames[14]["state"][name])

    def test_simultaneous_arrivals_are_processed_in_order(self):
        wanted = {
            "S04": (16, [(7, 1), (8, 1), (9, 1)], [A1, B2, END]),
            "S05": (15, [(8, 1), (8, 2), (9, 1)], [B2, B2, END]),
        }
        for case, (tick, order, states) in wanted.items():
            for receiver in ("strict", "last"):
                frames, batches = self.runs[case, receiver]
                items = batches[tick]
                with self.subTest(case=case, receiver=receiver):
                    self.assertEqual([(i["seq"], i["attempt"]) for i in items], order)
                    self.assertEqual(frames[tick]["decisions"], T07[case][0][tick])
                    # Replay growing prefixes to expose states hidden within the tick.
                    before = frames[tick - 1]["state"]
                    seen = {(k, v["rev"]): v["zone"] for k, v in before.items()}
                    steps = [reduce_reports(before, seen, items[:n], receiver)[0]["T-07"]
                             for n in range(1, len(items) + 1)]
                    self.assertEqual(steps, states)
                    self.assertEqual(frames[tick]["state"]["T-07"], states[-1])

    def test_out_of_order_batch_is_rejected(self):
        for case, tick in (("S04", 16), ("S05", 15)):
            items = self.runs[case, "strict"][1][tick]
            for receiver in ("strict", "last"):
                session = Session("B", receiver)
                header = {"schema": 1, "run": f"{case}-strict", "device": "B"}
                session.handle({**header, "op": "hello"})
                with self.subTest(case=case, receiver=receiver):
                    with self.assertRaisesRegex(DeviceError, "^UNSORTED$"):
                        session.handle({**header, "op": "step", "tick": tick,
                                        "items": items[::-1]})
                    self.assertEqual((session.state, session.tick), ({}, -1))


if __name__ == "__main__":
    unittest.main()
