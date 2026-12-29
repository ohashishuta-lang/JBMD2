// node --experimental-strip-types --test web/experiment.test.mjs
import assert from "node:assert/strict";
import { test } from "node:test";
import {
  defaults,
  emit,
  hz,
  motion,
  position,
  presets,
  repeated,
  restoreRecord,
  saveRun,
  scenario,
  simulate,
  transmit,
  validate,
} from "./experiment.ts";

const clean = Object.freeze({
  ...defaults,
  pattern: "cross",
  duration: 30,
  interval: 1,
  delay: 0,
  jitter: 0,
  loss: 0,
  duplicate: 0,
  policy: "strict",
});
const mixed = Object.freeze({
  ...clean,
  pattern: "swarm",
  duration: 60,
  seed: 247,
  delay: 1,
  jitter: 6,
  duplicate: 50,
});
const zero = { gap: 0, stale: 0, dropped: 0, overwrites: 0, late: 0 };
const record = { name: "試験 01", config: mixed };

test("editor accepts presets and endpoints and rejects out-of-range or untyped options", () => {
  for (const [name, config] of presets)
    assert.deepEqual(scenario({ name: " " + name + " ", config }), {
      name,
      config,
    });
  const bounds = [
    { seed: 1, duration: 30, interval: 1, gravity: 80 },
    {
      seed: 999999,
      duration: 300,
      interval: 4,
      gravity: 120,
      loss: 80,
      delay: 8,
      jitter: 6,
      duplicate: 50,
    },
  ];
  for (const options of bounds) {
    const c = { ...clean, ...options };
    assert.deepEqual(validate(c), c);
    assert.notEqual(validate(c), c);
  }
  for (const [key, invalid] of Object.entries({
    seed: [0, 1000000, "7", NaN],
    duration: [0, 31, 301],
    gravity: [79, 99, 121],
    interval: [0, 3, 5],
    loss: [-1, 81, true],
    delay: [-1, 9, 0.1, Infinity],
    jitter: [-1, 7, null],
    duplicate: [-1, 51],
    policy: ["always", 0],
    pattern: ["", false],
  })) {
    for (const value of invalid)
      assert.throws(() => validate({ ...clean, [key]: value }), Error, key);
    const missing = { ...clean };
    delete missing[key];
    assert.throws(() => validate(missing));
  }
  for (const v of [null, false, [], { ...clean, extension: 1 }])
    assert.throws(() => validate(v));
  for (const name of ["", "   ", "a\nb", "a\x7f", "x".repeat(41), 1])
    assert.throws(() => scenario({ ...record, name }));
  assert.equal(scenario({ ...record, name: "x".repeat(40) }).name.length, 40);
});

test("constant downwards acceleration changes only the vertical coordinate before contact", () => {
  const [low, mid, high] = [80, 100, 120].map(
    (gravity) => motion({ ...clean, gravity }).tracks[0],
  );
  const at = (t) =>
    [low, mid, high].map((track) => position(track, track.start + t));
  for (const [x, y, z] of at(0)) assert.deepEqual([x, y, z], low.points[0]);
  const [a, b, c] = at(2);
  assert.ok(a[1] > b[1] && b[1] > c[1]);
  for (const p of [a, c]) assert.deepEqual([p[0], p[2]], [b[0], b[2]]);
  assert.ok(Math.abs((a[1] + c[1]) / 2 - b[1]) < 1e-9);
  const delta = (t) => at(t)[0][1] - at(t)[2][1];
  assert.ok(Math.abs(delta(2) - 4 * delta(1)) < 1e-9);
});

