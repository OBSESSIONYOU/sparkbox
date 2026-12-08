import test from "node:test";
import assert from "node:assert/strict";
import { createServer } from "node:http";
import { existsSync, readFileSync } from "node:fs";
import { readFile } from "node:fs/promises";
import { extname, join, resolve } from "node:path";
import { fileURLToPath } from "node:url";

const root = resolve(fileURLToPath(new URL("../", import.meta.url)));
const playwright = await import("playwright");

function contentType(filePath) {
  const ext = extname(filePath).toLowerCase();
  return {
    ".html": "text/html; charset=utf-8",
    ".js": "text/javascript; charset=utf-8",
    ".css": "text/css; charset=utf-8",
    ".svg": "image/svg+xml",
    ".webmanifest": "application/manifest+json; charset=utf-8"
  }[ext] || "application/octet-stream";
}

async function startServer() {
  const server = createServer(async (request, response) => {
    const url = new URL(request.url || "/", "http://127.0.0.1");
    if (url.pathname === "/api/links") {
      response.writeHead(200, { "content-type": "application/json" });
      response.end(JSON.stringify({ links: [{
        id: "lazy-link",
        title: "Lazy loading fixture",
        url: "https://example.com/lazy-loading",
        category: "测试",
        tags: [],
        useCase: "测试",
        description: "fixture",
        note: "",
        visibility: "public",
        favorite: false,
        source: "remote"
      }] }));
      return;
    }
    if (url.pathname === "/api/notes") {
      response.writeHead(200, { "content-type": "application/json" });
      response.end(JSON.stringify({ notes: [] }));
      return;
    }
    if (url.pathname === "/api/daily") {
      response.writeHead(200, { "content-type": "application/json" });
      response.end(JSON.stringify({ github: [], papers: [], words: { cet4: [], cet6: [] }, generatedAt: new Date().toISOString() }));
      return;
    }
    const filePath = join(root, url.pathname === "/" ? "index.html" : url.pathname.slice(1));
    try {
      const body = await readFile(filePath);
      if (!response.writableEnded) {
        response.writeHead(200, { "content-type": contentType(filePath) });
        response.end(body);
      }
    } catch {
      if (!response.writableEnded) {
        response.writeHead(404);
        response.end("Not found");
      }
    }
  });
  await new Promise((resolveListen) => server.listen(0, "127.0.0.1", resolveListen));
  return {
    baseUrl: `http://127.0.0.1:${server.address().port}`,
    close: () => new Promise((resolveClose) => server.close(resolveClose))
  };
}

function getSystemChromiumExecutable() {
  return [
    "C:\\Program Files\\Google\\Chrome\\Application\\chrome.exe",
    "C:\\Program Files (x86)\\Google\\Chrome\\Application\\chrome.exe",
    "C:\\Program Files\\Microsoft\\Edge\\Application\\msedge.exe",
    "C:\\Program Files (x86)\\Microsoft\\Edge\\Application\\msedge.exe"
  ].find((candidate) => existsSync(candidate));
}

async function launchBrowser() {
  try {
    return await playwright.chromium.launch();
  } catch (error) {
    const executablePath = getSystemChromiumExecutable();
    if (!executablePath) {
      throw error;
    }
    return playwright.chromium.launch({ executablePath });
  }
}

async function openPage(browser, baseUrl, initScript) {
  const context = await browser.newContext({ acceptDownloads: true });
  if (initScript) {
    await context.addInitScript(initScript);
  }
  const page = await context.newPage();
  const scripts = [];
  page.on("request", (request) => {
    if (request.resourceType() === "script") {
      scripts.push(new URL(request.url()).pathname);
    }
  });
  await page.goto(baseUrl + "/", { waitUntil: "domcontentloaded" });
  await page.waitForTimeout(3000);
  return { context, page, scripts };
}

function assertNotLoaded(scripts, names) {
  for (const name of names) {
    assert.equal(scripts.some((path) => path.includes(name)), false, `unexpected initial script: ${name}`);
  }
}

async function waitForScript(page, name) {
  await page.waitForFunction((scriptName) => performance.getEntriesByType("resource").some((entry) => entry.name.includes(scriptName)), name);
}

