import assert from "node:assert/strict";
import { test } from "node:test";
import { getRound } from "./demoModel.ts";

test("both demo scenarios reproduce the four handoffs in examples/compare.mjs", () => {
  const rows = [0, 1].flatMap((scenario) =>
    ["query", "relay"].map((choice) => {
      const r = getRound(scenario, choice);
      assert.equal(r.end, r.receivedAt + 3);
      return [
        r.id,
        choice,
        r.receivedAt,
        r.received,
        r.deadline,
        r.replyAt,
        r.submitted,
        r.current,
        r.proceed,
      ];
    }),
  );
  assert.deepEqual(rows, [
    ["A-02", "query", 26, 4, 27, 29, null, 4, false],
    ["A-02", "relay", 26, 4, 27, null, 4, 4, true],
    ["A-03", "query", 46, 3, 47, 47, 4, 4, true],
    ["A-03", "relay", 46, 3, 47, null, 3, 4, false],
  ]);
});

test("no choice leaks into the maps before the decision, even on rewind", () => {
  for (const scenario of [0, 1]) {
    const relay = getRound(scenario, "relay");
    const query = getRound(scenario, "query");
    for (const round of [relay, query]) {
      const at = round.frame(round.deadline);
      const later = round.frame(round.end);
      assert.equal(at.submitted, round.submitted);
      assert.equal(at.review.length, round.submitted === null ? 0 : 1);
      assert.equal(at.source, round.current);
      assert.equal(later.source, 5);
      assert.deepEqual(later.review, at.review);
      assert.equal(later.submitted, at.submitted);
      assert.deepEqual(later.receive, at.receive);
      assert.deepEqual(round.frame(60), later);
      assert.deepEqual(round.frame(round.deadline - 0.001).review, []);
    }
    for (let t = relay.receivedAt - 6; t < relay.deadline; t += 0.25) {
      const frame = relay.frame(t);
      assert.deepEqual(frame, query.frame(t));
      assert.equal(frame.submitted, null);
      assert.deepEqual(frame.review, []);
    }
  }
});

test("each desk sees only the positions in the available reports", () => {
  const delayed = getRound(0, "query");
  assert.equal(delayed.frame(24).received, 3);
  assert.equal(delayed.frame(26).received, 4);
  assert.deepEqual(delayed.frame(29).review, []);
  const stale = getRound(1, "relay");
  assert.equal(stale.frame(42.999).received, null);
  assert.equal(stale.frame(44).received, 2);
  assert.equal(stale.frame(46).received, 3);
  assert.deepEqual(stale.frame(47).review, [stale.frame(44).control.at(-1)]);
  assert.deepEqual(getRound(1, "query").frame(47).review, [
    stale.frame(46).control.at(-1),
  ]);
});

test("cached runs stay isolated from map edits and invalid playback times", () => {
  const r = getRound(0, "relay");
  assert.equal(getRound(0, "relay"), r);
  for (const t of [19.99, NaN, Infinity]) {
    assert.deepEqual(r.frame(t), {
      source: null,
      received: null,
      submitted: null,
      control: [],
      receive: [],
      review: [],
    });
  }
  const original = r.frame(27);
  const copy = r.frame(27);
  for (const path of [copy.control, copy.receive, copy.review]) path[0][0] = 0;
  assert.deepEqual(r.frame(27), original);
});
