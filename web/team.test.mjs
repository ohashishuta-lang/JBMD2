import { test } from "node:test";
import assert from "node:assert/strict";
import {
  initial,
  evaluate,
  advance,
  example,
  record,
  restoreTeam,
  snapshot,
  seatRun,
  roleAt,
  profiles,
  inject,
  restart,
} from "./team.ts";
test("same rounds under three channel conditions change the evidence and playback", () => {
  const r = Object.keys(profiles).map((profile) =>
    evaluate(example({ ...initial, profile })),
  );
  assert.deepEqual(
    r.map((x) => x.run.contacts.length),
    [1, 0, 2],
  );
  assert.deepEqual(
    r[0].rounds.map((x) => x.received.rev),
    [4, 4, 3],
  );
  assert.equal(r[0].rounds[1].hit, null);
  assert.equal(r[0].run.reports.filter((p) => p.index === 5).length, 0);
  assert.equal(r[2].run.metrics.gap, 0);
  assert.ok(r[0].run.metrics.gap > 0);
});
test("query affects only the submitted copy; review is required", () => {
  const s = { ...initial, profile: "slow" },
    x = advance(s, 0, "receive", "relay");
  assert.throws(() => advance(x, 1, "review", "approve"));
  const y = advance(s, 0, "receive", "query");
  assert.equal(evaluate(y).run.contacts.length, 0);
  const z = advance(y, 1, "review", "approve");
  assert.equal(evaluate(z).run.contacts.length, 1);
  assert.deepEqual(
    evaluate(x).run.frames.slice(0, 8),
    evaluate(z).run.frames.slice(0, 8),
  );
  assert.deepEqual(evaluate(x).rounds[1], evaluate(z).rounds[1]);
  assert.equal(
    evaluate(advance(y, 1, "review", "hold")).run.contacts.length,
    0,
  );
});
test("no wrong seat, duplicate, unknown action, extra or illegal approval", () => {
  const x = advance(initial, 0, "receive", "defer");
  for (const args of [
    [1, "receive", "query"],
    [0, "receive", "query"],
    [1, "review", "approve"],
    [1, "review", "other"],
    [1, "review", "query"],
  ])
    assert.throws(() => advance(x, ...args));
  assert.throws(() => advance(example(initial), 6, "receive", "relay"));
  for (const value of [null, 0, "approve", "__proto__", {}, ["relay"]])
    assert.throws(() => advance(initial, 0, "receive", value));
});
test("role messages are limited to actionable reports and include no true or future tracks", () => {
  let s = initial;
  for (const action of [...example(initial).actions, null]) {
    const n = s.actions.length,
      result = evaluate(s);
    for (const role of ["receive", "review"]) {
      const g = snapshot(result, n, role),
        run = seatRun(g);
      assert.equal(g.active, n < 6 && role === roleAt(n));
      if (!g.active) assert.deepEqual(g.messages, []);
      if (role === "receive") assert.equal(g.valid, false);
      assert(g.messages.every((m) => m.at <= g.at && m.sent <= m.at));
      assert.equal(run.tracks[0].end, 0);
      assert.equal(run.frames.length, g.at + 1);
      assert.deepEqual(
        run.frames.at(-1).receiver[0]?.point,
        g.messages.at(-1)?.point,
      );
      assert(
        !/contacts|seed|current|actions|reports|hit/.test(JSON.stringify(g)),
      );
    }
    if (action) s = advance(s, n, roleAt(n), action);
  }
});
test("valid partial/full records roundtrip, altered results and invalid settings rejected", () => {
  for (let i = 0; i <= 6; i++) {
    const s = { ...initial, actions: example(initial).actions.slice(0, i) };
    const data = record(s);
    assert.deepEqual(restoreTeam(JSON.stringify(data)), s);
    for (const patch of [
      { profile: "toString" },
      { schema: null },
      { seed: false },
      { seed: 0 },
      { seed: 1e6 },
      { extra: true },
      { actions: {} },
      { actions: [null] },
      { rounds: null },
      { metrics: { gap: 0 } },
    ])
      assert.throws(() => restoreTeam(JSON.stringify({ ...data, ...patch })));
    if (i) {
      data.rounds[0].received = 99;
      assert.throws(() => restoreTeam(JSON.stringify(data)));
    }
  }
  assert.throws(() => restoreTeam(" ".repeat(32769)));
});
test("no report cannot be forwarded; query or defer remains possible", () => {
  const s = { ...initial, profile: "slow", seed: 1859 };
  assert.equal(evaluate(s).rounds[0].received, null);
  assert.throws(() => advance(s, 0, "receive", "relay"));
  assert.equal(advance(s, 0, "receive", "query").actions.length, 1);
});

