import assert from "node:assert/strict";
import { test } from "node:test";
import { encounter, closest, driftStep } from "./encounter.ts";
import { hz, position } from "./experiment.ts";

const all = ["confirm", "confirm", "confirm"];
const gap = (a, b, t) => {
  const x = position(a, t),
    y = position(b, t);
  return Math.hypot(...x.map((v, i) => v - y[i]));
};

function offsets(phase, subdivisions) {
  const rate = hz * subdivisions;
  let z = 0,
    v = 0;
  const history = [];
  for (let k = 0; k < 17 * rate; k++) {
    [z, v] = driftStep(z, v, k / rate, phase, 1 / rate);
    assert.ok(Math.abs(z) < 0.08 && Math.abs(v) < 0.12);
    if ((k + 1) % subdivisions === 0) history.push(z);
  }
  return history;
}

test("cross drift stays bounded over the longest arc and affects both actors", () => {
  for (let i = 0; i < 100; i++) {
    const series = offsets(i / 100, 1);
    assert.ok(Math.max(...series) > 0.04 && Math.min(...series) < -0.04);
  }
  // A cubic alone has a zero fourth finite difference along each axis.
  for (const { points } of encounter(247, all).tracks) {
    const difference = (axis) =>
      points[0][axis] -
      4 * points[hz][axis] +
      6 * points[2 * hz][axis] -
      4 * points[3 * hz][axis] +
      points[4 * hz][axis];
    assert.ok(Math.abs(difference(0)) < 1e-10);
    assert.ok(Math.abs(difference(2)) > 1e-5);
  }
});

test("midpoint cross drift converges at second order under time-step refinement", () => {
  for (const phase of [0, 0.138, 0.25, 0.51, 0.7, 0.998]) {
    const ref = offsets(phase, 16);
    const error = (n) =>
      Math.max(...offsets(phase, n).map((v, k) => Math.abs(v - ref[k])));
    const coarse = error(1),
      medium = error(2),
      fine = error(4);
    assert.ok(coarse > 0 && coarse < 0.0002);
    for (const ratio of [coarse / medium, medium / fine])
      assert.ok(ratio > 3.5 && ratio < 4.5);
  }
});

test("all 27 choice combinations preserve the three independent scripted outcomes", () => {
  const choices = ["confirm", "hold", "skip"];
  for (const one of choices)
    for (const two of choices)
      for (const three of choices) {
        const order = [one, two, three];
        const m = encounter(247, order);
        assert.deepEqual(
          m.contacts.map((c) => c.pair),
          [0, 2].filter((i) => order[i] === "confirm"),
        );
        for (let i = 0; i < 3; i++)
          assert.equal(!!closest(m, i), order[i] === "confirm");
      }
});

test("each round has an independent, repeatable arc with changing acceleration", () => {
  const full = encounter(247, all);
  assert.deepEqual(full, encounter(247, all));
  assert.notDeepEqual(
    full.tracks[0].points,
    encounter(248, all).tracks[0].points,
  );
  assert.deepEqual(
    full.tracks.map((t) => t.id),
    ["A-01", "B-01", "A-02", "B-02", "A-03", "B-03"],
  );
  for (const t of full.tracks) {
    assert.equal(t.start, t.pair * 20 + t.side * 8);
    assert.ok(t.end < t.pair * 20 + 20);
    assert.equal(position(t, t.start - 0.001), null);
    assert.deepEqual(position(t, t.start), t.points[0]);
    assert.equal(position(t, t.end), null);
    assert.equal(t.points.length, Math.ceil((t.end - t.start) * hz) + 1);
    const p = t.points,
      a = (i) => p[i][1] - 2 * p[i + 1][1] + p[i + 2][1];
    assert.ok(Math.abs(a(0) - a(p.length - 3)) > 1e-6);
  }
});

