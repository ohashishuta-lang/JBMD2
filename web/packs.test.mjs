import { test } from "node:test";
import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import { packJSON, packExamples, readPack, packLimit } from "./packs.ts";
import { evaluate, example, initial, record } from "./team.ts";

test("shipped scenarios match every built-in example byte for byte", () => {
  for (const { id, setup } of packExamples) {
    const path = new URL(`../examples/team/${id}.json`, import.meta.url);
    const raw = readFileSync(path, "utf8");
    assert.equal(packJSON(setup), raw);
    assert.deepEqual(readPack(raw), setup);
    assert.equal(packJSON(readPack(raw)), raw);
  }
});

test("query drill distinguishes the ordinary channel and three lookup outcomes", () => {
  const s = packExamples.find((x) => x.id === "query-drill").setup;
  const { rounds } = evaluate({
    ...readPack(packJSON(s)),
    actions: ["query", "approve", "query", "hold", "query", "hold"],
  });
  assert.equal(rounds[0].received, null);
  assert.deepEqual(
    rounds.map((r) => r.query.status),
    ["on_time", "late", "failed"],
  );
  assert.deepEqual(
    rounds.map((r) => r.valid),
    [true, false, false],
  );
});

test("share conditions alone with a fresh timeline, never session data", () => {
  const s = {
    ...example(initial),
    events: [{ round: 2, kind: "delay", step: 3 }],
    privateNote: "do not share",
  };
  const raw = packJSON(s);
  assert.deepEqual(JSON.parse(raw), {
    schema: "jbmd-scenario/1",
    profile: "standard",
    seed: 247,
    events: [{ round: 2, kind: "delay" }],
  });
  assert.deepEqual(readPack(raw), {
    ...initial,
    events: [{ round: 2, kind: "delay", step: 0 }],
  });
  assert.equal(s.events[0].step, 3);
  assert.throws(() => packJSON({ ...initial, legacy: true }));
  assert.throws(() => readPack(JSON.stringify(record(s))));
});

test("reject invalid, extra, duplicate, oversized and non-scenario fields", () => {
  const raw = packJSON(initial);
  const parsed = JSON.parse(raw);
  const event = { round: 1, kind: "delay" };
  for (const data of [
    "null",
    "[]",
    "{}",
    "{",
    raw.replace("{", '{"seed":100,'),
    raw.replace("{", '{"__proto__":{},'),
    raw.padEnd(packLimit + 1),
  ])
    assert.throws(() => readPack(data));
  for (const patch of [
    { seed: true },
    { seed: "247" },
    { seed: -1 },
    { seed: 1e6 },
    { seed: 1.2 },
    { profile: "constructor" },
    { profile: ["clear"] },
    { schema: "jbmd-scenario/2" },
    { actions: [] },
    { legacy: true },
    { url: "other" },
    { events: null },
    { events: [null] },
    { events: {} },
    { events: [event, event] },
    { events: [event, { ...event, round: 0 }] },
    { events: [{ ...event, round: 3 }] },
    { events: [{ ...event, kind: "__proto__" }] },
    { events: [{ ...event, step: 0 }] },
    { events: [{ ...event, note: "bad" }] },
  ])
    assert.throws(() => readPack(JSON.stringify({ ...parsed, ...patch })));
});