test("crossing and offset pairs have distinct outcomes and half-open visible intervals", () => {
  const { tracks, contacts } = motion(clean);
  assert.equal(contacts.length, 1);
  const [event] = contacts;
  assert.deepEqual(
    event.ids,
    tracks.map((t) => t.id),
  );
  assert.deepEqual(
    event.point,
    tracks[0].points.at(-1).map((v, j) => (v + tracks[1].points.at(-1)[j]) / 2),
  );
  for (const t of tracks) {
    assert.ok(t.contact);
    assert.equal(t.end, event.at);
    assert.equal(position(t, t.start - 1e-6), null);
    assert.deepEqual(position(t, t.start), t.points[0]);
    assert.ok(position(t, t.end - 1e-6).every(Number.isFinite));
    assert.equal(position(t, t.end), null);
    const halfway = position(t, t.start + 0.5 / hz);
    halfway.forEach((v, i) =>
      assert.ok(Math.abs(v - (t.points[0][i] + t.points[1][i]) / 2) < 1e-9),
    );
  }
  const offset = motion({ ...clean, pattern: "offset" });
  assert.deepEqual(offset.contacts, []);
  for (const t of offset.tracks) {
    assert.equal(t.contact, false);
    assert.ok(t.points.every((p) => p[1] >= 0 && p.every(Number.isFinite)));
    const highest = Math.max(...t.points.map((p) => p[1]));
    assert.ok(highest > t.points[0][1] && highest > t.points.at(-1)[1]);
  }
});

test("full five-minute exercise emits one ordered retirement per object and keeps the last frame", () => {
  const run = simulate({ ...mixed, duration: 300, interval: 4 });
  assert.equal(run.frames.length, 301);
  assert.equal(run.tracks.length, 60);
  assert.ok(run.contacts.some((e) => e.at > 270));
  assert.ok(run.contacts.every((e, i) => !i || run.contacts[i - 1].at <= e.at));
  run.tracks.forEach((track, index) => {
    const reports = run.reports.filter((p) => p.index === index);
    assert.equal(reports[0].sent, track.start);
    assert.equal(reports.at(-1).sent, Math.ceil(track.end));
    assert.equal(reports.at(-1).point, null);
    assert.ok(reports.at(-1).sent <= 300);
    reports.forEach((p, i) => {
      assert.equal(p.rev, i + 1);
      if (i === reports.length - 1) return;
      assert.equal(p.sent, track.start + i * 4);
      assert.deepEqual(p.point, position(track, p.sent));
    });
    assert.deepEqual(run.frames[300].source[index], reports.at(-1));
  });
});

test("delivery changes neither movement nor issuance; same seed and iteration reproduce exactly", () => {
  const quiet = { ...mixed, delay: 0, jitter: 0, duplicate: 0 };
  const a = simulate(quiet);
  const b = simulate({ ...mixed, loss: 25 });
  assert.deepEqual(a.metrics, zero);
  assert.deepEqual(a.tracks, b.tracks);
  assert.deepEqual(a.contacts, b.contacts);
  assert.deepEqual(a.reports, b.reports);
  assert.deepEqual(
    a.frames.map((f) => f.source),
    b.frames.map((f) => f.source),
  );
  assert.notDeepEqual(a.arrivals, b.arrivals);
  assert.deepEqual(simulate({ ...mixed, loss: 25 }), b);
  assert.notDeepEqual(
    motion({ ...mixed, seed: mixed.seed + 1 }).tracks,
    b.tracks,
  );
  const reports = structuredClone(a.reports);
  const one = transmit(reports, mixed, 1);
  assert.deepEqual(one, transmit(reports, mixed, 1));
  assert.notDeepEqual(one.arrivals, transmit(reports, mixed, 2).arrivals);
  assert.deepEqual(reports, a.reports);
});

test("arrival exactly on the last tick is processed but later packets are not counted as drops", () => {
  const reports = [
    { index: 0, rev: 1, sent: 27, point: [1, 0, 0] },
    { index: 0, rev: 2, sent: 28, point: [2, 0, 0] },
    { index: 0, rev: 3, sent: 29, point: null },
  ];
  const { frames, metrics, arrivals } = transmit(reports, {
    ...clean,
    delay: 2,
  });
  assert.deepEqual(
    arrivals.map((p) => p.at),
    [29, 30],
  );
  assert.equal(frames[26].source[0], undefined);
  assert.equal(frames[28].receiver[0], undefined);
  assert.equal(frames[29].source[0].point, null);
  assert.equal(frames[29].receiver[0].rev, 1);
  assert.equal(frames[30].receiver[0].rev, 2);
  // The elapsed time of disagreement is [27,30), not four sampled endpoints.
  assert.deepEqual(metrics, { ...zero, gap: 3, late: 1 });
});

