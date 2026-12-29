const { chromium } = require("playwright");
const assert = require("node:assert/strict"),
  fs = require("node:fs");
(async () => {
  // Launch against an isolated local test database with a loopback-only viewer port.
  const port = Number(process.argv[2]);
  assert(
    Number.isInteger(port) && port >= 1024 && port <= 65535,
    "Specify the test console port",
  );
  const origin = "http://127.0.0.1:" + port;
  const status = await (
    await fetch(origin + "/api/share", { redirect: "error" })
  ).json();
  assert.equal(status.active, false, "Use a fresh test server.");
  assert.equal(status.lan, false);
  assert.equal(new URL(status.url).hostname, "127.0.0.1");
  assert.notEqual(new URL(status.url).origin, origin);
  const browser = await chromium.launch({ headless: true, channel: "chrome" });
  try {
    const errors = [];
    const setup = async () => {
      const p = await browser.newPage({
        locale: "ja-JP",
        viewport: { width: 1440, height: 920 },
      });
      p.setDefaultTimeout(7000);
      p.on("pageerror", (e) => errors.push(e.message.slice(0, 100)));
      p.on("console", (ev) => {
        if (ev.type() === "error" && ev.text().includes("THREE."))
          errors.push(ev.text().slice(0, 125));
      });
      await p.route("**/*", (r) => {
        if (new URL(r.request().url()).hostname === "127.0.0.1")
          return r.continue();
        errors.push("external");
        return r.abort();
      });
      return p;
    };
    const page = await setup(),
      b = (name, p = page) => p.getByRole("button", { name, exact: true });
    await page.goto(origin);
    await page.getByText("ローカル接続", { exact: true }).waitFor();
    const japan = async (p) => {
      await p.locator(".lf-canvas canvas[data-map=japan]").waitFor();
      await p.locator(".lf-place").filter({ hasText: "東京" }).waitFor();
      for (const src of ["/japan.svg", "/relief.txt", "/land.json"]) {
        assert(
          await p.evaluate(
            (path) =>
              performance
                .getEntriesByName(location.origin + path)
                .some((r) => r.decodedBodySize > 100000),
            src,
          ),
          src,
        );
      }
      assert.match(await p.locator(".view-id").innerText(), /国土地理院/);
    };
    await japan(page);
    const places = page.locator(".lf-place:visible");
    for (const city of ["札幌", "福岡", "那覇"])
      await places.filter({ hasText: city }).waitFor();
    await b("地名").click();
    await places.first().waitFor({ state: "hidden" });
    await b("地名").click();
    await places.first().waitFor();
    assert.equal(
      await page.getByRole("slider", { name: "物理演習の時刻" }).inputValue(),
      "8",
    );
    console.log("Japan basemap and labels visible before playback");

    const widths = async (name) => {
      for (const width of [1440, 1024, 998, 769, 740, 580, 390, 320]) {
        await page.setViewportSize({ width, height: 1200 });
        await page.waitForTimeout(90);
        const w = await page.evaluate(
          () => document.documentElement.scrollWidth,
        );

        if (w > width) errors.push("overflow " + name + " " + width + " " + w);
      }
      await page.setViewportSize({ width: 1440, height: 920 });
    };
    await widths("lab");
    console.log("lab", errors);
    const row = page.locator("button.lf-row");
    assert.equal(await row.count(), 6);
    const search = page.getByLabel("航跡を検索");
    await search.fill("b03");
    assert.equal(await row.count(), 1);
    await row.first().click();
    assert.match(await page.locator(".object-title").innerText(), /B-03/);
    await b("検索解除").click();
    const filter = b("発信と受信で版が異なる航跡のみ");
    await filter.click();
    assert.equal(await row.count(), 3);
    await filter.click();
    await b("飛来側").click();
    await page
      .locator(".lf-marker[aria-label^=A]:visible")
      .first()
      .waitFor({ state: "hidden" });
    await b("飛来側").click();
    await b("A-01 を追跡対象にする").click();
    await page.locator(".event-feed button").first().click();
    assert.equal(
      await page.getByRole("slider", { name: "物理演習の時刻" }).inputValue(),
      "7",
    );
    await b("演習を1秒進める").click();
    await b("表示領域を拡大").click();
    assert.equal(await page.locator(".lf-aside").isVisible(), false);
    await b("演習空間を拡大").click();
    await b("演習空間を縮小").click();
    await b("演習空間の視点を戻す").click();
    await page.keyboard.press("Escape");
    await page.locator(".lf-aside").waitFor();
    const stamp = "2026-01-02T00:00:00Z";
    let pulls = 0;
    await page.route("**/api/space", async (r) => {
      const post = r.request().method() === "POST";
      if (post) {
        pulls++;
        assert.equal(r.request().postData(), "{}");
      }
      await r.fulfill({
        json: {
          status: post ? "error" : "ok",
          points: [{ time: stamp, kp: 2.33 }],
          observedAt: stamp,
          fetchedAt: stamp,
          stale: true,
          retryAfter: 0,
          error: post ? "オフライン試験" : null,
        },
      });
    });
    await b("宇宙天気").click();
    await page.getByText("過去の記録", { exact: true }).waitFor();
    assert.equal(pulls, 0);
    await b("データを取得").click();
    await page.getByText(/前回の取得結果/).waitFor();
    assert.equal(pulls, 1);
    assert.match(await page.locator(".space-value").innerText(), /2.33/);
    await page.keyboard.press("Escape");
    await page.unroute("**/api/space");
    console.log("search, channels, history, zoom, offline indicators passed");
    await b("追従").click();
    await b("斜め").click();
    await b("次の接触へ →").click();
    assert.match(await page.locator(".lf-hit").innerText(), /A-01/);
    await b("演習を1秒戻す").click();
    assert.equal(await page.locator(".lf-hit").count(), 0);
    await b("都市ビュー").click();
    await page.locator(".city-stage canvas").waitFor();
    await page.waitForTimeout(420);
    await widths("city");
    await b("次の建物").click();
    await b("中心に拡大").click();
    await page.waitForTimeout(670);
    await b("街区の視点を戻す").click();
    console.log("city", errors);
    await b("物理演習").click();
    await b("シナリオ編集").click();
    await widths("edit");
    await b("単独の交差").click();
    await page
      .getByLabel("演習名", { exact: true })
      .fill("実行確認用のシナリオ");
    await page.getByRole("combobox", { name: "演習時間" }).selectOption("300");
    await page.getByLabel("乱数シード", { exact: true }).fill("42");
    await b("保存して適用").click();
    await page.getByRole("heading", { name: "実行確認用のシナリオ" }).waitFor();
    await b("比較を実行").click();
    assert.equal(await page.locator(".lf-bars span").count(), 100);
    assert.match(await page.locator(".lf-compare").innerText(), /100 回完了/);
    assert.match(await page.locator(".lf-compare").innerText(), /平均\s*0 秒/);
    await page.getByRole("slider", { name: "物理演習の時刻" }).press("End");
    assert.match(await page.locator(".lf-results").innerText(), /A-10/);
    assert.equal(await page.locator(".lf-results button").count(), 10);
    const fetchFile = async (name) => {
      const [dl] = await Promise.all([
        page.waitForEvent("download"),
        b(name).click(),
      ]);
      return await dl.path();
    };
    await page.getByRole("button", { name: /ファイル/ }).click();
    const f = await fetchFile("再生記録を保存");
    const data = JSON.parse(fs.readFileSync(f, "utf8"));
    assert.equal(data.config.duration, 300);
    await b("演習の先頭へ").click();
    await page.getByLabel("物理演習JSON").setInputFiles(f);
    await page.getByText("条件を確認して読み込みました。").waitFor();
    assert.equal(
      await page.getByRole("slider", { name: "物理演習の時刻" }).inputValue(),
      "300",
    );
    await page
      .locator(".lf-aside .lf-row[aria-pressed=true]")
      .filter({ hasText: "A-10" })
      .waitFor();
    await page.getByLabel("物理演習JSON").setInputFiles(f);
    await page
      .locator(".lf-aside .lf-row[aria-pressed=true]")
      .filter({ hasText: "A-10" })
      .waitFor();
    data.metrics.gap++;
    await page.getByLabel("物理演習JSON").setInputFiles({
      name: "broken.json",
      mimeType: "application/json",
      buffer: Buffer.from(JSON.stringify(data)),
    });
    await page.getByText(/演習ファイルを読み込めません/).waitFor();
    await page.reload();
    await b("シナリオ編集").click();
    await page.getByRole("button", { name: /保存済.*実行確認用/ }).waitFor();
    await b("変更を破棄").click();
    await b("比較を実行").click();

    console.log("editor & comparison", errors);
    await b("閲覧共有").click();
    await b("配信を開始").click();
    await page.locator(".lf-access code").waitFor();
    const access = await page.locator(".lf-access code").innerText(),
      url = await page.locator(".lf-pop a").getAttribute("href");
    assert.equal(url, status.url);
    assert.equal(new URL(url).pathname, "/viewer");
    assert.notEqual(new URL(url).origin, origin);
    await b("共有を閉じる").click();
    const client = await setup();
    await client.goto(url);
    await client.getByLabel("閲覧コード").fill(access);
    await b("閲覧を開始", client).click();
    await japan(client);
    assert.equal(await client.getByRole("slider").count(), 0);
    await b("演習を再生").click();
    await page.waitForTimeout(1700);
    await b("演習を一時停止").click();
    await page.waitForTimeout(1300);
    const expected = (await page.locator(".lf-play b").innerText()).split(
      " ",
    )[0];
    assert.ok(
      (await client.locator(".lf-top b").innerText()).includes(expected),
      expected,
    );
    await b("俯瞰", client).click();
    assert.equal(await b("斜め").getAttribute("aria-pressed"), "true");

    await b("演習を再生").click();
    await page.getByRole("button", { name: /先頭から再生/ }).click();
    await page.waitForTimeout(450);
    assert.ok(
      Number(
        await page.getByRole("slider", { name: "物理演習の時刻" }).inputValue(),
      ) < 3,
    );
    await b("都市ビュー").click();
    await client
      .locator(".lf-top b")
      .filter({ hasText: /一時停止/ })
      .waitFor();
    const stopped = await client.locator(".lf-top b").innerText();
    assert.match(stopped, /00:0[012]\./);
    await page.waitForTimeout(1300);
    assert.equal(stopped, await client.locator(".lf-top b").innerText());
    await b("物理演習").click();
    await b("配信中").waitFor();
    console.log("restart and tab change verified");
    await client.context().setOffline(true);
    await client.getByText(/接続が切れました/).waitFor();
    await b("演習の先頭へ").click();
    await client.context().setOffline(false);
    await client.locator(".lf-canvas canvas").waitFor();
    assert.match(await client.locator(".lf-top b").innerText(), /00:00.0/);
    await b("配信中").click();
    await b("配信を停止").click();
    await client.getByText(/配信が終了しました/).waitFor();
    console.log("sync, offline recovery & stop passed");
    await client.close();
    // A missing height grid must never substitute an invented shoreline.
    await page.route("**/relief.txt", (r) => r.abort());
    await page.reload();
    await page.getByText(/3D地図を読み込めませんでした/).waitFor();
    const flat = page.locator(".lf-flat image");
    assert.equal(await flat.getAttribute("href"), "/japan.svg");
    await page.unroute("**/relief.txt");
    await b("再試行").click();
    await japan(page);
    await page.route("**/japan.svg", (r) => r.abort());
    await page.reload();
    await page
      .getByText("日本地図を読み込めませんでした。", { exact: true })
      .waitFor();
    await page.unroute("**/japan.svg");
    await b("再試行").click();
    await japan(page);
    console.log("Missing map and height data, flat map and retry passed");
    await page.addInitScript(() => {
      const orig = HTMLCanvasElement.prototype.getContext;
      HTMLCanvasElement.prototype.getContext = function (k, ...args) {
        return k === "webgl2" ? null : orig.call(this, k, ...args);
      };
    });
    await page.reload();
    await page.getByText(/3DにはWebGL 2が必要/).waitFor();
    await page.getByLabel("日本地図の平面図", { exact: false }).waitFor();
    assert.equal(await flat.getAttribute("href"), "/japan.svg");
    await b("都市ビュー").click();
    await page.getByLabel("街区の平面図").waitFor();
    console.log(
      "fallbacks",
      errors.filter((e) => !e.includes("Error creating WebGL")),
    );
    assert.deepEqual(
      errors.filter((e) => !e.includes("Error creating WebGL")),
      [],
    );
  } finally {
    await browser.close();
  }
})().catch((e) => {
  console.error(
    e.message.slice(0, 360),
    e.stack
      .split("\n")
      .filter((l) => l.includes("check-ui.cjs:"))
      .join(),
  );
  process.exitCode = 1;
});