// Captured with the v0.9.0 engine. This session would fail validation under
// the new timing model, so cross-version testing cannot use a v1 fixture.
const legacyRecord = {
  schema: "jbmd-team/1",
  profile: "slow",
  seed: 1,
  actions: ["query", "approve", "query", "approve", "query", "approve"],
  rounds: [
    {
      at: 6,
      id: "A-01",
      received: 2,
      source: 4,
      submitted: 4,
      reviewAt: 7,
      contact: 12.85658,
      minimum: 1,
    },
    {
      at: 26,
      id: "A-02",
      received: 1,
      source: 4,
      submitted: 4,
      reviewAt: 27,
      contact: null,
      minimum: 1.73662,
    },
    {
      at: 46,
      id: "A-03",
      received: 3,
      source: 4,
      submitted: 4,
      reviewAt: 47,
      contact: 53.19021,
      minimum: 1,
    },
  ],
  metrics: { gap: 59, overwrites: 0, stale: 5, late: 0, dropped: 10 },
};
test("v0.9 export can be opened, branched, and exported under its original rules", () => {
  const old = restoreTeam(JSON.stringify(legacyRecord));
  assert.equal(old.legacy, true);
  assert.deepEqual(record(old), legacyRecord);
  const first = restart(old);
  assert.equal(
    evaluate(advance(first, 0, "receive", "query")).rounds[0].query.wait,
    0,
  );
  assert.throws(() => inject(first, 2, "outage"));
  assert.throws(() => evaluate({ ...old, legacy: false }));
  assert.throws(() =>
    restoreTeam(JSON.stringify({ ...legacyRecord, events: [] })),
  );
});
test("deadline is inclusive and the two missing reply states look identical to review", () => {
  const s = {
    ...initial,
    seed: 8,
    profile: "slow",
    actions: ["query", "approve", "query", "hold", "query", "hold"],
  };
  const result = evaluate(s);
  assert.deepEqual(
    result.rounds.map((r) => r.query),
    [
      { status: "on_time", wait: 1, at: 7 },
      { status: "late", wait: 3, at: 29 },
      { status: "failed", wait: null, at: null },
    ],
  );
  for (const n of [3, 5]) {
    const snap = snapshot(result, n, "review");
    assert.equal(snap.lookup, "missing");
    assert.deepEqual(snap.messages, []);
    assert.equal(snap.valid, false);
    assert.throws(() =>
      advance({ ...s, actions: s.actions.slice(0, n) }, n, "review", "approve"),
    );
    assert.doesNotMatch(
      JSON.stringify(snap),
      /late|failed|wait|outage|events|delay/,
    );
  }
  for (let i = 0; i <= 6; i++) {
    const part = { ...s, actions: s.actions.slice(0, i) };
    assert.deepEqual(restoreTeam(JSON.stringify(record(part))), part);
  }
});
test("events cannot change past decisions or remove evidence already on screen", () => {
  const x = advance(initial, 0, "receive", "relay");
  const y = inject(inject(x, 2, "outage"), 1, "blackout");
  assert.deepEqual(
    y.events.map((e) => e.round),
    [1, 2],
  );
  const a = evaluate(x),
    b = evaluate(y);
  assert.deepEqual(a.rounds[0], b.rounds[0]);
  assert.deepEqual(a.run.frames.slice(0, 20), b.run.frames.slice(0, 20));
  assert.deepEqual(snapshot(a, 1, "review"), snapshot(b, 1, "review"));
  assert.deepEqual(a.rounds[2], b.rounds[2]);
  assert.equal(b.rounds[1].received, null);
  assert.equal(
    b.run.arrivals.some((p) => p.index === 2),
    false,
  );
  assert.throws(() => inject(x, 0, "outage"));
  assert.throws(() => inject(initial, 0, "blackout"));
  const z = advance(y, 1, "review", "approve");
  assert.throws(() => inject(z, 1, null));
  assert.throws(() => advance(z, 2, "receive", "relay"));
  assert.equal(
    evaluate(advance(z, 2, "receive", "query")).rounds[1].valid,
    true,
  );
  const back = restart(y);
  assert.equal(back.events[0].step, 0);
  assert.deepEqual(
    inject(back, 1, null).events.map((e) => e.kind),
    ["outage"],
  );
  assert.deepEqual(restoreTeam(JSON.stringify(record(z))), z);
});
test("injections and resumption reject out-of-order or impossible edits and tampered replies", () => {
  const s = advance(inject(initial, 0, "delay"), 0, "receive", "query");
  assert.equal(evaluate(s).rounds[0].query.at, 9);
  const data = record(s);
  const e = data.events[0];
  for (const events of [
    [e, e],
    [{ ...e, round: 1 }, e],
    [null],
    false,
    [{ ...e, round: 3 }],
    [{ ...e, kind: "constructor" }],
    [{ ...e, step: 1 }],
    [{ ...e, extra: true }],
    [{ ...e, kind: "outage" }],
    [{ ...e, round: 1, step: 2 }],
  ]) {
    assert.throws(() => restoreTeam(JSON.stringify({ ...data, events })));
  }
  data.rounds[0].query.at = 7;
  assert.throws(() => restoreTeam(JSON.stringify(data)));
});
test("turning off an event restores the original stream, and new branches keep the setup", () => {
  const a = advance(initial, 0, "receive", "relay");
  const b = inject(a, 2, "delay");
  const c = inject(b, 2, null);
  assert.deepEqual(evaluate(c), evaluate(a));
  const z = advance(b, 1, "review", "approve");
  const branch = restart(z, 1);
  assert.deepEqual(branch, z);
  assert.deepEqual(restart(z).events, [{ round: 2, kind: "delay", step: 0 }]);
  assert.deepEqual(
    record(example(restart(z))).actions,
    example(initial).actions,
  );
});

test("fixed 900-request reference sample distinguishes all three simulated channels", () => {
  const actions = ["query", "hold", "query", "hold", "query", "hold"];
  for (const [profile, expected] of Object.entries({
    standard: [225, 43, 32],
    slow: [122, 103, 75],
    clear: [300, 0, 0],
  })) {
    const counts = { on_time: 0, late: 0, failed: 0 };
    for (let seed = 1; seed <= 100; seed++) {
      const { rounds } = evaluate({ seed, profile, actions });
      for (const r of rounds) {
        counts[r.query.status]++;
        assert.equal(r.valid, r.query.status === "on_time");
      }
    }
    assert.deepEqual(Object.values(counts), expected);
  }
});
