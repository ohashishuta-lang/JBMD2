const { chromium } = require("playwright"),
  assert = require("node:assert/strict"),
  fs = require("node:fs");
(async () => {
  const port = Number(process.argv[2]);
  assert(Number.isInteger(port) && port > 1023 && port < 65536);
  const origin = "http://127.0.0.1:" + port;
  const browser = await chromium.launch({ channel: "chrome", headless: true });
  try {
    const context = await browser.newContext({
      locale: "ja-JP",
      viewport: { width: 1440, height: 900 },
    });
    context.setDefaultTimeout(8000);
    const errors = [];
    context.on("page", (p) => p.on("pageerror", (e) => errors.push(e.message)));
    await context.route("**/*", (r) => {
      if (new URL(r.request().url()).origin === origin) return r.continue();
      errors.push("external");
      return r.abort();
    });
    const p = await context.newPage(),
      b = (name, t = p) => t.getByRole("button", { name, exact: true }),
      shot = async (name) => {
        if (process.argv[3]) {
          await p.waitForTimeout(330);
          await p.screenshot({ path: process.argv[3] + name + ".png" });
        }
      };
    const widths = async () => {
      for (const width of [
        1366, 1270, 1195, 1075, 990, 860, 768, 570, 390, 320,
      ]) {
        await p.setViewportSize({ width, height: 900 });
        await p.waitForTimeout(40);
        const w = await p.evaluate(() => document.documentElement.scrollWidth);
        if (w > width) errors.push("overflow " + width + " " + w);
      }
      await p.setViewportSize({ width: 1440, height: 900 });
    };
    await p.goto(origin);
    await p.locator("canvas[data-map=japan]").waitFor();
    await b("起伏").click();
    assert.equal(await b("起伏").getAttribute("aria-pressed"), "false");
    await b("起伏").click();
    await p.locator(".lf-canvas canvas").focus();
    await p.keyboard.press("n");
    assert.equal(await b("俯瞰").getAttribute("aria-pressed"), "true");
    await p.keyboard.press("r");
    assert.equal(await b("斜め").getAttribute("aria-pressed"), "true");
    const ch = p.locator(".ch-panel");
    assert.match(await ch.innerText(), /11 秒/);
    await b("次の差分区間").click();
    await b("地図で確認").click();
    assert.equal(await p.getByLabel("物理演習の時刻").inputValue(), "20");
    const dl = async (name) => {
      const [file] = await Promise.all([
        p.waitForEvent("download"),
        b(name).click(),
      ]);
      return fs.readFileSync(await file.path(), "utf8");
    };
    assert.equal((await dl("秒別CSVを保存")).trim().split("\n").length, 61);
    if (process.argv[3])
      await ch.screenshot({ path: process.argv[3] + "-channel.png" });
    console.log("map and channel OK");
    await b("合同演習").click();
    await p.locator(".team-map canvas[data-map=japan]").waitFor();
    await p.evaluate(() => window.scrollTo(0, 0));
    await shot("-receive");
    assert.equal(
      await p.locator(".td-shell .lf-hud:not(.lf-camera)").count(),
      0,
    );
    await widths();
    await b("受信版を送る").click();
    await b("確認して進める").click();
    await b("合同演習を停止").click();
    await b("接触時刻へ").click();
    await p.locator(".team-map .lf-hit").waitFor();
    await b("次の担当へ").click();
    await b("最新版を照会").click();
    await b("確認して進める").click();
    await b("最接近へ").click();
    await shot("-pass");
    await b("次の担当へ").click();
    const part = await dl("記録を保存");
    await b("受信版を送る").click();
    assert(await b("確認して進める").isDisabled());
    await b("見送る").click();
    await b("合同演習を停止").click();
    await p.locator(".td-after button").first().click();
    await shot("");
    const slider = await p.getByLabel("合同演習の時刻").boundingBox();
    const map = await p.locator(".team-map").boundingBox();
    assert(slider.y >= map.y + map.height && slider.x > map.x);
    await p.setViewportSize({ width: 390, height: 844 });
    await shot("-mobile");
    await p.setViewportSize({ width: 1440, height: 900 });
    await widths();
    assert.deepEqual(
      await p.locator(".td-after button span:nth-child(2)").allInnerTexts(),
      ["模擬接触", "すれ違い", "見送り"],
    );
    const load = (raw) =>
      p.getByLabel("合同演習JSON").setInputFiles({
        name: "sample.json",
        mimeType: "application/json",
        buffer: Buffer.from(raw),
      });
    const data = JSON.parse(await dl("記録を保存"));
    data.rounds[0].contact = 0;
    await load(JSON.stringify(data));
    await p.getByText(/合同演習の記録を読み込めません/).waitFor();
    await p.locator(".td-after button").last().click();
    await b("この場面からやり直す").click();
    await b("最新版を照会").click();
    await b("確認して進める").click();
    await b("合同演習を停止").click();
    assert.match(await p.locator(".td-branch").innerText(), /見送り.*模擬接触/);
    await b("前回に戻す").click();
    assert.equal(
      await p.locator(".td-after button span:nth-child(2)").last().innerText(),
      "見送り",
    );
    await load(part);
    await p.getByText(/再計算して照合/).waitFor();
    await b("最新版を照会").click();
    await b("確認して進める").click();
    await b("合同演習を停止").click();
    assert.deepEqual(
      await p.locator(".td-after button span:nth-child(2)").allInnerTexts(),
      ["模擬接触", "すれ違い", "模擬接触"],
    );
    console.log(
      "single window, incomplete JSON, tamper, alternative decision OK",
    );
    await b("条件・再開").click();
    await p.getByRole("combobox", { name: "通信条件" }).selectOption("slow");
    await b("新しく始める").click();
    await b("席を分ける").click();
    async function open(name) {
      const [t] = await Promise.all([
        context.waitForEvent("page"),
        p.getByRole("link", { name }).click(),
      ]);
      await t.waitForLoadState();
      return t;
    }
    const rec = await open(/受信席を開く/),
      rev = await open(/確認席を開く/);
    await b("受信版を送る", rec).waitFor();
    assert.equal(await b("確認して進める", rec).count(), 0);
    await b("受信版を送る", rec).click();
    await b("見送る", rev).waitFor();
    assert(await b("確認して進める", rev).isDisabled());
    await b("見送る", rev).click();
    await b("次の担当へ").click();
    await rec.reload();
    await b("最新版を照会", rec).click();
    await b("確認して進める", rev).click();
    await b("次の担当へ").click();
    await b("報告を保留", rec).click();
    await b("見送る", rev).click();
    await rec.getByText("全3場面が終了しました").waitFor();
    assert.deepEqual(
      await p.locator(".td-after button span:nth-child(2)").allInnerTexts(),
      ["見送り", "すれ違い", "見送り"],
    );
    await rec.close();
    await rev.close();
    console.log("three windows OK");
    await b("1画面に戻す").click();
    await b("同じ条件で再挑戦").click();
    await b("操作例を再生").click();
    await b("合同演習を停止").click();
    assert.deepEqual(
      await p.locator(".td-after button span:nth-child(2)").allInnerTexts(),
      ["見送り", "見送り", "見送り"],
    );
    await p.goto(origin + "/#team");
    await p.reload();
    await b("条件・再開").click();
    await b("直近の記録に戻る").click();
    await p.getByText(/再計算して照合/).waitFor();
    assert.deepEqual(errors, []);
    console.log("reload and layout OK");
  } finally {
    await browser.close();
  }
})().catch((e) => {
  console.error(e.stack.slice(0, 1300));
  process.exitCode = 1;
});
