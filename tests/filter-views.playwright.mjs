import test from "node:test";
import assert from "node:assert/strict";
import { createServer } from "node:http";
import { readFile } from "node:fs/promises";
import { extname } from "node:path";
import { closeServer, launchChromium } from "./helpers/chromium.mjs";

const root = new URL(process.env.SPARKBOX_TEST_DIST === "1" ? "../dist/" : "../", import.meta.url);
const viewsKey = "sparkbox.saved-filter-views.v1";
const makeView = (id, name, query = "") => ({ id, name, query, category: "全部", tag: "", sort: "favorite", useCase: "", visibilityFilter: "all", savedAt: "2026-10-26T00:00:00.000Z" });
const seedViews = [makeView("research", "研究资料", "研究"), makeView("tools", "工具入口", "工具")];
const link = { id: "fixture-link", title: "研究资料", url: "https://example.com/research", category: "学习", tags: ["研究"], description: "合成浏览器测试资料", note: "", visibility: "public", source: "remote" };
const note = { id: "fixture-note", title: "研究笔记", category: "学习", tags: ["研究"], content: "合成笔记内容", type: "note", visibility: "public", source: "remote" };

async function fixture({ admin = false, views = seedViews, visitorViews = seedViews } = {}) {
  const requests = [], errors = [];
  const state = { preferences: { readingList: [], savedFilterViews: structuredClone(views) }, version: 1 };
  const server = createServer(async (request, response) => {
    const path = new URL(request.url, "http://127.0.0.1").pathname;
    if (path.startsWith("/api/")) {
      const chunks = [];
      for await (const chunk of request) chunks.push(chunk);
      const raw = Buffer.concat(chunks).toString("utf8");
      const body = raw ? JSON.parse(raw) : null;
      requests.push({ path, method: request.method, body });
      let status = 200, data;
      if (path === "/api/admin/preferences") {
        if (request.method === "PATCH") {
          if (body.version !== state.version) { status = 409; data = { error: "synthetic version conflict" }; }
          else { state.preferences = body.preferences; state.version += 1; }
        }
        data ||= { preferences: state.preferences, version: state.version };
      } else if (path === "/api/admin/session") data = { authenticated: false };
      else if (request.method !== "GET") { status = 405; data = { error: "No collection writes permitted in this fixture" }; }
      else if (path === "/api/links") data = { links: [link] };
      else if (path === "/api/notes") data = { notes: [note] };
      else data = { secrets: [] };
      response.writeHead(status, { "Content-Type": "application/json", "Cache-Control": "no-store" });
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
  let browser;
  try {
    browser = await launchChromium({ args: ["--explicitly-allowed-ports=" + server.address().port] });
    const context = await browser.newContext({ viewport: { width: 1440, height: 1000 }, serviceWorkers: "block" });
    const origin = "http://127.0.0.1:" + server.address().port;
    await context.route("**/*", (route) => new URL(route.request().url()).origin === origin ? route.continue() : route.abort());
    await context.addInitScript(({ admin, visitorViews, key }) => {
      if (admin) sessionStorage.setItem("ai-links.admin-token.v1", "synthetic-filter-view-fixture");
      // Seed once so reloads also verify persisted visitor edits.
      if (localStorage.getItem(key) === null) localStorage.setItem(key, JSON.stringify(visitorViews));
    }, { admin, visitorViews, key: viewsKey });
    const page = await context.newPage();
    page.setDefaultTimeout(5000);
    page.on("pageerror", (error) => errors.push(error.message));
    const ready = async () => {
      await page.waitForFunction(() => globalThis.__sparkboxRuntime && !globalThis.__sparkboxRuntime.state.loadingRemote && globalThis.__sparkboxRuntime.state.remoteLinks.length === 1);
      if (admin) await page.waitForFunction(() => globalThis.__sparkboxRuntime.state.preferencesSyncStatus === "ready");
    };
    await page.goto(origin);
    await ready();
    return { page, requests, errors, state, ready, async close() { await browser.close(); await closeServer(server); } };
  } catch (error) {
    await browser?.close();
    await closeServer(server);
    throw error;
  }
}

const row = (page, id) => page.locator(`#filterViewsList [data-view-id="${id}"]`);
const readViews = (page) => page.evaluate(() => globalThis.__sparkboxRuntime.state.savedFilterViews);
const preferenceWrites = (site) => site.requests.filter((request) => request.path === "/api/admin/preferences" && request.method === "PATCH");
async function confirm(page, value) {
  if (value !== undefined) await page.locator("#actionDialogInput").fill(value);
  await page.locator("#actionDialogConfirm").click();
}
async function manager(page) {
  await page.locator("#manageFilterViewsButton").click();
  await page.locator("#filterViewsDialog").waitFor({ state: "visible" });
}

test("a first saved view is available immediately and manager dismissal returns keyboard focus", async () => {
  const site = await fixture({ visitorViews: [] });
  try {
    const { page } = site;
    assert.equal(await page.locator("#manageFilterViewsButton").isDisabled(), true);
    await page.locator("#searchInput").fill("type:note 研究");
    await page.locator("#sortSelect").selectOption("title");
    await page.locator("#saveFilterViewButton").click();
    await confirm(page, "研究笔记视图");
    const views = await readViews(page);
    assert.equal(views.length, 1);
    assert.equal(views[0].name, "研究笔记视图");
    assert.equal(views[0].query, "type:note 研究");
    assert.equal(views[0].sort, "title");
    assert.equal(await page.locator("#savedViewSelect").inputValue(), views[0].id);
    await page.locator("#searchInput").fill("");
    await page.locator("#savedViewSelect").selectOption("");
    await page.locator("#savedViewSelect").selectOption(views[0].id);
    assert.equal(await page.locator("#searchInput").inputValue(), "type:note 研究");
    await manager(page);
    await page.keyboard.press("Escape");
    await page.waitForFunction(() => document.activeElement === document.querySelector("#manageFilterViewsButton"));
    assert.equal(await page.locator("#filterViewsDialog").evaluate((dialog) => dialog.open), false);
    await manager(page);
    await row(page, views[0].id).locator(".delete-view").click();
    await confirm(page);
    assert.equal(await page.locator("#manageFilterViewsButton").isDisabled(), true);
    assert.match(await page.locator("#filterViewsList").textContent(), /还没有常用视图/);
    assert.deepEqual(site.errors, []);
  } finally { await site.close(); }
});

test("saved views preserve the reading-list filter and replace the previous filter state", async () => {
  const site = await fixture();
  try {
    const { page } = site;
    await page.locator('[data-id="fixture-link"] .card-more summary').click();
    await page.locator('[data-id="fixture-link"] .later-button').click();
    await page.locator(".topbar-more > summary").click();
    await page.locator("#readingListFilterButton").click();
    await page.locator("#saveFilterViewButton").click();
    await confirm(page, "稍后研究");
    const saved = (await readViews(page)).find((view) => view.name === "稍后研究");
    assert.equal(saved.query, "is:unread");
    await page.locator("#savedViewSelect").selectOption("research");
    assert.equal(await page.locator("#readingListFilterButton").getAttribute("aria-pressed"), "false");
    assert.equal(await page.locator("#linkGrid .link-card").count(), 2);
    await page.locator("#savedViewSelect").selectOption(saved.id);
    assert.deepEqual(await page.locator("#linkGrid .link-card").evaluateAll((cards) => cards.map((card) => card.dataset.id)), [link.id]);
    assert.deepEqual(site.errors, []);
  } finally { await site.close(); }
});

test("saved views can be renamed, reject duplicate names, and persist with stable IDs", async () => {
  const site = await fixture();
  try {
    const { page } = site;
    await manager(page);
    await row(page, "research").locator(".rename-view").click();
    await confirm(page, "我的研究");
    assert.equal(await row(page, "research").locator("h3").textContent(), "我的研究");
    await row(page, "research").locator(".rename-view").click();
    await confirm(page, "工具入口");
    assert.match(await page.locator("#toast").textContent(), /同名视图/);
    assert.equal(await row(page, "research").locator("h3").textContent(), "我的研究");
    await page.locator("#closeFilterViewsDialog").click();
    await page.reload();
    await site.ready();
    assert.deepEqual((await readViews(page)).map(({ id, name, query }) => ({ id, name, query })), [
      { id: "research", name: "我的研究", query: "研究" }, { id: "tools", name: "工具入口", query: "工具" }
    ]);
    assert.equal(preferenceWrites(site).length, 0);
    assert.deepEqual(site.errors, []);
  } finally { await site.close(); }
});

test("updating a saved view captures current filters and deleting it leaves links and notes intact", async () => {
  const site = await fixture({ admin: true });
  try {
    const { page } = site;
    await page.locator("#searchInput").fill("type:note 研究");
    await page.locator("#sortSelect").selectOption("newest");
    await manager(page);
    await row(page, "research").locator(".update-view").click();
    await confirm(page);
    await page.waitForFunction(() => globalThis.__sparkboxRuntime.state.preferencesSyncStatus === "ready");
    const updated = (await readViews(page)).find((view) => view.id === "research");
    assert.equal(updated.query, "type:note 研究");
    assert.equal(updated.sort, "newest");
    assert.equal(updated.name, "研究资料");
    await page.locator("#closeFilterViewsDialog").click();
    await page.locator("#searchInput").fill("");
    await page.locator("#savedViewSelect").selectOption("research");
    assert.equal(await page.locator("#searchInput").inputValue(), "type:note 研究");
    assert.equal(await page.locator("#sortSelect").inputValue(), "newest");
    assert.deepEqual(await page.locator("#linkGrid .link-card").evaluateAll((cards) => cards.map((card) => card.dataset.id)), [note.id]);
    await manager(page);
    await row(page, "research").locator(".delete-view").click();
    await confirm(page);
    await page.waitForFunction(() => globalThis.__sparkboxRuntime.state.preferencesSyncStatus === "ready");
    assert.deepEqual((await readViews(page)).map((view) => view.id), ["tools"]);
    assert.deepEqual(site.state.preferences.savedFilterViews.map((view) => view.id), ["tools"]);
    const collection = await page.evaluate(() => ({ links: globalThis.__sparkboxRuntime.state.remoteLinks.map((item) => item.id), notes: globalThis.__sparkboxRuntime.state.notes.map((item) => item.id) }));
    assert.deepEqual(collection, { links: [link.id], notes: [note.id] });
    assert.equal(site.requests.filter((request) => request.method !== "GET" && /^\/api\/(links|notes|organize)/.test(request.path)).length, 0);
    assert.deepEqual(site.errors, []);
  } finally { await site.close(); }
});

test("saving at the 20-view limit preserves all views and same-name replacement requires confirmation", async () => {
  const full = Array.from({ length: 20 }, (_, index) => makeView("view-" + index, "视图 " + index, "原查询 " + index));
  const site = await fixture({ visitorViews: full });
  try {
    const { page } = site;
    await page.locator("#searchInput").fill("新查询");
    await page.locator("#saveFilterViewButton").click();
    await confirm(page, "第 21 个视图");
    assert.match(await page.locator("#toast").textContent(), /最多保存 20/);
    assert.deepEqual(await readViews(page), full);
    await page.locator("#saveFilterViewButton").click();
    await confirm(page, "视图 0");
    await page.locator("#actionDialogCancel").click();
    assert.deepEqual(await readViews(page), full);
    await page.locator("#saveFilterViewButton").click();
    await confirm(page, "视图 0");
    assert.equal(await page.locator("#actionDialogTitle").textContent(), "更新同名视图？");
    await confirm(page);
    const after = await readViews(page);
    assert.equal(after.length, 20);
    assert.equal(after.find((view) => view.id === "view-0").query, "新查询");
    assert.deepEqual(after.filter((view) => view.id !== "view-0"), full.slice(1));
    assert.deepEqual(site.errors, []);
  } finally { await site.close(); }
});

test("administrator view edits sync separately from visitor views and logout restores local preferences", async () => {
  const visitor = [makeView("visitor", "访客本机视图", "本机")];
  const site = await fixture({ admin: true, visitorViews: visitor });
  try {
    const { page } = site;
    assert.deepEqual((await readViews(page)).map((view) => view.id), ["research", "tools"]);
    await manager(page);
    await row(page, "research").locator(".rename-view").click();
    await confirm(page, "管理员研究");
    await page.waitForFunction(() => globalThis.__sparkboxRuntime.state.preferencesSyncStatus === "ready");
    assert.equal(site.state.preferences.savedFilterViews.find((view) => view.id === "research").name, "管理员研究");
    assert.deepEqual(await page.evaluate((key) => JSON.parse(localStorage.getItem(key)), viewsKey), visitor);
    await page.evaluate(() => globalThis.__sparkboxRuntime.toggleAdminMode());
    await page.waitForFunction(() => !globalThis.__sparkboxRuntime.state.adminToken && !globalThis.__sparkboxRuntime.state.loadingRemote);
    assert.deepEqual(await readViews(page), visitor);
    await manager(page);
    await row(page, "visitor").locator(".rename-view").click();
    const beforeWrites = preferenceWrites(site).length;
    await confirm(page, "访客新名称");
    assert.equal(preferenceWrites(site).length, beforeWrites);
    assert.equal((await readViews(page))[0].name, "访客新名称");
    assert.deepEqual(site.errors, []);
  } finally { await site.close(); }
});

for (const action of ["rename", "update", "delete", "save"]) test(`pending ${action} confirmation cannot carry administrator views into the logged-out visitor`, async () => {
  const visitor = [makeView("visitor", "访客视图")];
  const site = await fixture({ admin: true, visitorViews: visitor });
  try {
    const { page } = site;
    if (action === "save") await page.locator("#saveFilterViewButton").click();
    else { await manager(page); await row(page, "research").locator(`.${action}-view`).click(); }
    if (["rename", "save"].includes(action)) await page.locator("#actionDialogInput").fill("不应保存的管理员视图");
    await page.evaluate(() => globalThis.__sparkboxRuntime.toggleAdminMode());
    await page.waitForFunction(() => !globalThis.__sparkboxRuntime.state.adminToken && !globalThis.__sparkboxRuntime.state.loadingRemote);
    if (await page.locator("#actionDialog").evaluate((dialog) => dialog.open)) await confirm(page);
    assert.deepEqual(await readViews(page), visitor);
    assert.deepEqual(await page.evaluate((key) => JSON.parse(localStorage.getItem(key)), viewsKey), visitor);
    assert.equal(preferenceWrites(site).length, 0);
    assert.equal(await page.locator("#filterViewsDialog").evaluate((dialog) => dialog.open), false);
    assert.deepEqual(site.errors, []);
  } finally { await site.close(); }
});

for (const action of ["rename", "update", "delete", "same-name-save"]) test(`pending ${action} does not overwrite a view changed by synchronization`, async () => {
  const site = await fixture();
  try {
    const { page } = site;
    if (action === "same-name-save") {
      await page.locator("#saveFilterViewButton").click();
      await confirm(page, "研究资料");
      await page.locator("#actionDialogTitle").filter({ hasText: "更新同名视图？" }).waitFor();
    } else {
      await manager(page);
      await row(page, "research").locator(`.${action}-view`).click();
      if (action === "rename") await page.locator("#actionDialogInput").fill("旧窗口的修改");
    }
    // Simulate an incoming cloud preference refresh while the confirmation is open.
    await page.evaluate(() => {
      const runtime = globalThis.__sparkboxRuntime;
      runtime.state.savedFilterViews = runtime.state.savedFilterViews.map((view) => view.id === "research" ? { ...view, name: "另一设备修改", query: "同步后的查询" } : view);
      runtime.renderSavedFilterViews();
    });
    await confirm(page);
    const actual = (await readViews(page)).find((view) => view.id === "research");
    assert.equal(actual.name, "另一设备修改");
    assert.equal(actual.query, "同步后的查询");
    assert.match(await page.locator("#toast").textContent(), /同步中变化/);
    assert.deepEqual(site.errors, []);
  } finally { await site.close(); }
});

test("a view removed during same-name confirmation is not resurrected", async () => {
  const site = await fixture();
  try {
    const { page } = site;
    await page.locator("#saveFilterViewButton").click();
    await confirm(page, "研究资料");
    await page.locator("#actionDialogTitle").filter({ hasText: "更新同名视图？" }).waitFor();
    await page.evaluate(() => {
      const runtime = globalThis.__sparkboxRuntime;
      runtime.state.savedFilterViews = runtime.state.savedFilterViews.filter((view) => view.id !== "research");
      runtime.renderSavedFilterViews();
    });
    await confirm(page);
    assert.deepEqual((await readViews(page)).map((view) => view.id), ["tools"]);
    assert.deepEqual(site.errors, []);
  } finally { await site.close(); }
});
