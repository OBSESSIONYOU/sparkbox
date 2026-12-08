import test from "node:test";
import assert from "node:assert/strict";
import { createServer } from "node:http";
import { readFile, mkdir, writeFile } from "node:fs/promises";
import { extname, resolve, sep } from "node:path";
import { fileURLToPath } from "node:url";
import { closeServer, launchChromium } from "./helpers/chromium.mjs";

const root = process.env.SPARKBOX_TEST_ROOT
  ? resolve(process.env.SPARKBOX_TEST_ROOT)
  : resolve(fileURLToPath(new URL(process.env.SPARKBOX_TEST_DIST === "1" ? "../dist/" : "../", import.meta.url)));
const artifacts = resolve(process.env.SPARKBOX_TEST_ARTIFACTS || "artifacts/optimization-20261103/filters");
const viewports = [{ width: 1440, height: 1000 }, { width: 390, height: 844 }, { width: 320, height: 740 }, { width: 844, height: 390 }];
const views = [{ id: "research", name: "研究资料视图", query: "研究", category: "全部", tag: "", sort: "favorite", useCase: "", visibilityFilter: "all", savedAt: "2026-11-03" }];
const common = { visibility: "private", source: "remote", favorite: false, description: "仅用于本地合成交互检查。", addedAt: "2026-11-03" };
const links = [
  { ...common, id: "a", title: "研究资料 A", url: "https://example.com/research-a", category: "研究", tags: ["研究标签"], note: "合成笔记" },
  { ...common, id: "b", title: "研究资料 B：这是一个较长的收藏标题，用于检查换行与卡片高度", url: "https://example.com/research-b", category: "研究", tags: ["研究标签", "JavaScript", "TypeScript", "AI应用", "very-long-tag-name-for-responsive-audit"] },
  { ...common, id: "c", title: "工具入口 C", url: "https://example.com/tools-c", category: "工具", tags: ["工具标签"] },
  { ...common, id: "d", title: "工具入口 D", url: "https://example.com/tools-d", category: "工具", tags: ["工具标签"] }
];

async function fixture(viewport) {
  let preferences = { readingList: [], savedFilterViews: structuredClone(views) }, version = 1;
  const requests = [], errors = [];
  const server = createServer(async (request, response) => {
    const path = new URL(request.url, "http://127.0.0.1").pathname;
    if (path.startsWith("/api/")) {
      const chunks = [];
      for await (const chunk of request) chunks.push(chunk);
      const raw = Buffer.concat(chunks).toString("utf8"), body = raw ? JSON.parse(raw) : null;
      requests.push({ path, method: request.method, body });
      if (path === "/api/admin/preferences" && request.method === "PATCH") { preferences = body.preferences; version++; }
      const data = path === "/api/links" ? { links }
        : path === "/api/notes" ? { notes: [] }
          : path === "/api/admin/preferences" ? { preferences, version }
            : { authenticated: false, secrets: [] };
      response.writeHead(200, { "Content-Type": "application/json", "Cache-Control": "no-store" });
      response.end(JSON.stringify(data));
      return;
    }
    try {
      const file = resolve(root, path === "/" ? "index.html" : path.slice(1));
      if (!file.startsWith(root + sep)) throw new Error("Outside local test root");
      response.setHeader("Content-Type", ({ ".html": "text/html", ".js": "text/javascript", ".css": "text/css", ".svg": "image/svg+xml" })[extname(file)] || "application/octet-stream");
      response.end(await readFile(file));
    } catch { response.writeHead(404); response.end(); }
  });
  await new Promise(done => server.listen(0, "127.0.0.1", done));
  let browser;
  try {
    const origin = "http://127.0.0.1:" + server.address().port;
    browser = await launchChromium({ args: ["--explicitly-allowed-ports=" + server.address().port] });
    const context = await browser.newContext({ viewport, serviceWorkers: "block", isMobile: viewport.width < 700, hasTouch: viewport.width < 700 });
    await context.route("**/*", route => new URL(route.request().url()).origin === origin ? route.continue() : route.abort());
    await context.addInitScript(() => sessionStorage.setItem("ai-links.admin-token.v1", "synthetic-local-filter-test"));
    const page = await context.newPage(), failedResources = [];
    page.setDefaultTimeout(5000);
    page.on("pageerror", error => errors.push(error.message));
    page.on("response", response => { if (response.status() >= 400) failedResources.push({ path: new URL(response.url()).pathname, status: response.status() }); });
    await page.goto(origin);
    try {
      await page.waitForFunction(() => globalThis.__sparkboxRuntime?.state.preferencesSyncStatus === "ready" && globalThis.__sparkboxRuntime.state.remoteLinks.length === 4 && !globalThis.__sparkboxRuntime.state.loadingRemote);
    } catch (error) {
      error.message += "\nLocal fixture diagnostics: " + JSON.stringify({ root, errors, failedResources });
      throw error;
    }
    await mkdir(artifacts, { recursive: true });
    return { page, requests, errors, async close() { await browser.close(); await closeServer(server); } };
  } catch (error) {
    await browser?.close();
    await closeServer(server);
    throw error;
  }
}

