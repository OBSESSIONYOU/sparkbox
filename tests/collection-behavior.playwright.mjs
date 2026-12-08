import test from "node:test";
import assert from "node:assert/strict";
import { createServer } from "node:http";
import { readFile } from "node:fs/promises";
import { extname, join } from "node:path";
import { closeServer, launchChromium } from "./helpers/chromium.mjs";

const root = new URL(process.env.SPARKBOX_TEST_DIST === "1" ? "../dist/" : "../", import.meta.url);
const baseLink = { id: "azure", title: "Azure Portal", url: "https://portal.azure.com/", category: "云服务", tags: ["Azure", "管理"], description: "Cloud dashboard", note: "", visibility: "public", source: "remote" };
async function fixture(options = {}) {
  const requests = [];
  const server = createServer(async (request, response) => {
    const url = new URL(request.url, "http://127.0.0.1");
    const cookieHeader = String(request.headers.cookie || "");
    if (url.pathname.startsWith("/api/")) requests.push({ path: url.pathname, method: request.method, hasStaleCookie: cookieHeader.includes("sparkbox_admin.v1=stale") });
    if (options.staleSessionCookie && (url.pathname === "/api/links" || url.pathname === "/api/notes") && cookieHeader.includes("sparkbox_admin.v1=stale")) {
      response.statusCode = 401;
      response.setHeader("content-type", "application/json");
      response.end(JSON.stringify({ error: "管理员口令不正确或未提供。" }));
      return;
    }
    if (options.staleSessionCookie && url.pathname === "/api/admin/session" && request.method === "DELETE") {
      response.setHeader("set-cookie", "sparkbox_admin.v1=; Path=/; Max-Age=0; HttpOnly; SameSite=Lax");
      response.setHeader("content-type", "application/json");
      response.end(JSON.stringify({ authenticated: false }));
      return;
    }
    const data = url.pathname === "/api/links" ? { links: [baseLink, { ...baseLink, id: "other", title: "控制台", url: "https://other.test/", category: "工具", tags: [], description: "Azure dashboard" }] } : url.pathname === "/api/notes" ? { notes: [] } : url.pathname === "/api/admin/session" ? { authenticated: false } : url.pathname === "/api/admin/preferences" ? { preferences: { readingList: [baseLink.url], savedFilterViews: [{ id: "private-view", name: "私有视图", query: "private" }] }, version: 1 } : null;
    if (data) { response.setHeader("content-type", "application/json"); response.end(JSON.stringify(data)); return; }
    try {
      const path = new URL(url.pathname === "/" ? "index.html" : url.pathname.slice(1), root);
      response.setHeader("content-type", { ".js": "text/javascript", ".html": "text/html", ".css": "text/css", ".svg": "image/svg+xml" }[extname(path.pathname)] || "application/octet-stream");
      response.end(await readFile(path));
    } catch { response.statusCode = 404; response.end(); }
  });
  await new Promise((resolve) => server.listen(0, "127.0.0.1", resolve));
  const browser = await launchChromium({ args: [`--explicitly-allowed-ports=${server.address().port}`] });
  const context = await browser.newContext({ viewport: { width: 1440, height: 1000 }, serviceWorkers: "block" });
  if (options.staleSessionCookie) {
    await context.addCookies([{ name: "sparkbox_admin.v1", value: "stale", url: `http://127.0.0.1:${server.address().port}/`, httpOnly: true, sameSite: "Lax" }]);
  }
  if (options.admin) await context.addInitScript(() => {
    sessionStorage.setItem("ai-links.admin-token.v1", "test-token");
    localStorage.setItem("sparkbox.reading-list.v1", JSON.stringify(["https://visitor.test/"]));
    localStorage.setItem("sparkbox.saved-filter-views.v1", JSON.stringify([{ id: "visitor", name: "访客视图", query: "visitor" }]));
  });
  const page = await context.newPage();
  const errors = [];
  page.on("pageerror", (error) => errors.push(error.message));
  await page.goto(`http://127.0.0.1:${server.address().port}/`);
  await page.waitForFunction(() => globalThis.__sparkboxRuntime?.state.remoteLinks.length === 2);
  return { page, errors, requests, close: async () => { await browser.close(); await closeServer(server); } };
}

