import test from "node:test";
import assert from "node:assert/strict";
import { createServer } from "node:http";
import { readFile } from "node:fs/promises";
import { extname, join, resolve } from "node:path";
import { fileURLToPath } from "node:url";
import { closeServer, launchChromium } from "./helpers/chromium.mjs";

const root = fileURLToPath(new URL("../", import.meta.url));
const staticRoot = process.env.SPARKBOX_TEST_DIST === "1" ? join(root, "dist") : root;

async function launchBrowser() {
  return launchChromium();
}

async function fixtureSite() {
  const state = { notes: [], writes: 0, preferenceReads: 0,
    preferences: { readingList: [], savedFilterViews: [] }, version: 0 };
  const link = { id: "azure", title: "Azure Portal", url: "https://portal.azure.com/", category: "云服务",
    tags: ["Azure"], description: "云平台管理入口", note: "", useCase: "开发", visibility: "public", source: "remote" };
  const json = (response, value, status = 200) => {
    response.writeHead(status, { "Content-Type": "application/json", "Cache-Control": "no-store" });
    response.end(JSON.stringify(value));
  };
  const server = createServer(async (request, response) => {
    const url = new URL(request.url, "http://127.0.0.1");
    let body = {};
    if (["POST", "PATCH"].includes(request.method)) {
      const chunks = [];
      for await (const chunk of request) chunks.push(chunk);
      body = JSON.parse(Buffer.concat(chunks).toString() || "{}");
    }
    if (url.pathname === "/api/links") return json(response, { links: [link] });
    if (url.pathname === "/api/notes") {
      if (request.method === "POST") {
        const note = { ...body, id: "saved-note", type: "note", source: "remote" };
        state.notes.push(note); state.writes += 1;
        return json(response, { note }, 201);
      }
      return json(response, { notes: state.notes });
    }
    if (url.pathname === "/api/admin/preferences") {
      if (request.method === "PATCH") {
        if (body.version !== state.version) return json(response, { error: "version conflict" }, 409);
        state.preferences = { ...state.preferences, ...body.preferences }; state.version += 1;
      } else state.preferenceReads += 1;
      return json(response, { preferences: state.preferences, version: state.version, updatedAt: null });
    }
    if (url.pathname === "/api/article") return json(response, {
      article: { title: "提取后的文章", url: "https://portal.azure.com/", text: "提取后的正文内容", fetchedAt: "2026-10-17T12:00:00Z", truncated: false }
    });
    if (url.pathname === "/api/admin/session") return json(response, { authenticated: false });
    if (url.pathname === "/api/admin/totp") return json(response, { secrets: [] });
    if (url.pathname.startsWith("/api/")) return json(response, { error: "Fixture route not found" }, 404);
    const file = resolve(staticRoot, url.pathname === "/" ? "index.html" : "." + url.pathname);
    if (!file.startsWith(resolve(staticRoot))) { response.writeHead(403); response.end(); return; }
    try {
      const content = await readFile(file);
      response.writeHead(200, { "Content-Type": ({ ".html": "text/html", ".js": "text/javascript", ".css": "text/css", ".svg": "image/svg+xml", ".webmanifest": "application/manifest+json" })[extname(file)] || "application/octet-stream" });
      response.end(content);
    } catch { response.writeHead(404); response.end(); }
  });
  await new Promise((done) => server.listen(0, "127.0.0.1", done));
  return { url: "http://127.0.0.1:" + server.address().port, state, close: () => closeServer(server) };
}

async function isolatedContext(browser, site, admin = false) {
  const context = await browser.newContext({ serviceWorkers: "block", viewport: { width: 1440, height: 1000 } });
  await context.route("**/*", (route) => new URL(route.request().url()).origin === site.url ? route.continue() : route.abort());
  if (admin) await context.addInitScript(() => sessionStorage.setItem("ai-links.admin-token.v1", "fixture"));
  return context;
}

