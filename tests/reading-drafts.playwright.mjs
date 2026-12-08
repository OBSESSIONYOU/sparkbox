import test from "node:test";
import assert from "node:assert/strict";
import { createServer } from "node:http";
import { readFile } from "node:fs/promises";
import { extname } from "node:path";
import { closeServer, launchChromium } from "./helpers/chromium.mjs";

const root = new URL(process.env.SPARKBOX_TEST_DIST === "1" ? "../dist/" : "../", import.meta.url);
const payload = { url: "https://example.com/Read?Token=ABC", title: "来源文章", text: "原始摘录", capture: true };
const handoffId = "new:reading:" + payload.url;
const privateLink = { id: "private-reading-race", title: "私有延迟标题", url: "https://example.com/private-reading-race", category: "测试", tags: [], description: "", note: "", visibility: "private", source: "remote" };
async function fixture(options = {}) {
  let releaseReading;
  const readingGate = new Promise((resolve) => { releaseReading = resolve; });
  const server = createServer(async (request, response) => {
    const path = new URL(request.url, "http://127.0.0.1").pathname;
    const data = path === "/api/links" ? { links: options.privateLink && request.headers.authorization ? [privateLink] : [] }
      : path === "/api/notes" ? { notes: [] }
      : path === "/api/admin/preferences" ? { preferences: { readingList: [], savedFilterViews: [] }, version: 0 }
      : path === "/api/admin/session" ? { authenticated: false }
      : path === "/api/admin/totp" ? { secrets: [] } : null;
    if (data) { response.setHeader("content-type", "application/json"); response.end(JSON.stringify(data)); return; }
    try {
      const file = new URL(path === "/" ? "index.html" : path.slice(1), root);
      response.setHeader("content-type", { ".js": "text/javascript", ".html": "text/html", ".css": "text/css", ".svg": "image/svg+xml" }[extname(file.pathname)] || "application/octet-stream");
      response.end(await readFile(file));
    } catch { response.writeHead(404); response.end(); }
  });
  await new Promise((resolve) => server.listen(0, "127.0.0.1", resolve));
  const browser = await launchChromium({ args: [`--explicitly-allowed-ports=${server.address().port}`] });
  const context = await browser.newContext({ serviceWorkers: "block", viewport: { width: 1440, height: 1000 } });
  const url = "http://127.0.0.1:" + server.address().port;
  await context.route("**/*", (route) => new URL(route.request().url()).origin === url ? route.continue() : route.abort());
  if (options.holdReading) await context.route("**/src/features/reading.js", async (route) => { await readingGate; await route.continue(); });
  await context.addInitScript(() => sessionStorage.setItem("ai-links.admin-token.v1", "fixture"));
  const page = await context.newPage();
  page.setDefaultTimeout(5000);
  const errors = [];
  page.on("pageerror", (error) => errors.push(error.message));
  await page.goto(url);
  await page.waitForFunction(() => globalThis.__sparkboxRuntime && !globalThis.__sparkboxRuntime.state.loadingRemote);
  return { page, errors, releaseReading, close: async () => { releaseReading(); await browser.close(); await closeServer(server); } };
}
async function openReading(page) {
  await page.evaluate(async (value) => (await import("/src/features/reading.js")).openReadingDialog(value), payload);
  await page.locator("#readingDialog").waitFor();
}

test("reading excerpt and annotation drafts survive Escape, reopen, and same-tab reload", { timeout: 60000 }, async () => {
  const site = await fixture();
  try {
    const { page } = site;
    await openReading(page);
    await page.locator("#readingArticleTitle").fill("手工修改标题");
    await page.locator("#readingArticleText").fill("尚未转存的正文");
    await page.locator("#readingAnnotation").fill("尚未转存的批注");
    await page.keyboard.press("Escape");
    await openReading(page);
    assert.equal(await page.locator("#readingArticleTitle").inputValue(), "手工修改标题");
    assert.equal(await page.locator("#readingArticleText").inputValue(), "尚未转存的正文");
    assert.equal(await page.locator("#readingAnnotation").inputValue(), "尚未转存的批注");
    await page.evaluate(() => { document.getElementById("readingAnnotation").value = "卸载前最后修改"; });
    await page.reload();
    await page.waitForFunction(() => Boolean(globalThis.__sparkboxRuntime));
    await openReading(page);
    assert.equal(await page.locator("#readingAnnotation").inputValue(), "卸载前最后修改");
    assert.deepEqual(site.errors, []);
  } finally { await site.close(); }
});

