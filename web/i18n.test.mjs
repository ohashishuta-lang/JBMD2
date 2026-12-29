import { test } from "node:test";
import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import {
  language,
  tr,
  resolveLanguage,
  setLanguage,
  subscribeLanguage,
  serverText,
} from "./i18n.ts";
import { buildDebrief, debriefHTML } from "./debrief.ts";
import { demoSession, packJSON, packExamples } from "./packs.ts";
import { evaluate, record, restoreTeam, labels } from "./team.ts";
import { defaults, saveRun, restoreRecord } from "./experiment.ts";

test("language precedence and safe browser defaults", () => {
  assert.equal(resolveLanguage("en", "ja", "ja-JP"), "en");
  assert.equal(resolveLanguage("ja", "en", "en-GB"), "ja");
  assert.equal(resolveLanguage("fake", "en", "ja"), "en");
  assert.equal(resolveLanguage(null, "fake", "ja-JP"), "ja");
  assert.equal(resolveLanguage(null, null, "es-ES"), "en");
  assert.equal(language(), "ja");
});

test("changes notify once, and a previous preference can be restored", (t) => {
  t.after(() => setLanguage("ja"));
  const updates = [];
  const unsubscribe = subscribeLanguage(() => updates.push(language()));
  setLanguage("en");
  setLanguage("en");
  assert.equal(tr("標準", "Standard"), "Standard");
  assert.equal(labels.relay, "Forward report");
  assert.equal(packExamples[0].title, "Standard exercise");
  unsubscribe();
  setLanguage("ja");
  assert.equal(labels.relay, "受信版を送る");
  assert.deepEqual(updates, ["en"]);
});

test("the seven built-in cases and diagnostic text are readable in English", (t) => {
  t.after(() => setLanguage("ja"));
  setLanguage("en");
  for (let i = 0; i < 7; ++i) {
    const doc = JSON.parse(
      readFileSync(new URL(`../jbmd/data/S0${i}.json`, import.meta.url)),
    );
    for (const s of [doc.title, doc.description])
      assert.doesNotMatch(serverText(s), /[ぁ-んァ-ヶ一-龠]/u);
  }
  assert.equal(
    serverText("比較不可 受信機の相違、事例の相違"),
    "Cannot compare. Different receivers, Different cases",
  );
  assert.equal(
    serverText("Error: ZIPの形式が不正です"),
    "Error: Invalid ZIP file.",
  );
  assert.equal(
    serverText("刻み 18: 判定が不正です"),
    "Tick 18: Invalid decision.",
  );
  assert.equal(serverText("PROCESS_START"), "PROCESS_START");
  setLanguage("ja");
  assert.equal(serverText("通常配信"), "通常配信");
});

test("switching language changes the report but neither stored decisions nor user data", (t) => {
  t.after(() => setLanguage("ja"));
  const session = demoSession();
  const saved = JSON.stringify(record(session));
  const setup = packJSON(session);
  const scenario = { name: "日本の演習 Demo", config: defaults };
  const lab = saveRun(scenario, 8);
  const report = () => debriefHTML(buildDebrief(session, evaluate(session)));
  const japanese = report();
  assert.match(japanese, /<html lang="ja">/);
  setLanguage("en");
  const english = report();
  assert.match(english, /<html lang="en">/);
  assert.doesNotMatch(english, /[ぁ-んァ-ヶ一-龠]/u);
  assert.match(english, /29/);
  assert.match(english, /27/);
  assert.equal(JSON.stringify(record(restoreTeam(saved))), saved);
  assert.equal(packJSON(session), setup);
  assert.deepEqual(saveRun(scenario, 8), lab);
  assert.equal(restoreRecord(JSON.stringify(lab)).name, scenario.name);
  setLanguage("ja");
  assert.equal(report(), japanese);
});
