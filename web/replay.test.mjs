// node --experimental-strip-types --test web/replay.test.mjs
import assert from "node:assert/strict";
import { execFileSync } from "node:child_process";
import { existsSync } from "node:fs";
import { test } from "node:test";
import { fileURLToPath } from "node:url";
import { anchor, inconsistentIds, snapshot } from "./replay.ts";

// Use the same memory path as the console preview. No saved runs or device
// processes, and no mock of the delivery order or the actual receiver.
const root = fileURLToPath(new URL("../", import.meta.url));
const local = fileURLToPath(new URL("../.venv/bin/python", import.meta.url));
const python = process.env.PYTHON || (existsSync(local) ? local : "python3.11");
const cases = JSON.parse(
  execFileSync(
    python,
    [
      "-B",
      "-c",
      `
import json
from jbmd.cases import CASE_IDS
from jbmd.devices import Devices
from jbmd.engine import frames, metadata

def preview(case, receiver):
    meta = metadata(case, "memory", receiver)
    with Devices(meta["run"], "memory", receiver) as devices:
        return list(frames(meta, devices))

print(json.dumps({case: {r: preview(case, r) for r in ("strict", "last")}
                  for case in CASE_IDS}))
`,
    ],
    { cwd: root, encoding: "utf8", maxBuffer: 4 * 1024 * 1024 },
  ),
);

function track(frames, t, layer = "receiver", id = "T-07") {
  return snapshot(frames, t, layer).find((p) => p.id === id);
}

const point = (p) => [p.lon, p.lat, p.height];
const label = (p) => p && [p.zone, p.rev, p.reportedAt];

test("the source and receiver show only the committed prefix at fractional times", () => {
  for (const [name, runs] of Object.entries(cases)) {
    for (const [receiver, frames] of Object.entries(runs)) {
      for (const [layer, field] of [
        ["source", "source"],
        ["receiver", "state"],
      ]) {
        for (const { tick, [field]: state } of frames) {
          const prefix = frames.slice(0, tick + 1);
          const poses = snapshot(prefix, tick, layer);
          const expected = Object.entries(state).filter(
            ([, v]) => v.zone !== null,
          );
          const where = [name, receiver, layer, tick].join("/");
          assert.deepEqual(
            poses.map((p) => p.id).sort(),
            expected.map(([id]) => id).sort(),
            where,
          );
          for (const [id, value] of expected) {
            const msg = prefix
              .flatMap((f) => f.emitted)
              .find((m) => m.id === id && m.rev === value.rev);
            assert.deepEqual(
              label(poses.find((p) => p.id === id)),
              [value.zone, value.rev, msg.sent],
              where,
            );
          }
          for (const offset of tick === 20 ? [0] : [0, 0.25, 0.9999]) {
            assert.deepEqual(
              snapshot(frames, tick + offset, layer),
              poses,
              where,
            );
          }
        }
      }
    }
  }
});

test("S01 distinguishes a delayed report from the resurrection of a retired track", () => {
  const { strict, last } = cases.S01;
  assert.equal(track(strict, 10.999), undefined);
  assert.deepEqual(label(track(strict, 13.5, "source")), ["B", 2, 12]);
  assert.deepEqual(label(track(strict, 13.5)), ["A", 1, 10]);
  assert.equal(track(strict, 14, "source"), undefined);
  assert.deepEqual(label(track(strict, 14.999)), ["A", 1, 10]);
  for (const t of [15, 17.999, 18, 19.5, 20]) {
    assert.equal(track(strict, t), undefined);
    assert.deepEqual(label(track(last, t)), t < 18 ? undefined : ["B", 2, 12]);
  }
});

test("S06 shows only accepted revisions, including the one-second regression", () => {
  const { strict, last } = cases.S06;
  assert.equal(track(strict, 12.999), undefined);
  const b = track(strict, 13);
  assert.deepEqual(label(b), ["B", 2, 12]);
  assert.deepEqual(track(strict, 14.999), b);
  assert.deepEqual(track(last, 13.999), b);
  const a = track(last, 14);
  assert.deepEqual(label(a), ["A", 1, 10]);
  assert.deepEqual(track(last, 14.999), a);
  assert.notDeepEqual(point(a), point(b));
  // A was sent first, but only the incorrect receiver adopts it, and only
  // after B. The strict trail must never contain A, even after its arrival.
  for (const p of b.trail) assert.deepEqual(p, point(b));
  assert.ok(a.trail.some((p) => p[0] === b.lon && p[1] === b.lat));
  assert.equal(track(strict, 15), undefined);
  assert.equal(track(last, 15), undefined);
});

test("duplicates, loss and same-tick batches do not create extra positions", () => {
  const duplicate = cases.S02.strict;
  assert.deepEqual(track(duplicate, 14), track(duplicate, 13));
  const missing = cases.S03.strict;
  assert.deepEqual(track(missing, 14.99), track(missing, 11));
  assert.equal(track(missing, 15), undefined);
  for (const t of [15.999, 16, 16.25, 16.999, 17]) {
    assert.equal(track(cases.S04.strict, t), undefined);
  }
  assert.deepEqual(label(track(cases.S05.strict, 14.999)), ["A", 1, 10]);
  assert.equal(track(cases.S05.strict, 15), undefined);
});