test("failed handoff keeps the reading dialog and draft available", { timeout: 60000 }, async () => {
  const site = await fixture();
  try {
    const { page } = site;
    await openReading(page);
    await page.locator("#readingAnnotation").fill("交接失败仍保留");
    await page.evaluate(() => { globalThis.__sparkboxRuntime.openNoteDialog = () => { throw new Error("目标编辑器打开失败"); }; });
    await page.locator("#saveArticleNoteButton").click();
    assert.equal(await page.locator("#readingDialog").evaluate((dialog) => dialog.open), true);
    assert.equal(await page.locator("#readingAnnotation").inputValue(), "交接失败仍保留");
    assert.match(await page.locator("#readingStatus").textContent(), /目标编辑器打开失败/);
    await page.locator("#closeReadingDialog").click();
    await openReading(page);
    assert.equal(await page.locator("#readingAnnotation").inputValue(), "交接失败仍保留");
    assert.deepEqual(site.errors, []);
  } finally { await site.close(); }
});

test("successful note and link handoffs clear only the reading draft after opening the target", { timeout: 60000 }, async () => {
  const site = await fixture();
  try {
    const { page } = site;
    await page.evaluate(() => globalThis.__sparkboxRuntime.openNoteDialog());
    await page.locator('#noteForm [name="title"]').fill("原有新笔记标题");
    await page.locator('#noteForm [name="content"]').fill("原有新笔记正文");
    await page.locator("#cancelNoteDialog").click();
    await page.evaluate(() => globalThis.__sparkboxRuntime.openDialog());
    await page.locator('#linkForm [name="title"]').fill("原有新链接标题");
    await page.locator('#linkForm [name="url"]').fill("https://old-draft.test/");
    await page.locator('#linkForm [name="tags"]').fill("原有草稿标签");
    await page.locator("#noteTextarea").fill("原有新链接批注");
    await page.locator("#cancelDialog").click();
    await openReading(page);
    await page.locator("#readingAnnotation").fill("转交笔记的批注");
    await page.locator("#saveArticleNoteButton").click();
    await page.locator("#noteDialog").waitFor();
    assert.equal(await page.locator("#readingDialog").evaluate((dialog) => dialog.open), false);
    assert.match(await page.locator('#noteForm [name="content"]').inputValue(), /转交笔记的批注/);
    assert.equal(await page.evaluate((url) => globalThis.__sparkboxRuntime.readEditorDraft("reading", url), payload.url), null);
    assert.match(await page.evaluate((id) => globalThis.__sparkboxRuntime.readEditorDraft("note", id)?.fields?.content || "", handoffId), /转交笔记的批注/);
    assert.equal(await page.evaluate(() => globalThis.__sparkboxRuntime.readEditorDraft("note", "new")?.fields?.content), "原有新笔记正文");
    await page.locator("#cancelNoteDialog").click();

    await openReading(page);
    assert.equal(await page.locator("#readingAnnotation").inputValue(), "");
    await page.locator("#readingAnnotation").fill("转交链接的批注");
    await page.locator("#saveCaptureLinkButton").click();
    await page.locator("#linkDialog").waitFor();
    assert.equal(await page.locator("#readingDialog").evaluate((dialog) => dialog.open), false);
    assert.match(await page.locator("#noteTextarea").inputValue(), /转交链接的批注/);
    assert.equal(await page.evaluate((url) => globalThis.__sparkboxRuntime.readEditorDraft("reading", url), payload.url), null);
    assert.equal(await page.locator('#linkForm [name="tags"]').inputValue(), "");
    assert.match(await page.evaluate((id) => globalThis.__sparkboxRuntime.readEditorDraft("link", id)?.fields?.note || "", handoffId), /转交链接的批注/);
    assert.equal(await page.evaluate(() => globalThis.__sparkboxRuntime.readEditorDraft("link", "new")?.fields?.note), "原有新链接批注");
    assert.equal(await page.evaluate(() => globalThis.__sparkboxRuntime.readEditorDraft("link", "new")?.fields?.tags), "原有草稿标签");
    assert.deepEqual(site.errors, []);
  } finally { await site.close(); }
});

