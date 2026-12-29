// Playwright + Chrome against an isolated loopback test console.
// Optional third argument is an output prefix for screenshots and one sample report.
const { chromium } = require("playwright"),
  assert = require("node:assert/strict"),
  fs = require("node:fs"),
  path = require("node:path");
(async () => {
  const port = Number(process.argv[2]),
    out = process.argv[3];
  assert(Number.isInteger(port) && port > 1023 && port <= 65535);
  const origin = "http://127.0.0.1:" + port;
  const browser = await chromium.launch({ channel: "chrome", headless: true });
  try {
    const context = await browser.newContext({
      locale: "ja-JP",
      viewport: { width: 1440, height: 900 },
    });
    context.setDefaultTimeout(9500);
    const errors = [];
    context.on("page", (page) =>
      page.on("pageerror", (e) => errors.push(e.message)),
    );
    await context.route("**/*", (route) => {
      if (new URL(route.request().url()).origin === origin)
        return route.continue();
      errors.push("external request");
      return route.abort();
    });
    const p = await context.newPage();
    const b = (name, page = p) =>
      page.getByRole("button", { name, exact: true });
    const shot = async (name) => {
      if (out) {
        await p.waitForTimeout(200);
        await p.screenshot({ path: out + name + ".png" });
      }
    };
    const dl = async (name) => {
      const [download] = await Promise.all([
        p.waitForEvent("download"),
        b(name).click(),
      ]);
      return fs.readFileSync(await download.path(), "utf8");
    };
    const upload = (label, raw) =>
      p.getByLabel(label, { exact: true }).setInputFiles({
        name: "test.json",
        mimeType: "application/json",
        buffer: Buffer.from(raw),
      });
    async function widths() {
      for (const width of [1280, 1080, 900, 768, 600, 390, 320, 1440]) {
        await p.setViewportSize({ width, height: 900 });
        const w = await p.evaluate(() => document.documentElement.scrollWidth);
        assert(w <= width, "overflow " + width + " to " + w);
      }
    }
    await p.goto(origin + "/#team");
    await p.locator(".team-map canvas[data-map=japan]").waitFor();
    await p.getByText("v1.1.0", { exact: true }).first().waitFor();
    const instructor = p.locator(".td-instructor summary");
    const pack = p.locator(".tp-packs summary");
    const setting = (n) => p.getByLabel("第" + n + "場面のイベント");
    assert.equal(await p.locator(".db-report,.sr-replay").count(), 0);
    await b("受信版を送る").click();
    await instructor.click();
    assert(await setting(1).isDisabled());
    await setting(2).selectOption("blackout");
    await setting(3).selectOption("delay");
    assert.equal(await setting(2).inputValue(), "blackout");
    await widths();
    await shot("-events");
    const partial = await dl("記録を保存");
    assert.deepEqual(
      JSON.parse(partial).events.map((e) => e.step),
      [1, 1],
    );
    await instructor.click();
    await b("確認して進める").click();
    await b("次の担当へ").click();
    assert(await b("受信版を送る").isDisabled());
    await upload("合同演習JSON", partial);
    await p.getByText(/記録を再計算/).waitFor();
    await b("確認して進める").click();
    await b("次の担当へ").click();
    assert(await b("受信版を送る").isDisabled());
    await b("席を分ける").click();
    const open = async (name) => {
      const [desk] = await Promise.all([
        context.waitForEvent("page"),
        p.getByRole("link", { name }).click(),
      ]);
      return desk;
    };
    const rec = await open(/受信席を開く/),
      rev = await open(/確認席を開く/);
    await b("最新版を照会", rec).waitFor();
    assert(await b("受信版を送る", rec).isDisabled());
    assert.equal(
      await rec.locator(".td-instructor,.tp-packs,.db-report").count(),
      0,
    );
    await b("最新版を照会", rec).click();
    await b("確認して進める", rev).click();
    await b("次の担当へ").click();
    await instructor.click();
    await setting(3).selectOption("outage");
    await instructor.click();
    await b("最新版を照会", rec).click();
    await rev.getByText(/期限までに応答/).waitFor();
    assert(await b("確認して進める", rev).isDisabled());
    assert.doesNotMatch(
      await rev.locator("main").innerText(),
      /照会停止|遅着|教官/,
    );
    await b("見送る", rev).click();
    await rec.getByText("全3場面が終了しました").waitFor();
    await rec.close();
    await rev.close();
    await b("1画面に戻す").click();
    const raw = JSON.parse(await dl("記録を保存"));
    assert.equal(raw.schema, "jbmd-team/2");
    assert.deepEqual(
      raw.events.map((e) => e.step),
      [1, 4],
    );
    assert.equal(raw.rounds[2].query.status, "failed");
    await pack.click();
    const setup = JSON.parse(await dl("パックを保存"));
    assert.deepEqual(setup.events, [
      { round: 1, kind: "blackout" },
      { round: 2, kind: "outage" },
    ]);
    assert.equal(setup.actions, undefined);
    await upload("シナリオパックJSON", partial);
    await p.locator(".tp-packs [role=alert]").waitFor();
    assert.equal(await p.locator(".db-cases article").count(), 3);
    console.log(
      "Mid-run events, restore, three windows, hiding, rejected pack OK",
    );
    await b("照会の比較").click();
    await widths();
    await b("記録を置き換えて開始").click();
    await pack.click();
    const drill = await dl("パックを保存");
    assert.equal(
      drill,
      fs.readFileSync(
        path.join(__dirname, "../examples/team/query-drill.json"),
        "utf8",
      ),
    );
    await upload("シナリオパックJSON", drill);
    await p.getByText("読み込んだパック", { exact: true }).waitFor();
    await b("この条件で開始").click();
    for (let i = 0; i < 3; i++) {
      assert.equal(await p.locator(".db-report").count(), 0);
      await b("最新版を照会").click();
      await p.locator(".td-pending").waitFor();
      assert.equal(await b("確認して進める").count(), 0);
      await b("見送る").waitFor();
      assert.equal(await b("確認して進める").isEnabled(), i === 0);
      await b(i === 0 ? "確認して進める" : "見送る").click();
      if (i < 2) await b("次の担当へ").click();
    }
    await p.locator(".db-report").waitFor();
    await b("合同演習を停止").click();
    const saved = await dl("記録を保存");
    const data = JSON.parse(saved);
    assert.deepEqual(
      data.rounds.map((x) => x.query.at),
      [7, 29, null],
    );
    assert.deepEqual(
      data.rounds.map((x) => x.submitted),
      [4, null, null],
    );
    assert.match(await p.locator(".db-stats").innerText(), /遅着 1 · 失敗 1/);
    await b("3席同時再生").click();
    assert.equal(await p.locator(".sr-panel").count(), 3);
    const seat = (name) => p.locator('.sr-panel[data-seat="' + name + '"]');
    assert.match(await seat("review").innerText(), /発信版と一致/);
    await b("第2場面").click();
    const before = await seat("review").innerText();
    assert.match(before, /回答が未着/);
    assert.doesNotMatch(await seat("control").innerText(), /遅着/);
    await b("遅着 00:29").click();
    assert.match(await seat("control").innerText(), /v4 が遅着/);
    assert.equal(await seat("review").innerText(), before);
    await p.evaluate(() => window.scrollTo(0, 0));
    await shot("");
    await widths();
    await p.setViewportSize({ width: 390, height: 844 });
    await shot("-mobile");
    await p.setViewportSize({ width: 1440, height: 900 });
    await b("3席の先頭へ").click();
    await p.getByLabel("3席の速度").selectOption("4");
    await b("3席を再生").click();
    await p.waitForTimeout(360);
    await b("3席を停止").click();
    assert(Number(await p.getByLabel("3席の時刻").inputValue()) > 0);
    await b("第3場面").click();
    assert.match(await seat("control").innerText(), /応答なし/);
    await b("自動レポートへ").click();
    await shot("-report");
    const html = await dl("レポートを保存（HTML）");
    if (out) fs.writeFileSync(out + "-report.html", html);
    const print = await context.newPage();
    await print.setContent(html);
    assert.match(await print.locator("body").innerText(), /29秒に回答/);
    assert.equal(await print.locator("script,iframe,img").count(), 0);
    const pdf = await print.pdf({ format: "A4", preferCSSPageSize: true });
    assert(pdf.length > 1000);
    await print.close();
    await p.reload();
    await b("条件・再開").click();
    await b("直近の記録に戻る").click();
    await p.getByText(/記録を再計算/).waitFor();
    assert.equal(await dl("レポートを保存（HTML）"), html);
    assert.equal(await dl("記録を保存"), saved);
    data.rounds[1].query.at = 27;
    await upload("合同演習JSON", JSON.stringify(data));
    await p.getByText(/記録を読み込めません/).waitFor();
    assert.equal(await dl("記録を保存"), saved);
    await b("3席同時再生").click();
    await p.locator(".td-after button").nth(1).click();
    await b("この場面からやり直す").click();
    assert.equal(await p.locator(".db-report").count(), 0);
    await b("前回に戻す").click();
    assert.equal(await dl("記録を保存"), saved);
    const stored = await p.evaluate(() =>
      localStorage.getItem("jbmd.team.recent.v1"),
    );
    const demo = await context.newPage();
    await demo.goto(origin + "/#team-demo");
    await demo.locator(".sr-replay").waitFor();
    assert.equal(await demo.getByLabel("3席の時刻").inputValue(), "29");
    await b("3席を再生", demo).click();
    await b("自動レポートへ", demo).click();
    await b("3席を再生", demo).waitFor();
    await b("自分で試す", demo).click();
    await b("最新版を照会", demo).waitFor();
    assert.equal(
      await demo.evaluate(() => localStorage.getItem("jbmd.team.recent.v1")),
      stored,
    );
    assert.equal(demo.url(), origin + "/#team");
    await demo.close();
    assert.deepEqual(errors, []);
    console.log(
      "Pack roundtrip, timing, synced views, report, offline print, reload, branching and layout OK",
    );
  } finally {
    await browser.close();
  }
})().catch((e) => {
  console.error(e.stack.slice(0, 1500));
  process.exitCode = 1;
});
