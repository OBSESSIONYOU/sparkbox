import assert from "node:assert/strict";
import { existsSync, readdirSync } from "node:fs";
import { cp, mkdtemp, readFile, rm, writeFile } from "node:fs/promises";
import { createServer } from "node:http";
import { tmpdir } from "node:os";
import { join } from "node:path";
import test from "node:test";
import { setTimeout as delay } from "node:timers/promises";
import { fileURLToPath } from "node:url";
import { chromium } from "playwright";
import { createAdminSession, SESSION_COOKIE_NAME } from "../functions/_lib/admin-session.mjs";
import { saveLink, saveNote } from "../functions/_lib/db.mjs";
import { onRequestGet as getSession } from "../functions/api/admin/session.js";
import { onRequestGet as getCategories } from "../functions/api/categories.js";
import { onRequestGet as getLinks, onRequestPost as postLink } from "../functions/api/links.js";
import { onRequestGet as getNotes } from "../functions/api/notes.js";
import { createSqliteD1 } from "./helpers/d1-sqlite.mjs";

const productionSite = "https://your-sparkbox.pages.dev";
const article = "https://reading.example.test/article?topic=robots";
const newArticle = "https://reading.example.test/article?topic=vision";
const concurrentlySavedArticle = "https://reading.example.test/article?topic=concurrency";
const articleTitle = "机器人控制笔记";
const existingCategory = "机器人资料";
const noteCategory = "论文笔记";

async function waitForValue(getValue, expected, message) {
  const deadline = Date.now() + 5000;
  let value;
  do {
    value = await getValue();
    if (value === expected) return;
    await delay(50);
  } while (Date.now() < deadline);
  assert.equal(value, expected, message);
}

