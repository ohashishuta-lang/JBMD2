import assert from "node:assert/strict";
import test from "node:test";
import {
  defaults,
  simulate,
  transmit,
  presets,
  repeated,
} from "./experiment.ts";
import { channelCsv, compareChannel, pairedTrials } from "./channel.ts";

test("paired receivers get identical deliveries even when the active policy changes", () => {
  for (const [, config] of presets) {
    const strict = { ...config, policy: "strict" };
    const last = { ...config, policy: "last" };
    const a = simulate(strict),
      b = simulate(last);
    const schedule = (run) =>
      run.arrivals.map(({ at, sent, index, rev }) => [at, sent, index, rev]);
    assert.deepEqual(schedule(a), schedule(b));
    const r = compareChannel(strict, a, transmit);
    const s = compareChannel(last, b, transmit);
    assert.deepEqual(
      r.rows.map((x) => [x.strict, x.last, x.split]),
      s.rows.map((x) => [x.strict, x.last, x.split]),
    );
    assert.equal(r.rows.length, config.duration);
    for (const key of ["strict", "last"])
      assert.equal(r.gap[key], r.rows.filter((x) => x[key].length).length);
    assert.equal(r.gap.strict, a.metrics.gap);
    assert.equal(r.gap.last, b.metrics.gap);
  }
});

test("default scenario distinguishes source exposure from policy divergence", () => {
  const view = compareChannel(defaults, simulate(defaults), transmit);
  assert.deepEqual(view.gap, { strict: 32, last: 43 });
  assert.equal(view.split, 17);
  assert.deepEqual(view.starts, [3, 20, 40, 47]);
  const r = view.rows[3];
  assert.equal(view.ids[r.index], "A-01");
  assert.deepEqual([r.source.rev, r.a.rev, r.b.rev], [2, 2, 1]);
  assert.equal(view.rows[0].split.length, 0);
  assert.deepEqual(view.rows[0].strict, [0, 1]);
  assert.deepEqual(view.delay, { count: 95, p50: 1, p95: 1 });
});

test("a delayed but ordered channel links to source gaps, no delay gives an empty event list", () => {
  const delayed = presets[2][1],
    clean = presets[1][1];
  const r = compareChannel(delayed, simulate(delayed), transmit);
  assert.equal(r.split, 0);
  assert.equal(r.starts[0], 1);
  const ok = compareChannel(clean, simulate(clean), transmit);
  assert.deepEqual(ok.starts, []);
  assert.equal(ok.delay.p95, 0);
  assert.equal(ok.rows[0].index, undefined);
});

test("delay percentiles count each track revision once, including arrivals on the final tick", () => {
  const run = simulate(defaults);
  const first = [
    { index: 0, rev: 1, sent: 0, at: 1 },
    { index: 0, rev: 1, sent: 0, at: 2 },
    { index: 1, rev: 1, sent: 1, at: 3 },
    { index: 0, rev: 2, sent: 55, at: 60 },
  ];
  const delay = (arrivals) =>
    compareChannel(defaults, { ...run, arrivals }, transmit).delay;
  assert.deepEqual(delay(first), { count: 3, p50: 2, p95: 5 });
  assert.deepEqual(delay([]), { count: 0, p50: null, p95: null });
});

test("100 paired samples reproduce each policy's independently computed exposure", () => {
  const run = simulate(defaults);
  const before = structuredClone(run.reports);
  const trials = pairedTrials(defaults, run.reports, transmit);
  assert.deepEqual(trials, {
    count: 100,
    shorter: 65,
    equal: 35,
    longer: 0,
    mean: -7.58,
  });
  assert.deepEqual(run.reports, before);
  const a = repeated(defaults, 100),
    b = repeated({ ...defaults, policy: "last" }, 100);
  assert.ok(Math.abs(trials.mean - (a.mean - b.mean)) < 1e-8);
});

test("exported timeline contains all seconds and settings, with the diverging IDs", () => {
  const view = compareChannel(defaults, simulate(defaults), transmit);
  const [header, ...lines] = channelCsv(view).trimEnd().split("\r\n");
  const keys = header.split(",");
  assert.equal(lines.length, defaults.duration);
  const cells = lines[3].split(",");
  assert.equal(cells.length, keys.length);
  assert.equal(cells[keys.indexOf("different_receiver_ids")], "A-01");
  assert.equal(cells[keys.indexOf("seed")], String(defaults.seed));
  assert.equal(cells[keys.indexOf("policy")], defaults.policy);
  assert.equal(lines.at(-1).split(",")[0], "59");
});
