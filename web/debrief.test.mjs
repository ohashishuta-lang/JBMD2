import { test } from "node:test";
import assert from "node:assert/strict";
import { buildDebrief, debriefHTML } from "./debrief.ts";
import { initial, evaluate, example, record, restoreTeam } from "./team.ts";

const report = (session) => buildDebrief(session, evaluate(session));
const values = (r) => r.metrics.map((m) => m.value);

test("report is generated on completion only and reflects the submitted copy", () => {
  const full = example(initial);
  for (let i = 0; i < 6; i++)
    assert.throws(
      () => report({ ...full, actions: full.actions.slice(0, i) }),
      /全場面/,
    );
  const r = report(full);
  assert.deepEqual(values(r), ["2 / 3", "2 / 3", "照会なし", "1 / 3"]);
  assert.deepEqual(
    r.entries.map((e) => e.status),
    ["模擬接触", "すれ違い", "見送り"],
  );
  assert.match(r.entries[2].lesson, /1版古い/);
  assert.match(r.metrics[1].detail, /旧版 1 · 報告なし 0/);
});

test("answer timings, instructor events and optional holds are independently counted", () => {
  const session = {
    ...initial,
    profile: "clear",
    actions: ["query", "hold", "query", "hold", "query", "hold"],
    events: [
      { round: 0, kind: "delay", step: 0 },
      { round: 1, kind: "outage", step: 2 },
      { round: 2, kind: "blackout", step: 3 },
    ],
  };
  const r = report(session);
  assert.deepEqual(values(r), ["2 / 3", "1 / 3", "1 / 3", "3 / 3"]);
  assert.equal(r.metrics[2].detail, "遅着 1 · 失敗 1");
  assert.equal(r.metrics[3].detail, "確認不可 2 · 任意 1");
  assert.match(r.entries[0].lesson, /締切の2秒後/);
  assert.match(r.entries[1].lesson, /照会に失敗/);
  assert.match(r.entries[2].lesson, /確認した上で見送り/);
  const html = debriefHTML(r);
  for (const text of [
    "照会遅延",
    "照会停止",
    "通常回線の遮断",
    "3操作後",
    "9秒に回答",
    "47秒に回答",
    "待ち1秒",
    "応答なし",
    "報告なし ／ 発信元 v4",
  ])
    assert.ok(html.includes(text));
  assert.equal(
    debriefHTML(report(restoreTeam(JSON.stringify(record(session))))),
    html,
  );
});

test("v0.9 queries keep their original timing in the report", () => {
  const session = {
    ...initial,
    legacy: true,
    actions: ["query", "approve", "defer", "hold", "query", "approve"],
  };
  const r = report(restoreTeam(JSON.stringify(record(session))));
  assert.match(r.meta, /v0.9 互換/);
  assert.match(debriefHTML(r), /待ち0秒/);
  assert.deepEqual(values(r), ["2 / 3", "2 / 3", "2 / 2", "1 / 3"]);
});

test("printable HTML is self-contained, escapes text, and omits raw data", () => {
  const r = report(example(initial));
  r.meta = "</p><img src=x onerror=alert('x')>";
  r.entries[1].lesson = "<script>alert(1)</script>&";
  const html = debriefHTML(r);
  assert.match(html, /&lt;script&gt;alert\(1\)&lt;\/script&gt;&amp;/);
  assert.match(html, /@media print/);
  assert.match(html, /default-src 'none'/);
  assert.doesNotMatch(
    html,
    /<(?:script|link|img|iframe)|https?:\/\/|BroadcastChannel|point|tracks|localStorage/i,
  );
});
