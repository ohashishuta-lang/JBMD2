import { test } from "node:test";
import assert from "node:assert/strict";
import {
  initial,
  example,
  evaluate,
  snapshot,
  record,
  restoreTeam,
} from "./team.ts";
import { seatHistory } from "./seatHistory.ts";

test("receive and review replay precisely the original evidence, even after scrubbing back", () => {
  for (const profile of ["standard", "slow", "clear"]) {
    const run = evaluate(example({ ...initial, profile }));
    for (const r of run.rounds) {
      const received = snapshot(run, r.i * 2, "receive").messages;
      const reviewed = snapshot(run, r.i * 2 + 1, "review").messages;
      const end = seatHistory(run, r.i * 20 + 19.99);
      assert.deepEqual(end.receive.messages, received);
      assert.deepEqual(end.review.messages, reviewed);
      assert.equal(end.control.reference, r.current.rev);
      const before = seatHistory(run, r.t - 0.01);
      assert.deepEqual(
        before.receive.messages,
        received.filter((m) => m.at < r.t),
      );
      assert.equal(before.receive.choice, null);
      assert.equal(before.control.reference, null);
      const handoff = seatHistory(run, r.t);
      assert.deepEqual(handoff.receive.messages, received);
      assert.equal(handoff.receive.choice, r.send);
      assert.equal(handoff.review.choice, null);
      assert.equal(handoff.review.valid, null);
      assert.deepEqual(handoff.review.messages, []);
      const check = seatHistory(run, r.t + 1);
      assert.deepEqual(check.review.messages, reviewed);
      assert.equal(check.review.choice, r.review);
      assert.equal(check.review.valid, r.valid);
      assert.deepEqual(check.control.b, []);
      assert.equal(check.control.hit, undefined);
      assert.equal(
        !!seatHistory(run, r.t + 2).control.b.length,
        r.review === "approve",
      );
    }
  }
});

test("only the controller sees late arrivals at the time they actually occur", () => {
  const s = {
    ...initial,
    profile: "clear",
    events: [
      { round: 0, kind: "delay", step: 0 },
      { round: 1, kind: "outage", step: 0 },
      { round: 2, kind: "blackout", step: 0 },
    ],
    actions: ["query", "hold", "query", "hold", "defer", "hold"],
  };
  const result = evaluate(s);
  const at = result.rounds[0].query.at;
  assert.ok(at > 7);
  assert.equal(seatHistory(result, 5.99).review.lookup, null);
  assert.equal(seatHistory(result, 6).review.lookup, null);
  assert.equal(seatHistory(result, 7).review.lookup, "missing");
  assert.equal(seatHistory(result, at - 0.01).control.late, null);
  const after = seatHistory(result, at);
  assert.deepEqual(after.review, seatHistory(result, 7).review);
  assert.deepEqual(after.control.late, { at, rev: 4 });
  assert.deepEqual(after.review.messages, []);
  assert.equal(after.review.valid, false);
  assert.equal(after.review.choice, "hold");
  assert.equal(seatHistory(result, 26.99).review.lookup, null);
  assert.equal(seatHistory(result, 27).review.lookup, "missing");
  assert.equal(seatHistory(result, 27).control.failed, true);
  const last = seatHistory(result, 46);
  assert.deepEqual(last.receive.messages, []);
  assert.equal(last.control.source.rev, 4);
  assert.deepEqual(
    after,
    seatHistory(evaluate(restoreTeam(JSON.stringify(record(s)))), at),
  );
});

test("round boundaries clear previous tracks and handoffs, time is clamped to 60", () => {
  const s = evaluate(example(initial));
  const hit = s.rounds[0].hit;
  assert.ok(hit > 0);
  assert.equal(seatHistory(s, hit - 0.01).control.hit, undefined);
  assert.equal(seatHistory(s, hit).control.hit.at, hit);
  assert.equal(seatHistory(s, -3).time, 0);
  for (const at of [0, 20, 40]) {
    const f = seatHistory(s, at);
    assert.equal(f.round, at / 20);
    assert.equal(f.control.source.rev, 1);
    assert.equal(f.control.hit, undefined);
    assert.equal(f.review.choice, null);
    assert.deepEqual(f.review.messages, []);
    assert.equal(f.control.a.length, 1);
    assert.deepEqual(f.control.b, []);
  }
  assert.equal(seatHistory(s, 60).round, 2);
  assert.deepEqual(seatHistory(s, 64), seatHistory(s, 60));
});

test("query responses including legacy records are only visible to review at its checkpoint", () => {
  for (const legacy of [true, false]) {
    const s = evaluate({
      ...initial,
      legacy,
      profile: "clear",
      actions: ["query", "approve", "defer", "hold", "defer", "hold"],
    });
    const before = seatHistory(s, 6.99);
    assert.equal(before.review.lookup, null);
    assert.deepEqual(before.review.messages, []);
    const after = seatHistory(s, 7);
    assert.equal(after.review.lookup, legacy ? "legacy" : "arrived");
    assert.equal(after.review.messages[0].rev, 4);
    assert.deepEqual(after.review.messages, snapshot(s, 1, "review").messages);
    assert.deepEqual(after.review, seatHistory(s, 18).review);
    const hit = s.rounds[0].hit;
    for (const actor of ["a", "b"]) {
      const prev = seatHistory(s, hit - 1e-7).control[actor].at(-1);
      const stop = seatHistory(s, hit).control[actor].at(-1);
      assert.ok(Math.hypot(...stop.map((v, k) => v - prev[k])) < 1e-5);
    }
  }
});