async function waitForDialogReady(page, selector) {
  const dialog = page.locator(selector);
  await dialog.waitFor({ state: "visible" });
  const deadline = Date.now() + 600;
  let previous = null;
  while (Date.now() < deadline) {
    const box = await dialog.boundingBox();
    if (
      box && previous &&
      Math.abs(box.x - previous.x) < 0.5 &&
      Math.abs(box.y - previous.y) < 0.5 &&
      Math.abs(box.width - previous.width) < 0.5 &&
      Math.abs(box.height - previous.height) < 0.5
    ) {
      return;
    }
    previous = box;
    await page.waitForTimeout(40);
  }
}

async function measureField(field) {
  await field.scrollIntoViewIfNeeded();
  return field.evaluate((node) => {
    const rect = node.getBoundingClientRect();
    const style = getComputedStyle(node);
    const paddingLeft = Number.parseFloat(style.paddingLeft) || 0;
    const paddingRight = Number.parseFloat(style.paddingRight) || 0;
    const paddingTop = Number.parseFloat(style.paddingTop) || 0;
    const borderLeft = Number.parseFloat(style.borderLeftWidth) || 0;
    const borderTop = Number.parseFloat(style.borderTopWidth) || 0;
    const fontSize = Number.parseFloat(style.fontSize) || 15;
    const lineHeight = Number.parseFloat(style.lineHeight) || fontSize * 1.4;
    return {
      x: rect.x,
      y: rect.y,
      width: rect.width,
      height: rect.height,
      paddingLeft,
      paddingRight,
      paddingTop,
      borderLeft,
      borderTop,
      lineHeight,
      multiline: node.tagName === "TEXTAREA"
    };
  });
}

async function dragSelectField(page, field, dialogSelector, end) {
  const metrics = await measureField(field);
  const dialogBox = await page.locator(dialogSelector).boundingBox();
  const startX = metrics.x + metrics.width - Math.max(metrics.paddingRight, 12);
  const y = metrics.multiline
    ? metrics.y + metrics.borderTop + metrics.paddingTop + metrics.lineHeight / 2
    : metrics.y + metrics.height / 2;
  const endX = end === "backdrop"
    ? dialogBox.x - 24
    : end === "label"
      ? dialogBox.x + Math.max(4, Math.floor((metrics.x - dialogBox.x) / 2))
      : metrics.x + metrics.borderLeft + Math.min(4, Math.max(1, metrics.paddingLeft / 3));
  await page.mouse.move(startX, y);
  await page.mouse.down();
  await page.mouse.move(startX - 4, y);
  await page.mouse.move(endX, y, { steps: 12 });
  await page.mouse.up();
}

