import test from "node:test";
import assert from "node:assert/strict";
import { createServer } from "node:http";
import { readFile } from "node:fs/promises";
import { extname } from "node:path";
import { closeServer, launchChromium } from "./helpers/chromium.mjs";

const root = new URL(process.env.SPARKBOX_TEST_DIST === "1" ? "../dist/" : "../", import.meta.url);
const viewports = [{ width: 1440, height: 1000 }, { width: 390, height: 844 }, { width: 844, height: 390 }];
const defaultLinks = (count) => Array.from({ length: count }, (_, i) => ({ id: "item-" + i, title: "合成收藏 " + String(i).padStart(4, "0"), url: "https://example.com/collection/" + i, category: i % 2 ? "研究" : "工具", tags: ["测试"], description: "仅用于本地交互回归。", visibility: "public", source: "remote", addedAt: "2026-11-01" }));
const defaultViews = Array.from({ length: 20 }, (_, i) => ({ id: "view-" + i, name: "常用视图 " + i, query: "", category: "全部", tag: "", sort: "favorite", useCase: "", visibilityFilter: "all", savedAt: "2026-11-01T00:00:00.000Z" }));

async function fixture({ viewport = viewports[0], admin = true, links = defaultLinks(120), notes = [], views = [], readingList = [] } = {}) {
  let preferences = { savedFilterViews: structuredClone(views), readingList: [...readingList] }, version = 0;
  const writes = [], errors = [];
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
      if (path === "/api/admin/preferences" && request.method === "PATCH") { preferences = body.preferences; version++; }
      const data = path === "/api/links" ? { links } : path === "/api/notes" ? { notes } : path === "/api/admin/preferences" ? { preferences, version } : { authenticated: false, secrets: [] };
      response.writeHead(200, { "Content-Type": "application/json", "Cache-Control": "no-store" });
      response.end(JSON.stringify(data));
      return;
    }
    try {
      const file = new URL(path === "/" ? "index.html" : path.slice(1), root);
      response.setHeader("Content-Type", ({ ".html": "text/html", ".css": "text/css", ".js": "text/javascript", ".svg": "image/svg+xml" })[extname(file.pathname)] || "application/octet-stream");
      response.end(await readFile(file));
    } catch { response.writeHead(404); response.end(); }
  });
  await new Promise((done) => server.listen(0, "127.0.0.1", done));
  let browser;
  try {
    const port = server.address().port, origin = "http://127.0.0.1:" + port;
    browser = await launchChromium({ args: ["--explicitly-allowed-ports=" + port] });
    const context = await browser.newContext({ viewport, serviceWorkers: "block", isMobile: viewport.width < 700, hasTouch: viewport.width < 700 });
    await context.route("**/*", route => new URL(route.request().url()).origin === origin ? route.continue() : route.abort());
    await context.addInitScript(({ admin, views, readingList }) => {
      if (admin) sessionStorage.setItem("ai-links.admin-token.v1", "synthetic-refinement-fixture");
      localStorage.setItem("sparkbox.saved-filter-views.v1", JSON.stringify(views));
      localStorage.setItem("sparkbox.reading-list.v1", JSON.stringify(readingList));
    }, { admin, views, readingList });
    const page = await context.newPage();
    page.setDefaultTimeout(5000);
    page.on("pageerror", error => errors.push(error.message));
    await page.goto(origin);
    await page.waitForFunction(({ count, admin }) => {
      const state = globalThis.__sparkboxRuntime?.state;
      return state?.remoteLinks.length === count && !state.loadingRemote && !state.remoteSyncing && (!admin || state.preferencesSyncStatus === "ready");
    }, { count: links.length, admin });
    return { page, writes, errors, close: async () => { await browser.close(); await closeServer(server); } };
  } catch (error) {
    await browser?.close();
    await closeServer(server);
    throw error;
  }
}

async function focused(page, selector) {
  await page.waitForFunction(selector => document.activeElement?.matches(selector), selector);
}
async function unobscured(page, selector) {
  const visible = await page.locator(selector).evaluate(element => {
    const box = element.getBoundingClientRect();
    const nav = document.querySelector("#mobileBottomNav");
    const navBox = nav && getComputedStyle(nav).display !== "none" ? nav.getBoundingClientRect() : null;
    const bottom = navBox && navBox.height > 0 && navBox.top > 0 ? Math.min(innerHeight, navBox.top) : innerHeight;
    return box.top >= 0 && box.bottom <= bottom + 1;
  });
  assert.equal(visible, true, selector + " is outside the unobscured viewport");
}