test("browser capture lets the user choose or create a category before saving privately", { timeout: 25_000 }, async (t) => {
  const tempDir = await mkdtemp(join(tmpdir(), "sparkbox-browser-capture-"));
  const extension = join(tempDir, "extension");
  const env = { ADMIN_TOKEN: "test-only-token", DB: createSqliteD1(t) };
  await saveLink(env, { id: "seed-link-1", url: "https://seed.example.test/1", category: existingCategory, visibility: "public" });
  await saveLink(env, { id: "seed-link-2", url: "https://seed.example.test/2", category: "通用资料", visibility: "public" });
  await saveNote(env, { id: "seed-note", title: "论文摘录", content: "摘录", category: noteCategory, visibility: "private" });
  const session = await createAdminSession(env.ADMIN_TOKEN, env, true);
  const offlinePage = await readFile(new URL("../offline.html", import.meta.url), "utf8");
  const requests = [];
  const categoryReads = [];
  const categoryRoutes = { "/api/admin/session": getSession, "/api/links": getLinks, "/api/notes": getNotes };
  let enableFastCategories = false;
  let fastCategoryHits = 0;
  let dropSaveRequest = false;
  let droppedRequests = 0;
  let loginRequests = 0;
  const server = createServer((req, res) => {
    void respond(req, res).catch((error) => {
      t.diagnostic(String(error));
      res.writeHead(500).end();
    });
  });
  await new Promise((resolve, reject) => server.listen(0, "127.0.0.1", resolve).once("error", reject));
  const site = `http://127.0.0.1:${server.address().port}`;

  async function respond(req, res) {
    const url = new URL(req.url, site);
    if (req.url === "/offline") {
      res.writeHead(200, {
        "Content-Type": "text/html; charset=utf-8",
        "Content-Security-Policy": "default-src 'self'; script-src 'self'; connect-src 'self'"
      }).end(offlinePage);
      return;
    }
    if (req.url === "/") {
      loginRequests += 1;
      res.writeHead(200, { "Content-Type": "text/html" }).end("<title>SparkBox login</title>");
      return;
    }
    if (req.method === "GET" && url.pathname === "/api/categories" && enableFastCategories) {
      fastCategoryHits += 1;
      const response = await getCategories({ request: new Request(url, { headers: req.headers }), env });
      res.writeHead(response.status, Object.fromEntries(response.headers)).end(await response.text());
      return;
    }
    const readCategories = categoryRoutes[url.pathname];
    if (req.method === "GET" && readCategories) {
      categoryReads.push({ path: url.pathname, cursor: url.searchParams.has("cursor") });
      url.searchParams.set("limit", "1");
      const response = await readCategories({ request: new Request(url, { headers: req.headers }), env });
      res.writeHead(response.status, Object.fromEntries(response.headers)).end(await response.text());
      return;
    }
    if (req.url === "/api/links" && req.method === "POST") {
      if (dropSaveRequest) {
        droppedRequests += 1;
        req.socket.destroy();
        return;
      }
      const chunks = [];
      for await (const chunk of req) chunks.push(chunk);
      const body = Buffer.concat(chunks);
      const request = new Request(site + req.url, { method: "POST", headers: req.headers, body });
      const response = await postLink({ request, env });
      requests.push({ origin: req.headers.origin, cookie: req.headers.cookie, status: response.status });
      res.writeHead(response.status, Object.fromEntries(response.headers)).end(await response.text());
      return;
    }
    res.writeHead(404).end();
  }

  let context;
  try {
    await cp(fileURLToPath(new URL("../browser-extension/", import.meta.url)), extension, { recursive: true });
    const manifest = JSON.parse(await readFile(join(extension, "manifest.json"), "utf8"));
    assert.deepEqual(manifest.host_permissions, ["https://*.pages.dev/*"]);
    assert.equal(manifest.action.default_popup, "popup.html");
    manifest.host_permissions = ["http://127.0.0.1/*"];
    await writeFile(join(extension, "manifest.json"), JSON.stringify(manifest));
    const workerFile = join(extension, manifest.background.service_worker);
    const source = await readFile(workerFile, "utf8");
    assert.ok(source.includes(productionSite), "locate the SparkBox origin in the test copy");
    await writeFile(workerFile, source.replace(productionSite, site));
    const popupFile = join(extension, "popup.js");
    const popupSource = await readFile(popupFile, "utf8");
    const tabQuery = "await chrome.tabs.query({ active: true, currentWindow: true })";
    assert.ok(popupSource.includes(tabQuery), "locate the popup tab query in the test copy");
    await writeFile(popupFile, popupSource.replace(tabQuery, "[globalThis.testSourceTab]"));
    function resolveExtensionChromium() {
      if (process.env.SPARKBOX_TEST_CHROMIUM) return { executablePath: process.env.SPARKBOX_TEST_CHROMIUM };
      try {
        const bundled = chromium.executablePath();
        if (bundled && existsSync(bundled)) return { executablePath: bundled };
      } catch { /* fall through to installed Playwright cache */ }
      const cacheRoot = process.env.PLAYWRIGHT_BROWSERS_PATH
        || (process.env.LOCALAPPDATA ? join(process.env.LOCALAPPDATA, "ms-playwright") : "");
      if (cacheRoot && existsSync(cacheRoot)) {
        const dirs = readdirSync(cacheRoot).filter((name) => /^chromium-\d+$/.test(name)).sort().reverse();
        for (const dir of dirs) {
          const candidate = join(cacheRoot, dir, "chrome-win64", "chrome.exe");
          if (existsSync(candidate)) return { executablePath: candidate };
        }
      }
      return { channel: "chromium" };
    }
    const options = resolveExtensionChromium();
    const loadViaCdp = process.env.SPARKBOX_TEST_LOAD_VIA_CDP === "1";
    context = await chromium.launchPersistentContext(join(tempDir, "profile"), {
      ...options,
      headless: true,
      ignoreDefaultArgs: loadViaCdp ? ["--disable-extensions"] : undefined,
      args: [
        ...(loadViaCdp ? ["--enable-unsafe-extension-debugging"] : [
          `--disable-extensions-except=${extension}`,
          `--load-extension=${extension}`
        ]),
        "--no-proxy-server",
        "--host-resolver-rules=MAP * ~NOTFOUND, EXCLUDE 127.0.0.1",
        `--explicitly-allowed-ports=${server.address().port}`
      ]
    });
    let extensionId;
    if (loadViaCdp) {
      const browserCdp = await context.browser().newBrowserCDPSession();
      ({ id: extensionId } = await browserCdp.send("Extensions.loadUnpacked", { path: extension }));
    }
    await context.route("**/*", async (route) => {
      const request = route.request();
      if ([article, newArticle, concurrentlySavedArticle].includes(request.url())) {
        return route.fulfill({ contentType: "text/html", body: `<meta charset="utf-8"><title>${articleTitle}</title>` });
      }
      const url = new URL(request.url());
      return url.origin === site || url.protocol === "chrome-extension:" ? route.continue() : route.abort();
    });
    await context.addCookies([{
      name: SESSION_COOKIE_NAME,
      value: session.value,
      url: site,
      httpOnly: true,
      secure: site.startsWith("https:"),
      sameSite: "Lax"
    }]);
    if (!extensionId) {
      const isExtensionWorker = (item) => item.url().startsWith("chrome-extension://");
      const worker = context.serviceWorkers().find(isExtensionWorker)
        || await context.waitForEvent("serviceworker", { predicate: isExtensionWorker, timeout: 5000 });
      extensionId = new URL(worker.url()).hostname;
    }
    const popupUrl = `chrome-extension://${extensionId}/popup.html`;
    const sourcePage = context.pages()[0] || await context.newPage();
    async function openPopup(sourceUrl = article) {
      await sourcePage.goto(sourceUrl);
      await sourcePage.bringToFront();
      const popup = await context.newPage();
      popup.setDefaultTimeout(12000);
      // Opening the popup as a test page lets Playwright drive its actual form in headless Chromium.
      await popup.addInitScript((tab) => {
        globalThis.testSourceTab = tab;
      }, { url: sourcePage.url(), title: await sourcePage.title() });
      await popup.goto(popupUrl);
      return popup;
    }
    async function selectCategory(popup, name) {
      await popup.locator("#category").selectOption({ label: name });
    }
    async function waitForStatus(popup, expected) {
      await waitForValue(() => popup.locator("#status").textContent(), expected, "extension status");
    }

    let popup = await openPopup();
    const category = popup.locator("#category");
    await category.waitFor({ state: "visible" });
    assert.equal(await popup.locator("#page-title").textContent(), articleTitle);
    assert.equal(await category.inputValue(), "");
    assert.equal(await popup.locator("#save").isDisabled(), true);
    for (const name of [existingCategory, noteCategory, "通用资料"]) {
      assert.ok((await category.locator("option").allTextContents()).includes(name));
    }
    assert.ok(categoryReads.some(({ path, cursor }) => path === "/api/links" && cursor));
    await selectCategory(popup, existingCategory);
    assert.equal(requests.length, 0);
    await popup.close();
    assert.equal(requests.length, 0);

    enableFastCategories = true;
    const readsBeforeFastPath = categoryReads.length;
    popup = await openPopup();
    await selectCategory(popup, existingCategory);
    assert.equal(fastCategoryHits, 1, "extension uses GET /api/categories when available");
    assert.equal(categoryReads.length, readsBeforeFastPath, "fast path skips full /api/links and /api/notes pagination");
    await popup.locator("#save").click();
    await waitForStatus(popup, `已保存到「${existingCategory}」。`);
    assert.deepEqual(requests[0], { origin: site, cookie: `${SESSION_COOKIE_NAME}=${session.value}`, status: 201 });
    const getSaved = env.DB.sqlite.prepare("SELECT url, title, category, visibility FROM links WHERE url = ?");
    assert.deepEqual({ ...getSaved.get(article) }, { url: article, title: articleTitle, category: existingCategory, visibility: "private" });
    await popup.close();
    await waitForValue(() => context.pages().length, 1, "the extension closes the temporary SparkBox tab");

    popup = await openPopup();
    await selectCategory(popup, noteCategory);
    await popup.locator("#save").click();
    await waitForStatus(popup, `已收藏在「${existingCategory}」。`);
    assert.equal(requests[1]?.status, 409);
    assert.equal(getSaved.get(article).category, existingCategory);
    await popup.close();

    popup = await openPopup(newArticle);
    await popup.locator("#category").selectOption("new");
    assert.equal(await popup.locator("#save").isDisabled(), true);
    await popup.locator("#custom-category").fill("全部");
    assert.equal(await popup.locator("#save").isDisabled(), true);
    await popup.locator("#custom-category").fill("  视觉资料  ");
    assert.equal(requests.length, 2);
    dropSaveRequest = true;
    await popup.locator("#save").click();
    await waitForStatus(popup, "未能确认保存，请检查网络后重试。");
    assert.ok(droppedRequests >= 1);
    assert.equal(requests.length, 2);
    assert.equal(getSaved.get(newArticle), undefined);
    assert.equal(await popup.locator("#custom-category").inputValue(), "  视觉资料  ");
    await waitForValue(() => context.pages().length, 2, "the temporary tab closes after a network failure");

    dropSaveRequest = false;
    await popup.locator("#save").click();
    await waitForStatus(popup, "已保存到「视觉资料」。");
    assert.equal(requests[2]?.status, 201);
    assert.equal(getSaved.get(newArticle).category, "视觉资料");
    await popup.close();

    popup = await openPopup(concurrentlySavedArticle);
    await selectCategory(popup, noteCategory);
    await saveLink(env, { url: concurrentlySavedArticle, category: "同期写入分类", visibility: "private" });
    await popup.locator("#save").click();
    await waitForStatus(popup, "这个网址已经收藏过了。");
    assert.equal(requests[3]?.status, 409);
    assert.equal(getSaved.get(concurrentlySavedArticle).category, "同期写入分类");
    await popup.close();

    await context.clearCookies();
    popup = await openPopup();
    await waitForStatus(popup, "请先登录 SparkBox 管理员模式。");
    assert.equal(requests.length, 4);
    assert.equal(loginRequests, 0);
    await popup.locator("#login").click();
    await waitForValue(() => loginRequests, 1, "the extension opens SparkBox for login");
  } finally {
    await context?.close();
    await new Promise((resolve) => server.close(resolve));
    await rm(tempDir, { recursive: true, force: true });
  }
});