test("dropped reports disappear from transmission without moving other delivery timestamps", () => {
  const reports = emit(motion(mixed), mixed.interval);
  const a = transmit(reports, mixed);
  const b = transmit(reports, { ...mixed, loss: 50 });
  const key = (p) => [p.index, p.rev].join("/");
  const received = new Set(b.arrivals.map(key));
  assert.ok(b.metrics.dropped > 0 && b.metrics.dropped < reports.length);
  assert.equal(b.metrics.late, 0);
  assert.equal(b.metrics.dropped, reports.length - received.size);
  const timing = (p) => [key(p), p.sent, p.at];
  assert.deepEqual(
    b.arrivals.map(timing),
    a.arrivals.filter((p) => received.has(key(p))).map(timing),
  );
});

test("strict and last-arrival policies diverge only on adoption, with duplicates and late old revisions", () => {
  const strict = simulate(mixed);
  const last = simulate({ ...mixed, policy: "last" });
  const timing = ({ index, rev, at }) => [index, rev, at];
  assert.deepEqual(strict.arrivals.map(timing), last.arrivals.map(timing));
  assert.ok(strict.arrivals.some((a) => a.decision === "duplicate"));
  assert.ok(strict.metrics.stale > 0 && last.metrics.overwrites > 0);
  assert.equal(strict.metrics.overwrites, 0);
  assert.equal(last.metrics.stale, 0);
  assert.equal(
    strict.metrics.stale,
    strict.arrivals.filter((a) => a.decision === "stale").length,
  );
  assert.equal(
    last.metrics.overwrites,
    last.arrivals.filter((a) => a.older && a.decision === "apply").length,
  );
  let changed = false;
  for (let tick = 0; tick <= mixed.duration; tick++) {
    for (let i = 0; i < strict.tracks.length; i++) {
      const delivered = strict.arrivals.filter(
        (a) => a.index === i && a.at <= tick,
      );
      if (!delivered.length) {
        assert.equal(strict.frames[tick].receiver[i], undefined);
        assert.equal(last.frames[tick].receiver[i], undefined);
        continue;
      }
      const newest = Math.max(...delivered.map((a) => a.rev));
      const recent = delivered.at(-1).rev;
      assert.equal(strict.frames[tick].receiver[i].rev, newest);
      assert.equal(last.frames[tick].receiver[i].rev, recent);
      changed ||= newest !== recent;
    }
  }
  assert.ok(changed);
});

test("100 paired runs preserve the reference, vary delivery, and summarize actual results", () => {
  const c = { ...mixed, interval: 4, delay: 0, jitter: 2, loss: 10 };
  const summary = repeated(c, 100);
  assert.deepEqual(summary, repeated(c, 100));
  assert.equal(summary.n, 100);
  assert.equal(summary.results.length, 100);
  assert.equal(summary.excluded, 0);
  assert.deepEqual(summary.reference, zero);
  assert.equal(summary.contacts, motion(c).contacts.length);
  assert.deepEqual(summary.results[0], simulate(c).metrics);
  assert.deepEqual(summary.results.slice(0, 10), repeated(c, 10).results);
  assert.deepEqual(summary.results.slice(0, 50), repeated(c, 50).results);
  const gaps = summary.results.map((r) => r.gap).sort((a, b) => a - b);
  assert.ok(gaps[0] < gaps[99]);
  assert.equal(summary.min, gaps[0]);
  assert.equal(summary.max, gaps[99]);
  assert.equal(summary.p95, gaps[94]);
  assert.equal(summary.mean, gaps.reduce((sum, gap) => sum + gap, 0) / 100);
  for (const n of [0, 1, 99, 101, Infinity, "10"])
    assert.throws(() => repeated(c, n));
});

test("scenario and replay JSON round-trip and independently reject changes to recorded evidence", () => {
  const decoded = restoreRecord(
    JSON.stringify({ schema: "jbmd-lab-scenario/1", ...record }),
  );
  assert.deepEqual(decoded, { ...record, time: 0 });
  const saved = saveRun(record, 13.25);
  assert.deepEqual(restoreRecord(JSON.stringify(saved)), {
    ...record,
    time: 13.25,
  });
  assert.equal(saveRun(record, -1).time, 0);
  assert.equal(saveRun(record, 9999).time, mixed.duration);
  for (const alter of [
    (r) => (r.contacts[0].at += 1),
    (r) => (r.arrivals[0].at += 1),
    (r) => (r.reports[0].point[0] += 1),
    (r) => (r.metrics.dropped += 1),
    (r) => (r.config.seed += 1),
    (r) => (r.time = -1),
    (r) => (r.time = mixed.duration + 1),
    (r) => (r.time = "0"),
    (r) => (r.schema = "jbmd-lab-replay/2"),
    (r) => (r.extra = true),
    (r) => delete r.reports,
  ]) {
    const copy = structuredClone(saved);
    alter(copy);
    assert.throws(
      () => restoreRecord(JSON.stringify(copy)),
      Error,
      String(alter),
    );
  }
});