test("control animation moves within a tick without moving either reported layer", () => {
  const { strict } = cases.S00;
  let moving = false;
  for (let tick = 0; tick < 20; tick++) {
    const start = snapshot(strict, tick, "control");
    const middle = snapshot(strict, tick + 0.5, "control");
    for (const p of start) {
      const q = middle.find((other) => other.id === p.id);
      if (q && (q.lon !== p.lon || q.lat !== p.lat)) moving = true;
    }
    // All seven cases share the source timeline, even when B mishandles it.
    assert.deepEqual(snapshot(cases.S06.last, tick + 0.5, "control"), middle);
  }
  assert.ok(moving, "control should animate between ticks");
  assert.equal(track(strict, 9.999, "control"), undefined);
  assert.equal(track(strict, 14, "control"), undefined);
});

test("repeated and reverse seeks yield finite trails without mutating frames", () => {
  for (const runs of Object.values(cases)) {
    for (const frames of Object.values(runs)) {
      const untouched = structuredClone(frames);
      for (const layer of ["control", "source", "receiver"]) {
        const times = [0, 0.5, 5, 9.99, 10, 12.25, 13, 14.9, 15, 17.99, 18, 20];
        const forward = times.map((t) =>
          structuredClone(snapshot(frames, t, layer)),
        );
        for (let i = times.length - 1; i >= 0; i--) {
          const poses = snapshot(frames, times[i], layer);
          assert.deepEqual(poses, forward[i]);
          assert.deepEqual(snapshot(frames, times[i], layer), poses);
          for (const p of poses) {
            assert.ok(Array.isArray(p.trail));
            assert.ok(
              Number.isInteger(p.reportedAt) && p.reportedAt <= times[i],
            );
            for (const xyz of [point(p), ...p.trail]) {
              assert.equal(xyz.length, 3);
              assert.ok(xyz.every(Number.isFinite));
            }
          }
        }
      }
      assert.deepEqual(frames, untouched);
    }
  }
});

test("contradictory receiver state stays visible and is flagged, without an invented timestamp", () => {
  const frames = structuredClone(cases.S01.strict);
  assert.deepEqual(frames[18].decisions, ["stale"]);
  frames[18].state["T-07"] = { rev: 2, zone: "B" };
  const p = track(frames, 18);
  assert.deepEqual(label(p), ["B", 2, null]);
  assert.deepEqual(point(p), [150.3, 40.5, 0.108]);
  assert.deepEqual(p.trail, [point(p)]);
  assert.equal(p.inconsistent, true);
  assert.deepEqual(inconsistentIds(frames, 18), ["T-07"]);
  assert.deepEqual(inconsistentIds(frames, 17), []);
  delete frames[13].state["T-07"];
  assert.deepEqual(inconsistentIds(frames, 13), ["T-07"]);
  for (const runs of Object.values(cases))
    for (const run of Object.values(runs))
      for (const { tick } of run)
        assert.deepEqual(inconsistentIds(run, tick), []);
});

test("report trails follow adoption order and restart after retirement", () => {
  const A = anchor("T-07", "A"),
    B = anchor("T-07", "B");
  assert.deepEqual(A, [130.8, 40.9, 0.108]);
  assert.deepEqual(track(cases.S00.strict, 13).trail, [A, B]);
  assert.deepEqual(track(cases.S01.last, 18).trail, [B]);
  assert.deepEqual(track(cases.S06.last, 14).trail, [B, A]);
  assert.deepEqual(track(cases.S06.strict, 14).trail, [B]);
});

test("same-tick adoptions leave an ordered trail when the track remains active", () => {
  const frames = structuredClone(cases.S00.strict);
  const a = frames[11].delivered.find((m) => m.id === "T-07");
  frames[11].delivered = [];
  frames[11].decisions = [];
  delete frames[11].state["T-07"];
  delete frames[12].state["T-07"];
  frames[13].delivered.unshift({ ...a, at: 13 });
  frames[13].decisions.unshift("apply");
  assert.equal(track(frames, 12.999), undefined);
  assert.deepEqual(track(frames, 13).trail, [
    anchor("T-07", "A"),
    anchor("T-07", "B"),
  ]);
  assert.deepEqual(inconsistentIds(frames, 13), []);
});

test("a stopped record freezes at its last committed tick", () => {
  const frames = cases.S01.strict.slice(0, 14);
  for (const layer of ["control", "receiver", "source"])
    assert.deepEqual(
      snapshot(frames, 19.9, layer),
      snapshot(frames, 13, layer),
    );
});

test("live drawing can animate inside one tick but never advance either observer", () => {
  const partial = cases.S01.strict.slice(0, 14);
  for (const layer of ["source", "receiver"]) {
    assert.deepEqual(
      snapshot(partial, 13, layer, 0.9),
      snapshot(partial, 13, layer),
    );
  }
  assert.deepEqual(
    snapshot(partial, 13, "control", 0.5),
    snapshot(cases.S01.strict, 13.5, "control"),
  );
  assert.ok(snapshot(partial, 13, "control", 2).some((p) => p.id === "T-07"));
});