const selectedIds = page => page.evaluate(() => Array.from(globalThis.__sparkboxRuntime.state.selectedItems).sort());
const menu = (page, id) => page.locator(`[data-id="${id}"] .card-more`);
const activate = (page, selector, viewport) => viewport.width < 700 ? page.locator(selector).tap() : page.locator(selector).click();
const selectedView = page => page.locator("#savedViewSelect").inputValue();
async function assertCustomView(page) {
  assert.equal(await selectedView(page), "", "changed filters must clear the saved view selection");
  assert.match(await page.locator("#savedViewSelect option:checked").textContent(), /自定义/);
}

for (const viewport of viewports) {
  const suffix = `${viewport.width}x${viewport.height}`;
  test(`hidden selections are explained and clearable after search/category/tag changes at ${suffix}`, { timeout: 60000 }, async () => {
    const site = await fixture(viewport);
    try {
      const { page } = site;
      const paths = [
        async () => { await page.locator("#searchInput").fill("研究"); await page.locator("#selectAllVisible").check(); await page.locator("#searchInput").fill("工具"); },
        async () => { await activate(page, '#categoryList [data-filter-value="研究"]', viewport); await page.locator("#selectAllVisible").check(); await activate(page, '#categoryList [data-filter-value="全部"]', viewport); await activate(page, '#categoryList [data-filter-value="工具"]', viewport); },
        async () => { await activate(page, '#tagList [data-filter-value="研究标签"]', viewport); await page.locator("#selectAllVisible").check(); await activate(page, '#tagList [data-filter-value="研究标签"]', viewport); await activate(page, '#tagList [data-filter-value="工具标签"]', viewport); }
      ];
      for (let i = 0; i < paths.length; i++) {
        if (i) await activate(page, "#clearFilters", viewport);
        await paths[i]();
        assert.deepEqual(await selectedIds(page), ["link:a", "link:b"], "cross-filter selection is retained");
        assert.equal(await page.locator("#linkGrid .bulk-select input:checked").count(), 0);
        const summary = await page.locator("#bulkSelectedCount").textContent();
        if (!i) {
          await page.locator("#bulkBar").scrollIntoViewIfNeeded();
          await page.screenshot({ path: resolve(artifacts, `hidden-selection-${suffix}.png`) });
          await writeFile(resolve(artifacts, `selection-${suffix}.json`), JSON.stringify({ root, summary, ids: await selectedIds(page) }, null, 2));
        }
        assert.match(summary, /已选择 2 项.*其中 2 项不在当前筛选中/, "summary must explain records outside the current filters");
        if (!i) {
          await page.locator("#searchInput").fill("research-a");
          assert.equal(await page.locator("#linkGrid .bulk-select input:checked").count(), 1);
          assert.match(await page.locator("#bulkSelectedCount").textContent(), /已选择 2 项.*其中 1 项不在当前筛选中/);
          await page.locator("#searchInput").fill("");
          assert.equal(await page.locator("#linkGrid .bulk-select input:checked").count(), 2);
          assert.equal(await page.locator("#bulkSelectedCount").textContent(), "已选择 2 项");
        }
        await activate(page, "#clearBulkSelection", viewport);
        assert.deepEqual(await selectedIds(page), []);
        assert.match(await page.locator("#bulkSelectedCount").textContent(), /^已选择 0 项$/);
        assert.equal(await page.locator("#bulkSetPrivate").isDisabled(), true);
      }
      assert.deepEqual(site.errors, []);
    } finally { await site.close(); }
  });

  test(`saved view indicator follows changed query/category/tag/sort and reapplies correctly at ${suffix}`, { timeout: 60000 }, async () => {
    const site = await fixture(viewport);
    try {
      const { page } = site;
      const changes = [
        () => page.locator("#searchInput").fill("工具"),
        () => activate(page, '#categoryList [data-filter-value="研究"]', viewport),
        () => activate(page, '#tagList [data-filter-value="研究标签"]', viewport),
        () => page.locator("#sortSelect").selectOption("title"),
        () => page.locator("#visibilityFilter").selectOption("private")
      ];
      for (const change of changes) {
        await page.locator("#savedViewSelect").selectOption("research");
        assert.equal(await selectedView(page), "research");
        await change();
        await assertCustomView(page);
        await page.evaluate(() => globalThis.__sparkboxRuntime.renderSavedFilterViews());
        await assertCustomView(page);
      }
      await page.locator("#savedViewSelect").selectOption("research");
      assert.equal(await page.locator("#searchInput").inputValue(), "研究");
      assert.equal(await selectedView(page), "research");
      assert.equal(await page.locator("#sortSelect").inputValue(), "favorite");
      await activate(page, "#clearFilters", viewport);
      assert.equal(await selectedView(page), "");
      assert.equal(await page.locator("#savedViewSelect option:checked").textContent(), "选择视图");
      await page.locator("#searchInput").fill("工具");
      await page.locator("#savedViewSelect").scrollIntoViewIfNeeded();
      await page.screenshot({ path: resolve(artifacts, `custom-view-${suffix}.png`) });
      assert.equal(site.requests.filter(request => request.method !== "GET").length, 0, "changing filters must not overwrite saved views");
      assert.deepEqual(site.errors, []);
    } finally { await site.close(); }
  });

  test(`an open neighbor menu does not swallow edit, and dismissals still work at ${suffix}`, { timeout: 60000 }, async () => {
    const site = await fixture(viewport);
    try {
      const { page } = site;
      await activate(page, '[data-id="b"] .card-more summary', viewport);
      await page.locator('[data-id="a"] .edit-button').scrollIntoViewIfNeeded();
      const before = await page.locator('[data-id="a"] .edit-button').boundingBox();
      await activate(page, '[data-id="a"] .edit-button', viewport);
      const afterFirstClick = await page.locator("#linkDialog").evaluate(dialog => dialog.open);
      await writeFile(resolve(artifacts, `menu-${suffix}.json`), JSON.stringify({ root, viewport, before, afterFirstClick, menuOpen: await menu(page, "b").evaluate(element => element.open) }, null, 2));
      await page.screenshot({ path: resolve(artifacts, `menu-first-click-${suffix}.png`) });
      assert.equal(afterFirstClick, true, "first click/tap on edit must open its dialog even with a neighbor menu open");
      await activate(page, "#closeDialog", viewport);
      await activate(page, '[data-id="b"] .card-more summary', viewport);
      await page.locator('[data-id="b"] .card-more summary').focus();
      await page.keyboard.press("Escape");
      assert.equal(await menu(page, "b").evaluate(element => element.open), false);
      assert.equal(await page.locator('[data-id="b"] .card-more summary').evaluate(element => document.activeElement === element), true);
      await activate(page, '[data-id="b"] .card-more summary', viewport);
      await activate(page, "h1", viewport);
      assert.equal(await menu(page, "b").evaluate(element => element.open), false, "outside click/tap closes the menu");
      await activate(page, '[data-id="b"] .card-more summary', viewport);
      await activate(page, '[data-id="b"] .later-button', viewport);
      assert.equal(await menu(page, "b").evaluate(element => element.open), false);
      assert.equal(await page.locator('[data-id="b"] .later-button').getAttribute("aria-pressed"), "true");
      await activate(page, '[data-id="b"] .card-more summary', viewport);
      await activate(page, '[data-id="a"] .card-more summary', viewport);
      assert.equal(await menu(page, "a").evaluate(element => element.open), true);
      assert.equal(await menu(page, "b").evaluate(element => element.open), false);
      assert.deepEqual(site.errors, []);
    } finally { await site.close(); }
  });
}
