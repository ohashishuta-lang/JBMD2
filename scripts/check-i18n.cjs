// Exercise only an isolated loopback server. Optional screenshot prefix.
const { chromium } = require("playwright");
const assert = require("node:assert/strict");
const fs = require("node:fs");
(async () => {
  const port = Number(process.argv[2]),
    out = process.argv[3];
  assert(Number.isInteger(port) && port > 1023 && port < 65536);
  const origin = "http://127.0.0.1:" + port;
  const browser = await chromium.launch({ channel: "chrome", headless: true });
  try {
    const ctx = await browser.newContext({
      locale: "en-US",
      viewport: { width: 1440, height: 900 },
    });
    ctx.setDefaultTimeout(8000);
    const errors = [];
    await ctx.route("**/*", (route) => {
      if (new URL(route.request().url()).origin === origin)
        return route.continue();
      errors.push("External request");
      return route.abort();
    });
    ctx.on("page", (p) => p.on("pageerror", (e) => errors.push(e.message)));
    const p = await ctx.newPage();
    const b = (name) => p.getByRole("button", { name, exact: true });
    const seat = (name) => p.locator('.sr-panel[data-seat="' + name + '"]');
    async function shot(name) {
      if (!out) return;
      await p.evaluate(() => window.scrollTo(0, 0));
      await p.waitForTimeout(220);
      await p.screenshot({ path: out + "-" + name + ".png" });
    }
    const jp = /[ぁ-ゖァ-ヺ一-龠]/u;
    async function english(name) {
      await p.waitForTimeout(145);
      assert.equal(await p.locator("html").getAttribute("lang"), "en");
      const parts = await p
        .locator("main")
        .evaluate((el) => [
          el.innerText,
          ...Array.from(el.querySelectorAll("[aria-label],[title]")).flatMap(
            (e) => [
              e.getAttribute("aria-label") || "",
              e.getAttribute("title") || "",
            ],
          ),
        ]);
      const lines = parts
        .join("\n")
        .split("\n")
        .filter((t) => jp.test(t));
      assert.deepEqual(
        lines.slice(0, 4),
        [],
        name +
          " untranslated labels: " +
          lines.slice(0, 3).join(" | ").slice(0, 155),
      );
    }
    async function widths(name) {
      for (const width of [
        1280, 1192, 1024, 960, 860, 768, 576, 390, 320, 1440,
      ]) {
        await p.setViewportSize({ width, height: 900 });
        const [w, bar] = await p.evaluate(() => [
          document.documentElement.scrollWidth,
          document.querySelector("header .bar").scrollWidth,
        ]);
        if (width === 390 && name === "replay") await shot("mobile");
        assert(
          w <= width && bar <= width,
          name + " overflow " + width + " to " + w + " bar " + bar,
        );
      }
    }
    await p.goto(origin + "/#team-demo");
    await p.locator(".sr-replay").waitFor();
    assert.equal(
      await p.getByLabel("Three-desk replay time").inputValue(),
      "29",
    );
    await b("Decision 00:27").click();
    const before = await seat("review").innerText();
    assert.match(before, /No reply at decision time/);
    assert.match(await seat("receive").innerText(), /v4/);
    assert.match(
      await p.locator(".sr-help").innerText(),
      /forwarding v4.*00:27/,
    );
    await shot("replay");
    await english("replay");
    await widths("replay");
    await b("Late reply 00:29").click();
    assert.match(await seat("control").innerText(), /v4 arrived at 00:29/);
    assert.equal(await seat("review").innerText(), before);
    assert.match(
      await p.locator(".sr-help").innerText(),
      /2 s after the decision/,
    );
    await b("Decision 00:27").click();
    await b("日本語").click();
    assert.equal(await p.getByLabel("3席の時刻").inputValue(), "27");
    await shot("ja");
    await b("English").click();
    assert.equal(
      await p.getByLabel("Three-desk replay time").inputValue(),
      "27",
    );
    await b("Debrief").click();
    await english("report");
    const [d] = await Promise.all([
      p.waitForEvent("download"),
      b("Save report (HTML)").click(),
    ]);
    const html = fs.readFileSync(await d.path(), "utf8");
    assert.match(html, /<html lang="en">/);
    assert(!jp.test(html));
    await widths("report");
    await b("Try it yourself").click();
    await b("Request update").waitFor();
    await english("exercise");
    await widths("exercise");
    for (const action of [
      "Request update",
      "Confirm and proceed",
      "Next desk",
      "Forward report",
      "Confirm and proceed",
      "Next desk",
      "Request update",
      "Hold",
    ])
      await b(action).click();
    await b("Three-desk replay").waitFor();
    for (const name of [
      "Console",
      "Test suite",
      "City",
      "3D replay",
      "Flight lab",
    ]) {
      await b(name).click();
      await p.waitForTimeout(310);
      await english(name);
      await widths(name);
    }
    await p.goto(origin + "/?lang=ja#team-demo");
    await p.getByLabel("3席の時刻").waitFor();
    await b("English").click();
    assert.equal(p.url(), origin + "/?lang=en#team-demo");
    await b("日本語").click();
    await p.goto(origin + "/#team-demo");
    await p.getByLabel("3席の時刻").waitFor();
    await p.goto(origin + "/?lang=en#team-demo");
    await p.getByLabel("Three-desk replay time").waitFor();
    assert.deepEqual(errors, []);
    console.log(
      "PASS English exercise, synchronized replay, HTML report, language switching and responsive views",
    );
  } finally {
    await browser.close();
  }
})().catch((e) => {
  console.error(e);
  process.exitCode = 1;
});