for (const viewport of viewports) {
  test(`card actions retain focus and bulk selection preserves card nodes at ${viewport.width}x${viewport.height}`, { timeout: 60000 }, async () => {
    const site = await fixture({ viewport });
    try {
      const { page } = site;
      const later = '[data-id="item-24"] .later-button';
      const more = '[data-id="item-24"] .card-more summary';
      await page.locator(more).click();
      await page.locator(later).scrollIntoViewIfNeeded();
      await page.locator(later).focus();
      await page.keyboard.press("Space");
      await page.waitForFunction(() => globalThis.__sparkboxRuntime.state.preferencesSyncStatus === "ready");
      await focused(page, more);
      assert.equal(await page.locator('[data-id="item-24"] .card-more').evaluate(menu => menu.open), false);
      assert.equal(await page.locator(later).getAttribute("aria-pressed"), "true");
      const checkbox = '[data-id="item-24"] .bulk-select input';
      await page.locator(checkbox).focus();
      await page.evaluate(() => { globalThis.refinementCard = document.querySelector('[data-id="item-24"]'); });
      await page.keyboard.press("Space");
      await focused(page, checkbox);
      assert.equal(await page.locator(checkbox).isChecked(), true);
      assert.equal(await page.evaluate(() => globalThis.refinementCard === document.querySelector('[data-id="item-24"]')), true);
      assert.match(await page.locator("#bulkSelectedCount").textContent(), /已选择 1 项/);
      await page.locator("#selectAllVisible").check();
      assert.equal(await page.locator("#linkGrid .bulk-select input:checked").count(), 48);
      assert.match(await page.locator("#bulkSelectedCount").textContent(), /已选择 120 项/);
      assert.equal(await page.evaluate(() => globalThis.refinementCard === document.querySelector('[data-id="item-24"]')), true);
      await page.locator("#clearBulkSelection").click();
      assert.equal(await page.locator("#linkGrid .bulk-select input:checked").count(), 0);
      assert.equal(await page.evaluate(() => document.activeElement !== document.body), true);
      assert.deepEqual(site.errors, []);
    } finally { await site.close(); }
  });

  test(`loading the next batch makes its focused title visible at ${viewport.width}x${viewport.height}`, { timeout: 60000 }, async () => {
    const site = await fixture({ viewport });
    try {
      const { page } = site;
      await page.locator("#loadMoreResults").evaluate(element => element.scrollIntoView({ block: "end" }));
      await page.locator("#loadMoreResults").focus();
      await page.keyboard.press("Enter");
      await focused(page, '[data-id="item-48"] .card-title');
      await unobscured(page, '[data-id="item-48"] .card-title');
      assert.equal(await page.locator("#linkGrid .link-card").count(), 96);
      assert.deepEqual(site.errors, []);
    } finally { await site.close(); }
  });

  test(`editing the last saved view preserves its scroll position and deletion focuses a neighbor at ${viewport.width}x${viewport.height}`, { timeout: 60000 }, async () => {
    const site = await fixture({ viewport, links: defaultLinks(2), views: defaultViews });
    try {
      const { page } = site;
      await page.locator("#manageFilterViewsButton").click();
      const lastRename = '[data-view-id="view-19"] .rename-view';
      await page.locator(lastRename).scrollIntoViewIfNeeded();
      const before = await page.locator("#filterViewsDialog .dialog-panel").evaluate(panel => panel.scrollTop);
      assert.ok(before > 100);
      await page.locator(lastRename).click();
      await page.locator("#actionDialogInput").fill("修改后的末尾视图");
      await page.locator("#actionDialogConfirm").click();
      await focused(page, lastRename);
      await page.waitForFunction(() => globalThis.__sparkboxRuntime.state.preferencesSyncStatus === "ready");
      const after = await page.locator("#filterViewsDialog .dialog-panel").evaluate(panel => panel.scrollTop);
      assert.ok(Math.abs(after - before) < 4, `view list jumped from ${before} to ${after}`);
      await unobscured(page, lastRename);
      assert.equal(await page.locator('[data-view-id="view-19"] h3').textContent(), "修改后的末尾视图");
      await page.locator('[data-view-id="view-19"] .delete-view').click();
      await page.locator("#actionDialogConfirm").click();
      await page.waitForFunction(() => document.activeElement?.closest('[data-view-id="view-18"]'));
      assert.equal(await page.locator('[data-view-id="view-19"]').count(), 0);
      assert.ok(await page.locator("#filterViewsDialog .dialog-panel").evaluate(panel => panel.scrollTop) > 100);
      assert.deepEqual(site.errors, []);
    } finally { await site.close(); }
  });
}

