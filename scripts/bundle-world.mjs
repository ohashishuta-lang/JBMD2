// Build only: node scripts/bundle-world.mjs /path/to/ne_50m_land.geojson
// Natural Earth, 1:50m land, public domain (modified for display).
// https://www.naturalearthdata.com/about/terms-of-use/
// https://raw.githubusercontent.com/nvkelso/natural-earth-vector/v5.1.2/geojson/ne_50m_land.geojson
import assert from "node:assert/strict";
import { createHash } from "node:crypto";
import { readFileSync, writeFileSync } from "node:fs";

const source = readFileSync(process.argv[2]);
assert.equal(createHash("sha256").update(source).digest("hex"),
  "e874b27a51d146452be360cafb3cc50c86001074a67d534113e6534682f9826b",
  "Expected Natural Earth v5.1.2 ne_50m_land.geojson");

// Douglas–Peucker in plate carrée coordinates, matching the texture projection.
// Keep the polar boundary segmented even though it is a straight horizontal line.
function simplify(points, tolerance) {
  const keep = new Set([0, points.length - 1]);
  const stack = [[0, points.length - 1]];
  while (stack.length) {
    const [a, b] = stack.pop();
    if (b - a < 2) continue;
    const [x, y] = points[a];
    const dx = points[b][0] - x, dy = points[b][1] - y;
    const length2 = dx * dx + dy * dy;
    let split = Math.abs(dx) > 10 ? Math.floor((a + b) / 2) : -1;
    let limit = tolerance * tolerance;
    for (let j = a + 1; j < b; j++) {
      const u = points[j][0] - x, v = points[j][1] - y;
      const t = length2 ? Math.max(0, Math.min(1, (u * dx + v * dy) / length2)) : 0;
      const distance2 = (u - t * dx) ** 2 + (v - t * dy) ** 2;
      if (distance2 > limit) {
        split = j;
        limit = distance2;
      }
    }
    if (split > 0) {
      keep.add(split);
      stack.push([a, split], [split, b]);
    }
  }
  return points.filter((_, i) => keep.has(i));
}

function turn([x, y], [u, v], [a, b]) {
  return Math.sign((u - x) * (b - y) - (v - y) * (a - x));
}

// A shortcut across a narrow inlet can cross another part of its coastline.
function crosses(ring) {
  for (let i = 1; i < ring.length; i++) {
    const a = ring[i - 1], b = ring[i];
    for (let j = i + 2; j < ring.length; j++) {
      const c = ring[j - 1], d = ring[j];
      if (Math.max(a[0], b[0]) < Math.min(c[0], d[0]) ||
          Math.max(c[0], d[0]) < Math.min(a[0], b[0])) continue;
      if (turn(a, b, c) * turn(a, b, d) === -1 &&
          turn(c, d, a) * turn(c, d, b) === -1) return true;
    }
  }
  return false;
}

function outline([exterior]) {
  // Omit interior rings (e.g. inland water) in this coastline-only layer.
  const points = exterior.map(p => p.map(x => Math.round(x * 1000) / 1000));
  for (const tolerance of [.025, .015, .01, .002, 0]) {
    const ring = simplify(points, tolerance);
    if (ring.length < 4) continue;
    const sum = ring.slice(1).reduce((s, [x, y], i) => s + x * ring[i][1] - y * ring[i][0], 0);
    if (sum <= 0 || crosses(ring)) continue;
    assert.deepEqual(ring[0], ring.at(-1));
    for (const [i, [lon, lat]] of ring.entries()) {
      assert(Math.abs(lon) <= 180 && Math.abs(lat) <= 90);
      assert(!i || Math.abs(lon - ring[i - 1][0]) <= 10, "Unexpected longitude jump");
    }
    return ring;
  }
  throw Error("An island was lost during simplification");
}

const rings = JSON.parse(source).features.flatMap(({ geometry: g }) => {
  assert(["Polygon", "MultiPolygon"].includes(g.type));
  return g.type === "Polygon" ? [outline(g.coordinates)] : g.coordinates.map(outline);
});
assert.equal(rings.length, 1421);
const output = JSON.stringify(rings) + "\n";
writeFileSync(new URL("../jbmd/static/land.json", import.meta.url), output);
console.log(`${rings.length} rings, ${rings.flat().length} points, ${output.length} bytes`);
