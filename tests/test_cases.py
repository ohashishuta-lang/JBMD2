"""Acceptance checks for published fixtures, independent of all receiver implementations."""

import unittest
from copy import deepcopy
from unittest.mock import patch

from jbmd.cases import CASE_IDS, check_frame, expected, load_case, validate_case


class CaseTests(unittest.TestCase):
    def test_case_set_and_transmissions(self):
        self.assertEqual(CASE_IDS, ("S00", "S01", "S02", "S03", "S04", "S05", "S06"))
        baseline = load_case("S00")["messages"]
        self.assertEqual(len(baseline), 9)
        self.assertTrue(all(row["arrivals"] == [row["sent"] + 1] for row in baseline))
        for name in CASE_IDS:
            with self.subTest(name=name):
                scenario = load_case(name)
                self.assertEqual(scenario["end"], 20)
                rows = scenario["messages"]
                self.assertEqual(rows[:6], baseline[:6])
                self.assertEqual(len(rows), len(baseline))
                for row, ref in zip(rows, baseline, strict=True):
                    self.assertEqual({**row, "arrivals": ref["arrivals"]}, ref)
                for t in range(21):
                    frame = expected(name, t)
                    attempts = sum(row["arrivals"].count(t) for row in rows)
                    self.assertEqual(len(frame["decisions"]), attempts, (name, t))
                    self.assertEqual(check_frame(name, {"tick": t, **frame}), [])

    def test_only_one_delivery_differs_in_s01(self):
        normal = load_case("S00")["messages"]
        delayed = load_case("S01")["messages"]
        self.assertEqual(normal[7]["arrivals"], [13])
        normal[7]["arrivals"] = [18]
        self.assertEqual(normal, delayed)
        changed = [t for t in range(21) if expected("S00", t)["state"] != expected("S01", t)["state"]]
        self.assertEqual(changed, [13, 14])
        for t in (13, 14):
            self.assertEqual(expected("S01", t)["state"]["T-07"], {"zone": "A", "rev": 1})
            self.assertEqual(expected("S00", t)["state"]["T-07"], {"zone": "B", "rev": 2})

    def test_s06_first_revision_arrives_after_second_before_end(self):
        rows = load_case("S00")["messages"]
        rows[6]["arrivals"] = [14]
        self.assertEqual(load_case("S06")["messages"], rows)
        for t in range(21):
            frame = expected("S06", t)
            if t < 13:
                self.assertNotIn("T-07", frame["state"])
            elif t < 15:
                self.assertEqual(frame["state"]["T-07"], {"rev": 2, "zone": "B"})
            else:
                self.assertEqual(frame["state"]["T-07"], {"rev": 3, "zone": None})
        self.assertEqual([expected("S06", t)["decisions"] for t in (13, 14, 15)],
                         [["apply"], ["stale"], ["apply"]])

    def test_identifies_failing_receiver_and_undeclared_state(self):
        frame = expected("S01", 18)
        self.assertEqual(frame["decisions"], ["stale"])
        self.assertEqual(frame["state"]["T-07"], {"rev": 3, "zone": None})
        frame["state"]["T-07"] = {"rev": 2, "zone": "B"}
        frame["decisions"][0] = "apply"
        errors = check_frame("S01", {"tick": 18, **frame})
        self.assertEqual(len(errors), 2)
        self.assertIn("T-07", errors[0])
        self.assertIn("18秒", errors[0])
        self.assertIn("stale", errors[1])
        self.assertEqual(expected("S01", 18)["decisions"], ["stale"])
        frame = expected("S01", 11)
        frame["state"]["T-07"]["rev"] = True
        self.assertTrue(check_frame("S01", {"tick": 11, **frame}))
        self.assertTrue(check_frame("S01", {"tick": 0, "state": {"T-00": None}, "decisions": []}))

    def test_duplicate_loss_flush_and_tie(self):
        self.assertEqual(expected("S02", 14)["decisions"], ["duplicate"])
        self.assertEqual(expected("S03", 13)["decisions"], [])
        self.assertEqual(expected("S03", 14)["state"]["T-07"]["rev"], 1)
        self.assertNotIn("T-07", expected("S04", 15)["state"])
        self.assertEqual(expected("S04", 16)["decisions"], ["apply"] * 3)
        self.assertEqual(expected("S05", 15)["decisions"], ["apply", "duplicate", "apply"])
        for name in CASE_IDS:
            self.assertEqual(expected(name, 20)["state"]["T-07"], {"rev": 3, "zone": None})

    def test_invalid_schema_ticks_and_identifiers(self):
        for bad_id in ("S100", "../cases", "s01", "", 0):
            with self.assertRaises(ValueError):
                load_case(bad_id)
            with self.assertRaises(ValueError):
                expected(bad_id, 0)
        for tick in (True, -1, 0.0, 21):
            with self.assertRaises(ValueError):
                expected("S00", tick)
        pristine = load_case("S00")
        for replacement in ({"end": 20.0}, {"schema": True}, {"secret": "unknown"}, {"messages": []}):
            with self.assertRaises(ValueError):
                validate_case(pristine | replacement)
        for replacement in ({"seq": True}, {"sent": -1}, {"id": "X-1"}, {"rev": 2},
                            {"arrivals": [1, 0]}, {"arrivals": [21]}, {"zone": "Z"},
                            {"arrivals": [False]}, {"zone": None}):
            case = deepcopy(pristine)
            case["messages"][0].update(replacement)
            with self.subTest(replacement=replacement), self.assertRaises(ValueError):
                validate_case(case)
        wrong = deepcopy(pristine)
        wrong["messages"][-1]["arrivals"] = [13]
        with self.assertRaises(ValueError):
            validate_case(wrong)
        with patch("jbmd.cases._read", return_value=pristine):
            with self.assertRaises(ValueError):
                load_case("S01")


if __name__ == "__main__":
    unittest.main()