test("link title supports mouse selection, deletion and replacement without closing the editor", { timeout: 60000 }, async () => {
  const site = await fixture({ admin: true });
  try {
    const { page } = site;
    await page.locator("#topbarMoreMenu summary").click();
    await page.locator("#openAddDialog").click();
    await waitForDialogReady(page, "#linkDialog");
    const title = page.locator('#linkForm [name="title"]');
    await page.locator('#linkForm [name="url"]').fill("https://example.com/article");
    for (const end of ["inside", "label", "backdrop"]) {
      await title.fill("测试标题");
      await dragSelectField(page, title, "#linkDialog", end);
      assert.equal(await page.locator("#linkDialog").evaluate((node) => node.open), true, end + " drag closed the editor");
      const selection = await title.evaluate((node) => node.value.slice(node.selectionStart, node.selectionEnd));
      assert.equal(selection, "测试标题", end + " drag lost selection");
      await page.keyboard.press("Backspace");
      assert.equal(await title.inputValue(), "", end + " delete");
      await page.keyboard.insertText("重新填写");
      assert.equal(await title.inputValue(), "重新填写", end + " replace");
    }
    await title.fill("SparkBox");
    const titleMetrics = await measureField(title);
    await title.dblclick({
      position: {
        x: Math.round(titleMetrics.borderLeft + titleMetrics.paddingLeft + 12),
        y: Math.round(titleMetrics.height / 2)
      }
    });
    assert.equal(await title.evaluate((node) => node.value.slice(node.selectionStart, node.selectionEnd)), "SparkBox");
    await page.keyboard.insertText("直接替换");
    assert.equal(await title.inputValue(), "直接替换");
    await title.press("ControlOrMeta+a");
    await title.press("Delete");
    assert.equal(await title.inputValue(), "");
    const dialogBox = await page.locator("#linkDialog").boundingBox();
    await page.mouse.click(dialogBox.x - 15, dialogBox.y + 100);
    assert.equal(await page.locator("#linkDialog").evaluate((node) => node.open), false, "a genuine backdrop click still closes");

    await page.locator('[data-id="azure"] .edit-button').click();
    await waitForDialogReady(page, "#linkDialog");
    await title.fill("Azure");
    await dragSelectField(page, title, "#linkDialog", "backdrop");
    await page.keyboard.insertText("编辑新标题");
    assert.equal(await page.locator("#linkDialog").evaluate((node) => node.open), true);
    assert.equal(await title.inputValue(), "编辑新标题");
    await page.locator('#linkForm [name="url"]').fill("https://example.com/edited");
    assert.equal(await title.inputValue(), "编辑新标题", "URL input preserves a manual title");
    await page.keyboard.press("Escape");

    await page.locator("#heroNoteButton").click();
    await waitForDialogReady(page, "#noteDialog");
    const noteText = page.locator('#noteForm [name="content"]');
    await noteText.fill("测试正文");
    await dragSelectField(page, noteText, "#noteDialog", "backdrop");
    assert.equal(await page.locator("#noteDialog").evaluate((node) => node.open), true);
    assert.equal(await noteText.evaluate((node) => node.value.slice(node.selectionStart, node.selectionEnd)), "测试正文");
    await page.keyboard.press("Backspace");
    assert.equal(await noteText.inputValue(), "");
    assert.deepEqual(site.errors, []);
  } finally { await site.close(); }
});

test("collection search combines terms and operators, preserves focus, and leaves management DOM intact", { timeout: 60000 }, async () => {
  const site = await fixture();
  try {
    const { page } = site;
    await page.evaluate(() => { window.originalManager = document.querySelector("#categoryManagerList").firstChild; });
    await page.locator("#searchInput").fill("Azure 云服务 #管理 type:link site:azure.com");
    assert.equal(await page.locator("#linkGrid .link-card").count(), 1);
    assert.equal(await page.evaluate(() => document.querySelector("#categoryManagerList").firstChild === window.originalManager), true);
    assert.deepEqual(await page.locator("#linkGrid mark").allTextContents(), ["Azure"]);
    await page.locator("#searchInput").fill("");
    await page.locator("#categoryList button").filter({ hasText: "云服务" }).focus();
    await page.keyboard.press("Enter");
    assert.match(await page.evaluate(() => document.activeElement.textContent), /云服务/);
    assert.equal(await page.evaluate(() => document.activeElement.tagName), "BUTTON");
    await page.locator("#clearFilters").click();
    await page.locator("#linkGrid .card-more summary").first().click();
    await page.locator("#linkGrid .later-button").first().click();
    await page.locator("#searchInput").fill("is:unread");
    assert.equal(await page.locator("#linkGrid .link-card").count(), 1);
    assert.deepEqual(site.errors, []);
  } finally { await site.close(); }
});

test("compact cards place thumbnails beside their title", { timeout: 60000 }, async () => {
  const site = await fixture();
  try {
    await site.page.locator("#densityToggleButton").click();
    const layout = await site.page.locator("#linkGrid .link-card").first().evaluate((card) => {
      const media = card.querySelector(".card-media").getBoundingClientRect();
      const title = card.querySelector("h3").getBoundingClientRect();
      return { display: getComputedStyle(card).display, beside: title.x >= media.right, height: card.getBoundingClientRect().height };
    });
    assert.equal(layout.display, "grid");
    assert.equal(layout.beside, true);
    assert.ok(layout.height < 320, JSON.stringify(layout));
  } finally { await site.close(); }
});