test("malformed, oversized or mislabelled JSON is rejected before use", () => {
  const valid = { schema: "jbmd-lab-scenario/1", ...record };
  const raw = JSON.stringify(valid);
  for (const text of [
    "",
    "{",
    raw + "\n}",
    "null",
    "[]",
    "{}",
    "false",
    raw + " ".repeat(2_000_001),
    JSON.stringify({ ...valid, config: null }),
    JSON.stringify({ ...valid, config: { ...clean, seed: false } }),
    JSON.stringify({ ...valid, name: " " }),
    JSON.stringify({ ...valid, unknown: 1 }),
    JSON.stringify({ ...valid, schema: "jbmd-lab-comparison/1" }),
  ]) {
    assert.throws(() => restoreRecord(text));
  }
});

test("all 144 pattern, gravity, length, seed and spacing boundary cases have finite state and finish", () => {
  let count = 0;
  for (const pattern of ["swarm", "cross", "offset"])
    for (const gravity of [80, 100, 120])
      for (const duration of [30, 60, 120, 300])
        for (const seed of [1, 999999])
          for (const interval of [1, 4]) {
            const config = {
              ...mixed,
              pattern,
              gravity,
              duration,
              seed,
              interval,
              delay: 8,
            };
            const run = simulate(config);
            assert.equal(run.frames.length, duration + 1);
            assert.ok(
              run.reports.every((p) => p.sent >= 0 && p.sent <= duration),
            );
            assert.ok(
              run.arrivals.every((p) => p.at >= p.sent && p.at <= duration),
            );
            run.tracks.forEach((t, index) => {
              assert.ok(
                t.points.every((point) => point.every(Number.isFinite)),
              );
              assert.equal(run.frames[duration].source[index].point, null);
            });
            count++;
          }
  assert.equal(count, 144);
});

test("same-tick delivery is stable and an old update cannot revive a retired object in strict mode", () => {
  const strict = simulate(mixed);
  const last = simulate({ ...mixed, policy: "last" });
  const keys = strict.arrivals.map(({ at, sent, index }) => [at, sent, index]);
  assert.deepEqual(
    keys,
    keys.slice().sort((a, b) => a[0] - b[0] || a[1] - b[1] || a[2] - b[2]),
  );
  assert.ok(
    keys.some(
      ([at, sent, index], i) =>
        i > 0 &&
        at === keys[i - 1][0] &&
        sent !== keys[i - 1][1] &&
        index === keys[i - 1][2],
    ),
  );
  const revives = (run) =>
    run.frames.some(
      (frame, t) =>
        t > 0 &&
        frame.receiver.some(
          (p, i) => p?.point && run.frames[t - 1].receiver[i]?.point === null,
        ),
    );
  assert.equal(revives(strict), false);
  assert.equal(revives(last), true);
});

test("replay verification accepts reordered object members but keeps array ordering strict", () => {
  const saved = saveRun(record, 13.25);
  const reversed = JSON.stringify(saved, (_, value) =>
    value !== null && typeof value === "object" && !Array.isArray(value)
      ? Object.fromEntries(Object.entries(value).reverse())
      : value,
  );
  assert.notEqual(reversed, JSON.stringify(saved));
  assert.deepEqual(restoreRecord(reversed), { ...record, time: 13.25 });
  const changed = JSON.parse(reversed);
  changed.arrivals.reverse();
  assert.throws(() => restoreRecord(JSON.stringify(changed)));
});

test("replay writer rejects non-numeric or non-finite times before serialization", () => {
  for (const value of [NaN, Infinity, -Infinity, null, "3", false, undefined]) {
    assert.throws(() => saveRun(record, value));
  }
});
