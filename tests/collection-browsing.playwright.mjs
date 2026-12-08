import test from "node:test";
import assert from "node:assert/strict";
import { createServer } from "node:http";
import { readFile } from "node:fs/promises";
import { extname } from "node:path";
import { closeServer, launchChromium } from "./helpers/chromium.mjs";

const root = new URL(process.env.SPARKBOX_TEST_DIST === "1" ? "../dist/" : "../", import.meta.url);

async function fixture({ count = 120, admin = true, notes = [], viewport = { width: 1440, height: 1000 } } = {}) {
  const links = Array.from({ length: count }, (_, index) => ({
    id: "item-" + index, title: "合成收藏 " + String(index).padStart(4, "0"),
    url: "https://example.com/collection/" + index, category: index % 2 ? "研究" : "工具",
    tags: ["测试"], description: "用于浏览器回归的合成收藏。", note: "", favorite: false,
    visibility: "public", source: "remote", addedAt: "2026-11-01"
  }));
  const writes = [];
  let preferences = { readingList: [], savedFilterViews: [] };
  let version = 0;
  const server = createServer(async (request, response) => {
    const path = new URL(request.url, "http://127.0.0.1").pathname;
    if (path.startsWith("/api/")) {
      let body = {};
      if (request.method !== "GET") {
        const chunks = [];
        for await (const chunk of request) chunks.push(chunk);
        body = JSON.parse(Buffer.concat(chunks).toString() || "{}");
        writes.push({ path, method: request.method, body });
      }
      if (path === "/api/admin/preferences" && request.method === "PATCH") {
        preferences = body.preferences;
        version += 1;
      }
      const data = path === "/api/links" ? { links } : path === "/api/notes" ? { notes }
        : path === "/api/admin/preferences" ? { preferences, version }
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
  const port = server.address().port;
  let browser;
  try {
    browser = await launchChromium({ args: ["--explicitly-allowed-ports=" + port] });
    const context = await browser.newContext({ viewport, isMobile: viewport.width < 700, hasTouch: viewport.width < 700, serviceWorkers: "block" });
    const origin = "http://127.0.0.1:" + port;
    await context.route("**/*", (route) => new URL(route.request().url()).origin === origin ? route.continue() : route.abort());
    if (admin) await context.addInitScript(() => sessionStorage.setItem("ai-links.admin-token.v1", "synthetic-browsing-fixture"));
    const page = await context.newPage();
    const errors = [];
    page.on("pageerror", (error) => errors.push(error.message));
    await page.goto(origin);
    await page.waitForFunction(({ count, admin }) => {
      const state = globalThis.__sparkboxRuntime?.state;
      return state?.remoteLinks.length === count && !state.loadingRemote && !state.remoteSyncing && (!admin || state.preferencesSyncStatus === "ready");
    }, { count, admin });
    return { page, writes, errors, close: async () => { await browser.close(); await closeServer(server); } };
  } catch (error) {
    if (browser) await browser.close();
    await closeServer(server);
    throw error;
  }
}

test("results append 48 at a time, retain existing cards, and search the entire collection", { timeout: 60000 }, async () => {
  const site = await fixture();
  try {
    const { page } = site;
    assert.equal(await page.locator("#linkGrid .link-card").count(), 48);
    assert.match(await page.locator("#resultsProgress").textContent(), /48 \/ 120/);
    await page.evaluate(() => { globalThis.firstRenderedCard = document.querySelector("#linkGrid .link-card"); });
    await page.locator("#loadMoreResults").click();
    assert.equal(await page.locator("#linkGrid .link-card").count(), 96);
    assert.equal(await page.evaluate(() => globalThis.firstRenderedCard === document.querySelector("#linkGrid .link-card")), true);
    assert.equal(await page.evaluate(() => document.activeElement === document.querySelectorAll("#linkGrid .card-title")[48]), true);
    await page.locator("#linkGrid .card-more summary").first().click();
    await page.locator("#linkGrid .later-button").first().click();
    assert.equal(await page.locator("#linkGrid .link-card").count(), 96);
    await page.locator("#loadMoreResults").click();
    assert.equal(await page.locator("#linkGrid .link-card").count(), 120);
    assert.equal(await page.locator("#loadMoreResults").isVisible(), false);
    assert.match(await page.locator("#resultsProgress").textContent(), /120 \/ 120/);
    await page.locator("#searchInput").fill("0119");
    await page.locator('[data-id="item-119"]').waitFor();
    assert.equal(await page.locator("#linkGrid .link-card").count(), 1);
    assert.equal(await page.locator("#resultPagination").isVisible(), false);
    await page.locator("#searchInput").fill("");
    await page.waitForFunction(() => document.querySelectorAll("#linkGrid .link-card").length === 48);
    assert.deepEqual(site.errors, []);
  } finally { await site.close(); }
});

test("bulk selection includes unrendered matches and refuses more than 500 writes", { timeout: 60000 }, async () => {
  const site = await fixture({ count: 1000 });
  try {
    const { page } = site;
    assert.equal(await page.locator("#linkGrid .link-card").count(), 48);
    await page.locator("#selectAllVisible").check();
    assert.equal(await page.locator("#bulkSelectedCount").textContent(), "已选择 1000 项");
    await page.locator("#bulkSetPrivate").click();
    assert.match(await page.locator("#toast").textContent(), /最多整理 500 项/);
    await page.locator("#bulkSetCategory").click();
    assert.match(await page.locator("#toast").textContent(), /最多整理 500 项/);
    assert.equal(await page.locator("#actionDialog").isVisible(), false);
    assert.equal(site.writes.length, 0);
    await page.locator("#clearBulkSelection").click();
    await page.locator("#searchInput").fill("研究");
    await page.waitForFunction(() => globalThis.__sparkboxRuntime.state.query === "研究");
    await page.locator("#selectAllVisible").check();
    assert.equal(await page.locator("#bulkSelectedCount").textContent(), "已选择 500 项");
    assert.deepEqual(site.errors, []);
  } finally { await site.close(); }
});

test("card menus support keyboard escape, outside click, and one open menu", { timeout: 60000 }, async () => {
  const site = await fixture({ count: 3 });
  try {
    const { page } = site;
    const menus = page.locator("#linkGrid .card-more");
    const first = menus.nth(0);
    const card = page.locator("#linkGrid .link-card").first();
    assert.equal(await card.locator(".card-actions > .copy-button").isVisible(), true);
    assert.equal(await card.locator(".later-button").isVisible(), false);
    await page.evaluate(() => {
      globalThis.copiedCardUrl = "";
      Object.defineProperty(navigator, "clipboard", { configurable: true, value: { writeText: async (value) => { globalThis.copiedCardUrl = value; } } });
    });
    await card.locator(".copy-button").click();
    assert.equal(await page.evaluate(() => globalThis.copiedCardUrl), "https://example.com/collection/0");
    await first.locator("summary").focus();
    await page.keyboard.press("Enter");
    assert.equal(await first.evaluate((menu) => menu.open), true);
    await page.keyboard.press("Tab");
    assert.equal(await page.evaluate(() => document.activeElement.classList.contains("later-button")), true);
    await page.keyboard.press("Escape");
    assert.equal(await first.evaluate((menu) => menu.open), false);
    assert.equal(await first.locator("summary").evaluate((summary) => summary === document.activeElement), true);
    await first.locator("summary").click();
    await menus.nth(1).locator("summary").click();
    await page.waitForFunction(() => document.querySelectorAll("#linkGrid .card-more[open]").length === 1);
    assert.equal(await first.evaluate((menu) => menu.open), false);
    await page.locator("#searchInput").click();
    assert.equal(await page.locator("#linkGrid .card-more[open]").count(), 0);
    assert.deepEqual(site.errors, []);
  } finally { await site.close(); }
});

for (const viewport of [{ width: 320, height: 800 }, { width: 390, height: 844 }, { width: 844, height: 390 }]) {
  test(`collection controls remain reachable without horizontal overflow at ${viewport.width}x${viewport.height}`, { timeout: 60000 }, async () => {
    const site = await fixture({ count: 60, viewport });
    try {
      const { page } = site;
      const card = page.locator("#linkGrid .link-card").first();
      const hero = await page.locator(".hero-panel").boundingBox();
      await card.locator(".card-more summary").click();
      for (const selector of [".copy-button", ".later-button", ".qr-button", ".reader-button", ".visibility-button", ".delete-button"]) {
        const button = card.locator(selector);
        await button.scrollIntoViewIfNeeded();
        assert.equal(await button.isVisible(), true);
        const box = await button.boundingBox();
        // Transformed bounds can differ from an exact CSS pixel by floating-point rounding.
        assert.ok(box.width + 0.01 >= 44 && box.height + 0.01 >= 44, `${selector} is too small: ${box.width}x${box.height}`);
      }
      assert.equal(await page.evaluate(() => document.documentElement.scrollWidth <= innerWidth), true);
      assert.equal(await card.evaluate((element) => element.scrollWidth <= element.clientWidth), true);
      const nextHero = await page.locator(".hero-panel").boundingBox();
      assert.equal(nextHero.width, hero.width);
      assert.equal(nextHero.height, hero.height);
      await page.locator("#densityToggleButton").click();
      await card.locator(".card-more summary").click();
      assert.equal(await card.evaluate((element) => element.scrollWidth <= element.clientWidth), true);
      await page.locator("#loadMoreResults").click();
      assert.equal(await page.locator("#linkGrid .link-card").count(), 60);
      assert.deepEqual(site.errors, []);
    } finally { await site.close(); }
  });
}

test("visitors see public note content without inaccessible management menus", { timeout: 60000 }, async () => {
  const site = await fixture({ count: 1, admin: false, notes: [{ id: "public-note", type: "note", title: "公开合成笔记", content: "正文", category: "研究", tags: [], visibility: "public", source: "remote" }] });
  try {
    const note = site.page.locator('[data-id="public-note"]');
    assert.equal(await note.locator(".note-title").isVisible(), true);
    assert.equal(await note.locator(".card-more").isVisible(), false);
    assert.equal(await note.locator(".edit-button").isVisible(), false);
    assert.equal(site.writes.length, 0);
    assert.deepEqual(site.errors, []);
  } finally { await site.close(); }
});

test("closing dialogs opened from link and note menus restores visible keyboard focus", { timeout: 60000 }, async () => {
  const site = await fixture({ count: 1, notes: [{ id: "admin-note", type: "note", title: "合成笔记", content: "正文", category: "研究", tags: [], visibility: "public", source: "remote" }] });
  try {
    const { page } = site;
    const link = page.locator('[data-id="item-0"]');
    await link.locator(".card-more summary").click();
    await link.locator(".qr-button").click();
    await page.locator("#qrDialog").waitFor({ state: "visible" });
    await page.locator("#closeQrDialog").click();
    await page.waitForFunction(() => document.activeElement === document.querySelector('[data-id="item-0"] .card-more summary'));
    assert.equal(await link.locator(".card-more").evaluate((menu) => menu.open), false);
    const note = page.locator('[data-id="admin-note"]');
    await note.locator(".card-more summary").click();
    await note.locator(".delete-button").click();
    await page.locator("#actionDialog").waitFor({ state: "visible" });
    await page.locator("#actionDialogCancel").click();
    await page.waitForFunction(() => document.activeElement === document.querySelector('[data-id="admin-note"] .card-more summary'));
    assert.equal(await note.locator(".card-more").evaluate((menu) => menu.open), false);
    assert.equal(await note.count(), 1);
    assert.equal(site.writes.length, 0);
    assert.deepEqual(site.errors, []);
  } finally { await site.close(); }
});
