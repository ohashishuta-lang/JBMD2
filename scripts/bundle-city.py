"""Build the local Sapporo streetscape from one pinned PLATEAU CityGML tile.

See docs/city-source.md for the input, attribution and regeneration steps.
This utility does not contact any network service.
"""

import argparse
import hashlib
import json
import math
from pathlib import Path
from xml.etree import ElementTree

SOURCE_SHA256 = "b54facbf9d8fed54700b37db105c363c1c997604a8a870b58a6f3bef2ded15e9"
OUTPUT = Path(__file__).resolve().parents[1] / "jbmd/static/city.json"


def read_rings(source):
    with source.open("rb") as fp:
        if hashlib.file_digest(fp, "sha256").hexdigest() != SOURCE_SHA256:
            raise ValueError("Unexpected source. Check file version and compression.")
        fp.seek(0)
        for _, element in ElementTree.iterparse(fp, events=("end",)):
            if not element.tag.endswith("}Building"):
                continue
            height = element.find("./{*}measuredHeight")
            if height is None or height.get("uom") != "m":
                raise ValueError("Expected measuredHeight in metres")
            h = float(height.text)
            if h != -9999:  # No height is available for these records.
                rings = element.findall("./{*}lod0RoofEdge//{*}exterior//{*}posList")
                if len(rings) != 1 or not 0 < h <= 200:
                    raise ValueError("Unexpected geometry or height")
                numbers = iter(map(float, rings[0].text.split()))
                # JGD2011 + vertical height (EPSG:6697). Omit roof elevation.
                pts = [(lat, lon) for lat, lon, _ in zip(numbers, numbers, numbers, strict=True)]
                if len(pts) < 4 or pts[-1] != pts[0]:
                    raise ValueError("Expected a closed exterior ring")
                yield h, pts[:-1]
            element.clear()


def build(source):
    rings = list(read_rings(source))
    if len(rings) != 1344:
        raise ValueError("Unexpected building count")

    def midpoint(values):
        return (min(values) + max(values)) / 2

    lat0 = midpoint([lat for _, ring in rings for lat, _ in ring])
    lon0 = midpoint([lon for _, ring in rings for _, lon in ring])
    north = math.pi * 6371000 / 180
    east = north * math.cos(math.radians(lat0))
    buildings = []
    for h, ring in rings:
        points = []
        # Work in integer decimetres so orientation and duplicates are exact.
        for lat, lon in ring:
            pt = round((lon - lon0) * east * 10), round((lat - lat0) * north * 10)
            if not points or points[-1] != pt:
                points.append(pt)
        if points[0] == points[-1]:
            points.pop()
        twice_area = sum(x * v - y * u for (x, y), (u, v) in zip(points, points[1:] + points[:1]))
        if not twice_area or len(points) != len(set(points)):
            raise ValueError("Degenerate footprint")
        if twice_area < 0:
            points.reverse()
        buildings.append([h, [number / 10 for pt in points for number in pt]])
    return {
        "title": "札幌市中央区",
        "year": 2020,
        "source": "https://www.mlit.go.jp/plateau/open-data/",
        "attribution": "© 札幌市｜国土交通省 Project PLATEAU を加工",
        "license": "CC BY 4.0",
        "buildings": buildings,
    }


def main():
    parser = argparse.ArgumentParser(description=__doc__)
    parser.add_argument("citygml", type=Path)
    parser.add_argument("--output", type=Path, default=OUTPUT)
    args = parser.parse_args()
    data = build(args.citygml)
    encoded = json.dumps(data, ensure_ascii=False, allow_nan=False, separators=(",", ":"))
    args.output.write_bytes((encoded + "\n").encode())
    print(f'{len(data["buildings"])} buildings, {args.output.stat().st_size} bytes')


if __name__ == "__main__":
    main()
