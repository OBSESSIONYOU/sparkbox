import test from "node:test";
import assert from "node:assert/strict";
import { createServer } from "node:http";
import { readFile } from "node:fs/promises";
import { extname } from "node:path";
import { closeServer, launchChromium } from "./helpers/chromium.mjs";

const root = new URL(process.env.SPARKBOX_TEST_DIST === "1" ? "../dist/" : "../", import.meta.url);
const common = { category: "学习", tags: ["研究"], description: "合成界面测试内容", note: "", visibility: "public", source: "remote", addedAt: "2026-10-22" };
const links = [{ ...common, id: "favorite", title: "置顶研究资料", url: "https://example.com/Read", favorite: true }, { ...common, id: "ordinary", title: "普通工具资料", url: "https://example.com/Tools", favorite: false }];
const notes = [{ ...common, id: "note", type: "note", title: "研究笔记", content: "合成正文", favorite: false }];

async function fixture() {
  let writes = 0;
  const server = createServer(async (request, response) => {
    const path = new URL(request.url, "http://127.0.0.1").pathname;
    if (path.startsWith("/api/")) {
      if (request.method !== "GET") writes += 1;
      const data = path === "/api/links" ? { links } : path === "/api/notes" ? { notes }
        : path === "/api/admin/preferences" ? { preferences: { readingList: [], savedFilterViews: [] }, version: 0 }
        : { authenticated: false, secrets: [] };
      response.writeHead(200, { "Content-Type": "application/json", "Cache-Control": "no-store" });
      response.end(JSON.stringify(data));
      return;
    }
    try {
      const file = new URL(path === "/" ? "index.html" : path.slice(1), root);
      response.setHeader("Content-Type", { ".html": "text/html", ".js": "text/javascript", ".css": "text/css", ".svg": "image/svg+xml" }[extname(file.pathname)] || "application/octet-stream");
      response.end(await readFile(file));
    } catch { response.writeHead(404); response.end(); }
  });
  await new Promise((resolve) => server.listen(0, "127.0.0.1", resolve));
  const browser = await launchChromium({ args: ["--explicitly-allowed-ports=" + server.address().port] });
  const context = await browser.newContext({ viewport: { width: 390, height: 844 }, isMobile: true, hasTouch: true, serviceWorkers: "block" });
  const origin = "http://127.0.0.1:" + server.address().port;
  await context.route("**/*", (route) => new URL(route.request().url()).origin === origin ? route.continue() : route.abort());
  await context.addInitScript(() => sessionStorage.setItem("ai-links.admin-token.v1", "synthetic-polish-fixture"));
  const page = await context.newPage();
  const errors = [];
  page.on("pageerror", (error) => errors.push(error.message));
  await page.goto(origin);
  await page.waitForFunction(() => globalThis.__sparkboxRuntime?.state.remoteLinks.length === 2 && !globalThis.__sparkboxRuntime.state.loadingRemote);
  return { page, errors, get writes() { return writes; }, close: async () => { await browser.close(); await closeServer(server); } };
}

test("mobile collection controls stay compact and offer working search, bulk, and URL recovery", { timeout: 60000 }, async () => {
  const site = await fixture();
  try {
    const { page } = site;
    for (const selector of ["#savedViewSelect", "#saveFilterViewButton", "#densityToggleButton"]) {
      const box = await page.locator(selector).boundingBox();
      assert.ok(box.height >= 40 && box.height <= 64, selector + " has an inflated mobile height: " + box.height);
    }
    assert.equal(await page.evaluate(() => document.documentElement.scrollWidth <= innerWidth), true);
    assert.equal(await page.locator("#bulkBar .bulk-actions").isVisible(), false);
    await page.locator("#selectAllVisible").check();
    assert.equal(await page.locator("#bulkBar .bulk-actions").isVisible(), true);
    await page.locator("#clearBulkSelection").click();
    assert.equal(await page.locator("#bulkBar .bulk-actions").isVisible(), false);
    await page.locator("#searchGuide summary").click();
    await page.locator('[data-search-example="is:favorite"]').click();
    assert.equal(await page.locator("#searchInput").inputValue(), "is:favorite");
    assert.deepEqual(await page.locator("#linkGrid .link-card").evaluateAll((items) => items.map((item) => item.dataset.id)), ["favorite"]);
    await page.locator("#searchInput").fill("绝不会匹配的合成搜索词");
    await page.locator("#emptyClearFilters").click();
    assert.equal(await page.locator("#searchInput").inputValue(), "");
    assert.equal(await page.locator("#linkGrid .link-card").count(), 3);
    await page.evaluate(() => globalThis.__sparkboxRuntime.openDialog());
    await page.locator('#linkForm [name="title"]').fill("验证无效网址的恢复路径");
    await page.locator('#linkForm [name="url"]').fill("ftp://example.com/unsupported");
    await page.locator('#linkForm [name="categorySelect"]').selectOption("学习");
    await page.locator("#linkSubmitButton").click();
    assert.equal(await page.locator('#linkForm [name="url"]').getAttribute("aria-invalid"), "true");
    assert.match(await page.locator("#linkUrlError").textContent(), /http:\/\/.*https:\/\//);
    assert.equal(await page.locator("#linkDialog").evaluate((dialog) => dialog.open), true);
    await page.locator('#linkForm [name="url"]').fill("https://example.com/corrected");
    assert.equal(await page.locator('#linkForm [name="url"]').getAttribute("aria-invalid"), null);
    assert.equal(await page.locator("#linkUrlError").textContent(), "");
    assert.equal(site.writes, 0);
    assert.deepEqual(site.errors, []);
  } finally { await site.close(); }
});