test("reading storage failures keep the visible excerpt open", { timeout: 60000 }, async () => {
  const site = await fixture();
  try {
    const { page } = site;
    await openReading(page);
    await page.locator("#readingArticleText").fill("无法暂存时仍然可复制的正文");
    await page.evaluate(() => { globalThis.__sparkboxRuntime.storeEditorDraft = () => false; });
    await page.locator("#closeReadingDialog").click();
    assert.equal(await page.locator("#readingDialog").evaluate((dialog) => dialog.open), true);
    await page.keyboard.press("Escape");
    assert.equal(await page.locator("#readingDialog").evaluate((dialog) => dialog.open), true);
    await page.locator("#saveArticleNoteButton").click();
    assert.equal(await page.locator("#noteDialog").evaluate((dialog) => dialog.open), false);
    assert.equal(await page.locator("#readingArticleText").inputValue(), "无法暂存时仍然可复制的正文");
    assert.match(await page.locator("#readingStatus").textContent(), /草稿暂存失败/);
    assert.deepEqual(site.errors, []);
  } finally { await site.close(); }
});

async function finishDelayedReadingAfterLogout(site) {
  await site.page.evaluate(() => globalThis.__sparkboxRuntime.toggleAdminMode());
  await site.page.waitForFunction(() => !globalThis.__sparkboxRuntime.state.adminToken && !globalThis.__sparkboxRuntime.state.loadingRemote);
  site.releaseReading();
  await site.page.evaluate(async () => (await import("/src/core/lazy-loader.js")).loadFeature("reading"));
  assert.equal(await site.page.locator("#readingDialog").evaluate((dialog) => dialog.open), false);
  for (const field of ["readingArticleTitle", "readingArticleUrl", "readingArticleText", "readingAnnotation"]) {
    assert.equal(await site.page.locator("#" + field).inputValue(), "", field + " must not receive private content after logout");
  }
  assert.equal(await site.page.locator("#draftBanner").isVisible(), false);
  assert.equal(await site.page.evaluate(() => sessionStorage.getItem("sparkbox.unsaved-draft.v1")), null);
  assert.deepEqual(site.errors, []);
}

test("delayed private card reading cannot open after administrator logout", { timeout: 60000 }, async () => {
  const site = await fixture({ holdReading: true, privateLink: true });
  try {
    const requested = site.page.waitForRequest("**/src/features/reading.js");
    await site.page.locator(`[data-id="${privateLink.id}"] .card-more summary`).click();
    await site.page.locator(`[data-id="${privateLink.id}"] .reader-button`).click();
    await requested;
    await finishDelayedReadingAfterLogout(site);
    assert.equal(await site.page.locator(`[data-id="${privateLink.id}"]`).count(), 0);
  } finally { await site.close(); }
});

test("delayed private reading draft restore cannot open after administrator logout", { timeout: 60000 }, async () => {
  const site = await fixture({ holdReading: true });
  try {
    await site.page.evaluate((value) => globalThis.__sparkboxRuntime.storeEditorDraft("reading", value.url, { ...value, annotation: "私有延迟批注" }), payload);
    await site.page.locator("#draftBanner").waitFor();
    const requested = site.page.waitForRequest("**/src/features/reading.js");
    await site.page.locator("#restoreDraftButton").click();
    await requested;
    await finishDelayedReadingAfterLogout(site);
  } finally { await site.close(); }
});