test("desktop capture is lazy, previews safely, then saves a private searchable note", { timeout: 60000 }, async () => {
  const site = await fixtureSite();
  const browser = await launchBrowser();
  try {
    const visitor = await isolatedContext(browser, site);
    const page = await visitor.newPage();
    const scripts = [];
    const errors = [];
    page.on("request", (request) => { if (request.resourceType() === "script") scripts.push(new URL(request.url()).pathname); });
    page.on("pageerror", (error) => errors.push(error.message));
    await page.goto(site.url);
    await page.locator('[data-id="azure"]').waitFor();
    assert.equal(scripts.includes("/src/features/reading.js"), false);
    assert.equal(site.state.preferenceReads, 0);
    await page.locator("#topbarMoreMenu summary").click();
    await page.locator("#openCaptureHelp").click();
    await page.locator("#captureHelpDialog").waitFor();
    assert.match(await page.locator("#desktopBookmarklet").getAttribute("href"), /^javascript:/);
    await page.locator("#closeCaptureHelp").click();

    const hash = "#capture=" + encodeURIComponent(JSON.stringify({ url: "https://example.com/article", title: "捕获文章", text: "捕获的选中文字" }));
    await page.goto(site.url + "/" + hash);
    await page.locator("#readingDialog").waitFor();
    assert.equal(await page.locator("#readingArticleText").inputValue(), "捕获的选中文字");
    assert.equal(new URL(page.url()).hash, "");
    assert.equal(site.state.writes, 0);
    await page.locator("#closeReadingDialog").click();
    assert.equal(site.state.writes, 0);
    await visitor.close();

    const admin = await isolatedContext(browser, site, true);
    const editor = await admin.newPage();
    editor.on("pageerror", (error) => errors.push(error.message));
    await editor.goto(site.url + "/" + hash);
    await editor.locator("#readingDialog").waitFor();
    await editor.locator("#readingAnnotation").fill("自己的批注");
    await editor.locator("#saveArticleNoteButton").click();
    await editor.locator("#noteDialog").waitFor();
    assert.equal(await editor.locator('#noteForm [name="visibility"]').inputValue(), "private");
    const noteBody = await editor.locator('#noteForm [name="content"]').inputValue();
    assert.match(noteBody, /捕获的选中文字/);
    assert.match(noteBody, /自己的批注/);
    assert.match(noteBody, /https:\/\/example.com\/article/);
    await editor.locator("#noteSubmitButton").click();
    await editor.waitForFunction(() => !document.getElementById("noteDialog").open);
    assert.equal(site.state.writes, 1);
    assert.equal(site.state.notes[0].visibility, "private");
    await editor.locator("#searchInput").fill("type:note 捕获 批注");
    await editor.locator('[data-id="saved-note"]').waitFor();

    await editor.goto(site.url + "/" + hash);
    await editor.locator("#readingDialog").waitFor();
    await editor.locator("#readingAnnotation").fill("网址也要保留批注");
    await editor.locator("#saveCaptureLinkButton").click();
    await editor.locator("#linkDialog").waitFor();
    const linkNote = await editor.locator("#noteTextarea").inputValue();
    assert.match(linkNote, /捕获的选中文字/);
    assert.match(linkNote, /网址也要保留批注/);
    assert.match(linkNote, /https:\/\/example.com\/article/);
    assert.equal(await editor.locator('#linkForm [name="visibility"]').inputValue(), "private");
    assert.equal(site.state.writes, 1);
    await editor.locator("#cancelDialog").click();
    assert.deepEqual(errors, []);
  } finally { await browser.close(); await site.close(); }
});

test("article preview waits for confirmation and reading queue syncs across isolated browsers", { timeout: 60000 }, async () => {
  const site = await fixtureSite();
  const browser = await launchBrowser();
  try {
    const first = await isolatedContext(browser, site, true);
    const second = await isolatedContext(browser, site, true);
    const page = await first.newPage();
    await page.goto(site.url);
    await page.locator('[data-id="azure"]').waitFor();
    await page.locator('[data-id="azure"] .card-more summary').click();
    await page.locator('[data-id="azure"] .reader-button').click();
    await page.locator("#fetchArticleButton").click();
    await page.waitForFunction(() => document.getElementById("readingArticleText").value === "提取后的正文内容");
    assert.equal(site.state.writes, 0);
    await page.locator("#closeReadingDialog").click();
    const savedPreferences = page.waitForResponse((response) => response.url().includes("/api/admin/preferences") && response.request().method() === "PATCH");
    await page.locator('[data-id="azure"] .card-more summary').click();
    await page.locator('[data-id="azure"] .later-button').click();
    await savedPreferences;
    assert.deepEqual(site.state.preferences.readingList, ["https://portal.azure.com/"]);
    const otherPage = await second.newPage();
    await otherPage.goto(site.url);
    await otherPage.waitForFunction(() => document.querySelector('[data-id="azure"] .later-button')?.getAttribute("aria-pressed") === "true");
    await otherPage.locator("#searchInput").fill("is:unread Azure 云服务");
    assert.equal(await otherPage.locator('[data-id="azure"]').count(), 1);
    assert.equal(site.state.writes, 0);
  } finally { await browser.close(); await site.close(); }
});