test("only confirmed rounds display B, without changing other rounds", () => {
  const full = encounter(247, all);
  const empty = encounter(247, []);
  assert.deepEqual(empty, encounter(247, ["hold", "skip", "hold"]));
  assert.deepEqual(empty.contacts, []);
  assert.equal(closest(full, -1), null);
  assert.equal(closest(full, 3), null);
  for (let pair = 0; pair < 3; pair++) {
    const i = pair * 2;
    const choice = all.map((v, k) => (k === pair ? v : "skip"));
    const m = encounter(247, choice);
    assert.deepEqual(
      m.contacts,
      full.contacts.filter((c) => c.pair === pair),
    );
    assert.deepEqual(
      m.tracks,
      empty.tracks.map((t, j) => (t.pair === pair ? full.tracks[j] : t)),
    );
    const a = empty.tracks[i],
      b = empty.tracks[i + 1];
    assert.equal(a.end, a.start + 17);
    assert.equal(b.end, b.start);
    assert.equal(b.points.length, 1);
    assert.equal(position(b, b.start), null);
    assert.equal(closest(empty, pair), null);
    assert.deepEqual(
      position(a, a.start + 8),
      position(full.tracks[i], a.start + 8),
    );
  }
});

test("first entry and closest pass are found between samples, including seed boundaries", () => {
  for (const seed of [
    1,
    247,
    999999,
    ...Array.from({ length: 100 }, (_, i) => 1 + 9999 * i),
  ]) {
    const m = encounter(seed, all);
    assert.deepEqual(
      m.contacts.map((c) => c.pair),
      [0, 2],
    );
    for (const c of m.contacts) {
      const a = m.tracks[c.pair * 2],
        b = m.tracks[c.pair * 2 + 1];
      assert.ok(c.at > a.start + 12 && c.at < a.start + 14);
      assert.ok(a.contact && b.contact);
      assert.equal(c.at, a.end);
      assert.equal(c.at, b.end);
      const min = closest(m, c.pair);
      assert.ok(Math.abs(min.distance - 1) < 1e-10);
      assert.ok(Math.abs(min.at - c.at) < 1e-10);
      // Independent check against the actual rendering interpolator.
      const t = c.at - 1e-8;
      const d = gap(a, b, t);
      assert.ok(d > 1 && d < 1.000001);
      const x = position(a, t),
        y = position(b, t);
      c.point.forEach((v, i) =>
        assert.ok(Math.abs(v - (x[i] + y[i]) / 2) < 1e-6),
      );
    }
    const [a, b] = m.tracks.slice(2, 4);
    const min = closest(m, 1);
    assert.ok(!a.contact && !b.contact);
    assert.ok(min.distance > 1 && min.distance < 2.2);
    assert.ok(Math.abs(gap(a, b, min.at) - min.distance) < 1e-10);
    if (seed === 247) {
      for (const k of [Math.floor(min.at * hz), Math.ceil(min.at * hz)])
        assert.ok(gap(a, b, k / hz) > min.distance);
      for (const c of m.contacts) assert.ok(!Number.isInteger(c.at * hz));
    }
  }
});

test("closest handles constant separation, interior minima and truncated final segments", () => {
  const demo = (x, end) => ({
    tracks: [
      {
        pair: 0,
        start: 0,
        end,
        points: [
          [0, 0, 0],
          [0, 0, 0],
        ],
      },
      {
        pair: 0,
        start: 0,
        end,
        points: [
          [2, 1, 0],
          [x, 1, 0],
        ],
      },
    ],
    contacts: [],
  });
  assert.deepEqual(closest(demo(2, 0.05), 0), {
    at: 0,
    distance: Math.sqrt(5),
  });
  assert.deepEqual(closest(demo(-2, 0.05), 0), { at: 0.025, distance: 1 });
  assert.deepEqual(closest(demo(-2, 0.0125), 0), {
    at: 0.0125,
    distance: Math.sqrt(2),
  });
});