test("首页只加载核心，功能按点击加载且不重复请求", async () => {
  const site = await startServer();
  const browser = await launchBrowser();
  try {
    const initial = await openPage(browser, site.baseUrl);
    await initial.page.waitForTimeout(7000);
    assertNotLoaded(initial.scripts, [
      "/app.js",
      "/src/features/quick-launcher.js",
      "/src/toolbox/index.js",
      "/src/features/radar.js",
      "/src/features/import-export.js",
      "/src/features/backup-crypto.js",
      "/src/toolbox/qr.js",
      "/qrcode-generator.js",
      "/jsQR.js"
    ]);
    assert.equal(initial.scripts.includes("/src/core/runtime.js"), true);

    await initial.page.locator("#openQuickLauncher").click();
    await initial.page.waitForFunction(() => document.querySelector("#quickLauncherDialog")?.open);
    assert.equal(initial.scripts.filter((path) => path.includes("/src/features/quick-launcher.js")).length, 1);
    await initial.page.locator("#closeQuickLauncher").click();

    const cardQrModule = initial.page.waitForRequest((request) => request.url().includes("/src/toolbox/qr.js"));
    const cardQrGenerator = initial.page.waitForRequest((request) => request.url().includes("/qrcode-generator.js"));
    await initial.page.evaluate(() => globalThis.__sparkboxRuntime.openQrDialog("SparkBox", "https://example.com/card"));
    await Promise.all([cardQrModule, cardQrGenerator]);
    await initial.page.waitForFunction(() => document.querySelector("#qrDialog")?.open);
    assert.equal(initial.scripts.some((path) => path.includes("/jsQR.js")), false);
    await initial.page.evaluate(() => globalThis.__sparkboxRuntime.closeQrDialog());

    await initial.page.locator("#openToolboxButton").click();
    await initial.page.waitForFunction(() => document.querySelector(".toolbox-home"));
    assert.equal(initial.scripts.filter((path) => path.includes("/src/toolbox/index.js")).length, 1);
    const qrDecoder = initial.page.waitForRequest((request) => request.url().includes("/jsQR.js"));
    const qrCard = initial.page.locator(".tool-card").filter({ has: initial.page.locator("h3", { hasText: /^二维码$/ }) });
    await qrCard.getByRole("button", { name: "打开工具" }).click();
    await initial.page.locator("#toolQrInput").fill("https://example.com/sparkbox");
    await qrDecoder;
    assert.equal(initial.scripts.filter((path) => path.includes("/src/toolbox/index.js")).length, 1);
    await initial.context.close();

    const radar = await openPage(browser, site.baseUrl);
    await radar.page.locator("#openDailyRadarButton").click();
    await radar.page.waitForFunction(() => document.querySelector("#dailyRadarDialog")?.open);
    assert.equal(radar.scripts.some((path) => path.includes("/src/features/radar.js")), true);
    assert.equal(radar.scripts.some((path) => path.includes("/src/toolbox/index.js")), false);
    await radar.context.close();

    const exportPage = await openPage(browser, site.baseUrl);
    await exportPage.page.locator("#topbarMoreMenu summary").click();
    await exportPage.page.locator("#exportMode").selectOption("share");
    await exportPage.page.locator("#exportButton").click();
    await waitForScript(exportPage.page, "/src/features/import-export.js");
    assert.equal(exportPage.scripts.some((path) => path.includes("/src/features/import-export.js")), true);
    assert.equal(exportPage.scripts.some((path) => path.includes("/src/features/backup-crypto.js")), false);
    await exportPage.context.close();

    const backup = await openPage(browser, site.baseUrl, () => {
      sessionStorage.setItem("ai-links.admin-token.v1", "test-token");
    });
    backup.page.on("pageerror", (error) => console.log("backup pageerror", error.message));
    await backup.page.locator("#topbarMoreMenu summary").click();
    await backup.page.locator("#backupButton").click();
    await waitForScript(backup.page, "/src/features/import-export.js");
    await backup.page.locator("#actionDialogInput").fill("test-password");
    const cryptoRequest = backup.page.waitForRequest((request) => request.url().includes("/src/features/backup-crypto.js"));
    await backup.page.locator("#actionDialogConfirm").click();
    await cryptoRequest;
    await backup.context.close();
  } finally {
    await browser.close();
    await site.close();
  }
});
