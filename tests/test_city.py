"""Checks for the read-only PLATEAU streetscape, independent of exercises."""

import hashlib
import json
import math
from pathlib import Path
import unittest

CITY = Path(__file__).resolve().parents[1] / "jbmd/static/city.json"


class CityTests(unittest.TestCase):
    def test_source_and_attribution(self):
        raw = CITY.read_bytes()
        self.assertLess(len(raw), 600_000)
        self.assertEqual(hashlib.sha256(raw).hexdigest(),
                         "3bf65c9d5fa23689b09db0daeb13b4ff6df9c90b4a4fa6d7834ff3ba65b4c0d0")
        data = json.loads(raw)
        self.assertEqual(set(data), {"title", "year", "source", "attribution", "license", "buildings"})
        self.assertEqual((data["title"], data["year"]), ("札幌市中央区", 2020))
        self.assertEqual(data["source"], "https://www.mlit.go.jp/plateau/open-data/")
        self.assertEqual(data["license"], "CC BY 4.0")
        for word in ("札幌市", "PLATEAU", "加工"):
            self.assertIn(word, data["attribution"])

    def test_local_exterior_rings_and_heights(self):
        buildings = json.loads(CITY.read_bytes())["buildings"]
        self.assertEqual(len(buildings), 1344)
        self.assertEqual(len({tuple(ring) for _, ring in buildings}), len(buildings))
        for height, ring in buildings:
            self.assertTrue(0 < height <= 106)
            self.assertEqual(len(ring) % 2, 0)
            self.assertGreaterEqual(len(ring), 6)
            points = list(zip(ring[::2], ring[1::2]))
            self.assertEqual(len(set(points)), len(points))
            self.assertTrue(all(math.isfinite(v) for v in ring))
            self.assertTrue(all(abs(x) < 600 and abs(y) < 500 for x, y in points))
            area2 = sum(x * v - y * u for (x, y), (u, v) in zip(points, points[1:] + points[:1]))
            self.assertGreater(area2, 0)
        for axis in (0, 1):
            values = [v for _, ring in buildings for v in ring[axis::2]]
            self.assertAlmostEqual(min(values), -max(values))
            self.assertGreater(max(values) - min(values), 900)