test("removing the focused unread item moves focus to its neighbor or the empty results heading", { timeout: 60000 }, async () => {
  const links = defaultLinks(2);
  const site = await fixture({ links, readingList: links.map(item => item.url) });
  try {
    const { page } = site;
    await page.locator("#searchInput").fill("is:unread");
    await page.locator('[data-id="item-0"] .card-more summary').click();
    await page.locator('[data-id="item-0"] .later-button').click();
    await page.waitForFunction(() => globalThis.__sparkboxRuntime.state.preferencesSyncStatus === "ready");
    await focused(page, '[data-id="item-1"] .card-more summary');
    assert.equal(await page.locator("#linkGrid .link-card").count(), 1);
    await page.locator('[data-id="item-1"] .card-more summary').click();
    await page.locator('[data-id="item-1"] .later-button').click();
    await page.waitForFunction(() => globalThis.__sparkboxRuntime.state.preferencesSyncStatus === "ready");
    await focused(page, "#resultsTitle");
    assert.equal(await page.locator("#linkGrid .link-card").count(), 0);
    assert.equal(await page.locator("#resultsTitle").getAttribute("tabindex"), "-1");
    assert.deepEqual(site.errors, []);
  } finally { await site.close(); }
});

test("facet counts stay consistent after query, category, tag, unread, and visibility changes", { timeout: 60000 }, async () => {
  const base = { visibility: "public", source: "remote", description: "", addedAt: "2026-11-01" };
  const links = [
    { ...base, id: "control", title: "控制资料", url: "https://example.com/control", category: "研究", tags: ["控制", "共同"] },
    { ...base, id: "tool", title: "效率工具", url: "https://example.com/tool", category: "工具", tags: ["效率", "共同"] },
    { ...base, id: "secret", title: "机密资料", url: "https://example.com/secret", category: "私密", tags: ["秘密"], visibility: "private" }
  ];
  const notes = [{ ...base, id: "note", type: "note", title: "控制笔记", content: "控制记录", category: "研究", tags: ["控制", "笔记"] }];
  const site = await fixture({ links, notes, readingList: [links[0].url] });
  try {
    const { page } = site;
    const labels = selector => page.locator(selector).allTextContents();
    assert.ok((await labels("#categoryList button")).includes("研究 2"));
    await page.locator("#searchInput").fill("控制");
    assert.deepEqual(await labels("#categoryList button"), ["全部 2", "研究 2"]);
    assert.ok((await labels("#tagList button")).includes("#控制 2"));
    await page.locator("#tagList button").filter({ hasText: /^#共同 1$/ }).click();
    assert.ok((await labels("#categoryList button")).includes("全部 1"));
    assert.ok((await labels("#tagList button")).includes("#控制 2"));
    await page.locator("#categoryList button").filter({ hasText: /^研究 1$/ }).click();
    await page.locator("#clearFilters").click();
    await page.locator("#searchInput").fill("is:unread");
    assert.deepEqual(await labels("#categoryList button"), ["全部 1", "研究 1"]);
    await page.locator("#searchInput").fill("");
    await page.locator("#visibilityFilter").selectOption("private");
    assert.deepEqual(await labels("#categoryList button"), ["全部 1", "私密 1"]);
    assert.deepEqual(await labels("#tagList button"), ["#秘密 1"]);
    await page.evaluate(() => globalThis.__sparkboxRuntime.toggleAdminMode());
    await page.waitForFunction(() => !globalThis.__sparkboxRuntime.state.adminToken && !globalThis.__sparkboxRuntime.state.loadingRemote);
    assert.equal((await labels("#categoryList button")).some(text => text.includes("私密")), false);
    assert.equal((await labels("#tagList button")).some(text => text.includes("秘密")), false);
    assert.deepEqual(site.errors, []);
  } finally { await site.close(); }
});
