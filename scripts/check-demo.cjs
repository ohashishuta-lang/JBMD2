// node scripts/check-demo.cjs [URL] [screenshot-directory]
// Uses Playwright + Chrome, or set JBMD_BROWSER=chromium for Playwright Chromium.
// Leave the URL empty to test the offline build.
const assert = require("node:assert/strict");
const { mkdirSync } = require("node:fs");
const { resolve, join } = require("node:path");
const { pathToFileURL } = require("node:url");
const { chromium } = require("playwright");

const target = new URL(
  process.argv[2] || pathToFileURL(resolve(__dirname, "../dist/index.html")),
);
const output = process.argv[3];
const directory = new URL(".", target);
assert(["file:", "http:", "https:"].includes(target.protocol));
assert(!target.username && !target.password);
if (output) mkdirSync(output, { recursive: true });

async function main() {
  const browser = await chromium.launch({
    channel: process.env.JBMD_BROWSER === "chromium" ? undefined : "chrome",
    headless: true,
  });
  try {
    const context = await browser.newContext({
      locale: "en-US",
      viewport: { width: 1440, height: 900 },
      reducedMotion: "no-preference",
      serviceWorkers: "block",
    });
    const errors = [];
    context.setDefaultTimeout(9000);
    await context.route("**/*", (route) => {
      const url = new URL(route.request().url());
      if (
        url.protocol === target.protocol &&
        url.host === target.host &&
        url.pathname.startsWith(directory.pathname) &&
        route.request().method() === "GET"
      )
        return route.continue();
      errors.push("Unexpected request outside demo");
      return route.abort();
    });
    if (context.routeWebSocket)
      await context.routeWebSocket("**/*", (ws) => {
        errors.push("Unexpected WebSocket connection");
        return ws.close();
      });
    const p = await context.newPage();
    p.on("pageerror", (e) => errors.push(e.message));
    p.on("response", (r) => {
      if (r.status() >= 400) errors.push("HTTP " + r.status());
    });
    const item = (name) => p.getByTestId(name);
    const click = (name) => item(name).click();
    const time = () => item("app").getAttribute("data-time").then(Number);
    async function check(scenario, choice, at, outcome, submitted) {
      const offset = at - scenario * 20;
      const source = offset >= 28 ? 5 : 4;
      const received = scenario ? 3 : 4;
      assert.equal(await time(), at);
      assert.equal(Number(await item("timeline").inputValue()), at);
      for (const [key, value] of Object.entries({ scenario, choice, outcome }))
        assert.equal(
          await item("app").getAttribute("data-" + key),
          String(value),
          key + " at " + at,
        );
      for (const [seat, value] of Object.entries({
        source,
        receive: received,
        review: submitted,
      })) {
        const panel = item("seat-" + seat);
        await panel.waitFor({ state: "visible" });
        assert.equal(
          await panel.getAttribute("data-rev"),
          String(value ?? "none"),
          seat + " at " + at,
        );
      }
    }
    async function language(lang) {
      await click("language-" + lang);
      await p
        .locator("html[lang|=" + lang + "]")
        .waitFor({ state: "attached" });
      const prompt = await item("relay").innerText();
      assert.equal(/[ぁ-ゖァ-ヺ一-龠]/u.test(prompt), lang === "ja");
      assert(prompt.trim(), "The choice needs a visible label");
    }
    async function github() {
      const link = item("github");
      const url = new URL(await link.getAttribute("href"));
      assert.equal(url.origin, "https://github.com");
      assert.match(url.pathname, /^\/ohashishuta-lang\/JBMD2(?:\/|$)/);
      await link.click({ trial: true });
    }
    async function widths(name) {
      for (const width of [320, 375, 390, 576, 768, 860, 1024, 1280, 1440]) {
        await p.setViewportSize({ width, height: width < 576 ? 844 : 900 });
        await p.evaluate(() => document.fonts.ready);
        const w = await p.evaluate(() => document.documentElement.scrollWidth);
        assert(w <= width, name + " overflow " + width + " to " + w);
        if (width === 320 || width === 390 || width === 1440) {
          await github();
          if (output) {
            await p.evaluate(() => window.scrollTo(0, 0));
            await p.screenshot({
              path: join(output, name + "-" + width + ".png"),
              fullPage: true,
              animations: "disabled",
            });
          }
        }
      }
    }
    async function finish(at) {
      await p.waitForFunction(
        (end) =>
          Number(document.querySelector('[data-testid="app"]').dataset.time) ===
          end,
        at,
      );
    }
    await p.goto(target.href);
    await item("app").waitFor();
    const requested = target.searchParams.get("lang");
    assert.equal(
      await p.locator("html").getAttribute("lang"),
      requested === "ja" ? "ja" : "en",
    );
    assert.equal(
      await p.locator("script[src]").count(),
      0,
      "Unexpected third-party or injected script",
    );
    assert.equal(await p.locator("svg.terrain image").count(), 3);
    await language("en");
    await check(0, "none", 26, "pending", null);
    await widths("en-start");

    // Run through the deadline in real time, rewind, then play again.
    await click("query");
    await finish(29);
    await check(0, "query", 29, "hold", null);
    await widths("en-late");
    await item("timeline").fill("26.95");
    await check(0, "query", 26.95, "pending", null);
    await item("timeline").press("ArrowRight");
    await check(0, "query", 27, "hold", null);
    await click("play");
    await finish(29);
    await check(0, "query", 29, "hold", null);

    await p.emulateMedia({ reducedMotion: "reduce" });
    for (const [scenario, choice, outcome, submitted] of [
      [0, "relay", "proceed", 4],
      [0, "query", "hold", null],
      [1, "relay", "hold", 3],
      [1, "query", "proceed", 4],
    ]) {
      const t = 26 + scenario * 20;
      if (
        String(scenario) !== (await item("app").getAttribute("data-scenario"))
      ) {
        await click("scenario-" + scenario);
        await check(scenario, "none", t, "pending", null);
      }
      await click(choice);
      await check(scenario, choice, t + 3, outcome, submitted);
      await language(scenario ? "ja" : "en");
      await check(scenario, choice, t + 3, outcome, submitted);
      if (scenario) await widths("ja-" + choice);
      await item("timeline").fill(String(t + 1));
      await check(scenario, choice, t + 1, outcome, submitted);
      await item("timeline").press("ArrowLeft");
      await check(scenario, choice, t + 0.95, "pending", null);
      await item("timeline").press("End");
      await check(scenario, choice, t + 3, outcome, submitted);
    }
    await click("reset");
    await check(1, "none", 46, "pending", null);
    await widths("ja-start");
    await click("scenario-0");
    await language("en");
    await check(0, "none", 26, "pending", null);
    assert.deepEqual(errors, []);
    console.log(
      "PASS bilingual demo, 4 handoffs, rewind, playback, reduced motion, GitHub, 320–1440 px",
    );
  } finally {
    await browser.close();
  }
}
main().catch((e) => {
  console.error(e);
  process.exitCode = 1;
});