test("TOTP waits for cryptography before display or copy and isolates invalid records", { timeout: 60000 }, async () => {
  const site = await fixture();
  try {
    const result = await site.page.evaluate(async () => {
      const runtime = globalThis.__sparkboxRuntime;
      const rfcSeed = ("GEZDGNBV" + "GY3TQOJQ").repeat(2);
      const valid = { id: "rfc", label: "RFC fixture", secret: rfcSeed, digits: 6, period: 30 };
      const nativeImport = crypto.subtle.importKey.bind(crypto.subtle);
      crypto.subtle.importKey = async (...args) => { await new Promise((resolve) => setTimeout(resolve, 80)); return nativeImport(...args); };
      const copied = [];
      Object.defineProperty(navigator, "clipboard", { value: { writeText: async (value) => { copied.push(value); } }, configurable: true });
      runtime.state.totpSecrets = [null, { id: "invalid", label: "Invalid", secret: "!" }, valid];
      runtime.renderTotpManager();
      const initial = Array.from(document.querySelectorAll(".totp-code-value"), (element) => element.textContent);
      const code = document.querySelector('[data-id="rfc"] .totp-code-value');
      await runtime.copyTotpCode(valid, code);
      await runtime.renderTotpCodes();
      document.querySelector('[data-id="rfc"] .delete-totp-button').click();
      const deletePrompt = document.getElementById("actionDialogMessage").textContent;
      document.getElementById("actionDialogCancel").click();
      return {
        initial,
        copied,
        code: code.textContent,
        invalid: document.querySelector('[data-id="invalid"] .totp-code-value').textContent,
        deletePrompt
      };
    });
    assert.equal(result.initial.some((value) => value.includes("Promise")), false);
    assert.match(result.copied[0], /^\d{6}$/);
    assert.match(result.code, /^\d{3} \d{3}$/);
    assert.equal(result.invalid, "无法生成");
    assert.equal(result.deletePrompt, "确定要删除「RFC fixture」吗？此操作不可撤销。");
    assert.deepEqual(site.errors, []);
  } finally { await site.close(); }
});

test("administrator cloud preferences are isolated from visitor state and removed from the UI on logout", { timeout: 60000 }, async () => {
  const site = await fixture();
  try {
    await site.page.evaluate(async () => {
      const runtime = globalThis.__sparkboxRuntime;
      runtime.state.readingList = new Set(["https://visitor.test/"]);
      runtime.saveReadingList();
      runtime.state.savedFilterViews = [{ id: "visitor", name: "访客视图", query: "visitor" }];
      runtime.saveSavedFilterViews();
      runtime.saveAdminToken("test-token");
      await runtime.startAdminPreferencesSync();
    });
    assert.deepEqual(await site.page.evaluate(() => [...globalThis.__sparkboxRuntime.state.readingList]), [baseLink.url]);
    await site.page.evaluate(() => globalThis.__sparkboxRuntime.clearInvalidAdminToken());
    assert.deepEqual(await site.page.evaluate(() => [...globalThis.__sparkboxRuntime.state.readingList]), ["https://visitor.test/"]);
    assert.match(await site.page.locator("#savedViewSelect").textContent(), /访客视图/);
    assert.doesNotMatch(await site.page.locator("#savedViewSelect").textContent(), /私有视图/);
  } finally { await site.close(); }
});

test("cold administrator startup fetches cloud preferences without uploading visitor state", { timeout: 60000 }, async () => {
  const site = await fixture({ admin: true });
  try {
    await site.page.waitForFunction(() => globalThis.__sparkboxRuntime.state.preferencesSyncStatus === "ready");
    assert.deepEqual(site.requests.filter((request) => request.path === "/api/admin/preferences").map((request) => request.method), ["GET"]);
    assert.deepEqual(await site.page.evaluate(() => [...globalThis.__sparkboxRuntime.state.readingList]), [baseLink.url]);
    await site.page.evaluate(() => globalThis.__sparkboxRuntime.toggleAdminMode());
    assert.deepEqual(await site.page.evaluate(() => [...globalThis.__sparkboxRuntime.state.readingList]), ["https://visitor.test/"]);
    assert.match(await site.page.locator("#savedViewSelect").textContent(), /访客视图/);
    assert.doesNotMatch(await site.page.locator("#savedViewSelect").textContent(), /私有视图/);
  } finally { await site.close(); }
});

test("logout immediately removes loaded private entries and private filter values", { timeout: 60000 }, async () => {
  const site = await fixture({ admin: true });
  try {
    const snapshot = await site.page.evaluate(() => {
      const runtime = globalThis.__sparkboxRuntime;
      runtime.state.remoteLinks.push({ ...runtime.state.remoteLinks[0], id: "private", url: "https://private.test/", visibility: "private" });
      runtime.state.notes.push({ id: "private-note", title: "Private", type: "note", content: "secret", visibility: "private", tags: [], category: "私有" });
      runtime.state.useCase = "私有用途";
      runtime.rebuildVisibleLinks();
      runtime.clearInvalidAdminToken();
      return { privateLinks: runtime.state.remoteLinks.filter((item) => item.visibility === "private").length, privateNotes: runtime.state.notes.filter((item) => item.visibility === "private").length, useCase: runtime.state.useCase };
    });
    assert.deepEqual(snapshot, { privateLinks: 0, privateNotes: 0, useCase: "" });
  } finally { await site.close(); }
});

test("late administrator list pages and TOTP responses cannot refill a logged-out page", { timeout: 60000 }, async () => {
  const site = await fixture({ admin: true });
  try {
    const result = await site.page.evaluate(async () => {
      const runtime = globalThis.__sparkboxRuntime;
      const nativeFetch = window.fetch;
      const snapshots = [];
      const rfcSeed = ("GEZDGNBV" + "GY3TQOJQ").repeat(2);
      for (const kind of ["first", "remaining", "totp"]) {
        runtime.saveAdminToken("test-token");
        let release;
        window.fetch = (url, options) => {
          if (String(url).startsWith(kind === "totp" ? "/api/admin/totp" : "/api/links")) return new Promise((resolve) => { release = () => resolve(new Response(JSON.stringify(kind === "totp" ? { secrets: [{ id: "private-seed", label: "Private", secret: rfcSeed }] } : { links: [{ id: "late-private", title: "Private", url: "https://private.test/", category: "Private", tags: [], visibility: "private" }] }), { headers: { "content-type": "application/json" } })); });
          return nativeFetch(url, options);
        };
        const pending = kind === "first" ? runtime.loadRemoteLinks() : kind === "remaining" ? runtime.loadRemainingRemote({}, "cursor", null) : runtime.loadTotpSecrets();
        runtime.clearInvalidAdminToken();
        release();
        await pending;
        snapshots.push({ kind, privateLinks: runtime.state.remoteLinks.filter((item) => item.visibility === "private").length, secrets: runtime.state.totpSecrets.length });
        window.fetch = nativeFetch;
      }
      return snapshots;
    });
    assert.deepEqual(result, ["first", "remaining", "totp"].map((kind) => ({ kind, privateLinks: 0, secrets: 0 })));
    assert.deepEqual(site.errors, []);
  } finally { await site.close(); }
});

test("stale HttpOnly admin session cookie recovers in a single anonymous retry and topic normalization preserves letter s", { timeout: 60000 }, async () => {
  const site = await fixture({ staleSessionCookie: true });
  try {
    const linkRequests = site.requests.filter((entry) => entry.path === "/api/links");
    assert.equal(linkRequests.length, 2);
    assert.equal(linkRequests[0].hasStaleCookie, true);
    assert.equal(linkRequests[1].hasStaleCookie, false);
    assert.equal(site.requests.some((entry) => entry.path === "/api/admin/session" && entry.method === "DELETE"), true);
    const normalizedTopic = await site.page.evaluate(() => globalThis.__sparkboxRuntime.normalizeDailyTopicInput("  systems   robotics  "));
    assert.equal(normalizedTopic, "systems robotics");
    const clearedToast = await site.page.evaluate(() => {
      const runtime = globalThis.__sparkboxRuntime;
      runtime.saveProviderSettings({ baseUrl: "https://api.openai.com/v1", model: "gpt-4o-mini", mode: "auto", apiKey: "sk-test", rememberApiKey: true });
      runtime.fillProviderSettings();
      document.getElementById("clearProviderApiKey").click();
      return {
        apiKeyInput: document.getElementById("providerApiKeyInput").value,
        rememberChecked: document.getElementById("rememberProviderApiKey").checked,
        toast: document.getElementById("toastMessage").textContent
      };
    });
    assert.deepEqual(clearedToast, { apiKeyInput: "", rememberChecked: false, toast: "API Key 已清除。" });
    assert.deepEqual(site.errors, []);
  } finally { await site.close(); }
});
