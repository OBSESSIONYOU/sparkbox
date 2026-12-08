import test from "node:test";
import assert from "node:assert/strict";
import { createServer } from "node:http";
import { readFileSync } from "node:fs";
import { readFile } from "node:fs/promises";
import { extname } from "node:path";
import { closeServer, launchChromium } from "./helpers/chromium.mjs";

const root = new URL(process.env.SPARKBOX_TEST_DIST === "1" ? "../dist/" : "../", import.meta.url);
const base = { useCase: "研究", description: "", visibility: "public", source: "remote", addedAt: "2026-11-02", favorite: false };
const links = [
  { ...base, id: "l1", type: "link", title: "中转站 A", url: "https://a.example.com/", category: "免费中转站", tags: ["中转"] },
  { ...base, id: "l2", type: "link", title: "中转站 B", url: "https://b.example.com/", category: "免费中转站", tags: ["中转", "限速"] },
  { ...base, id: "l3", type: "link", title: "梯子 C", url: "https://c.example.com/", category: "梯子", tags: [] },
  { ...base, id: "l4", type: "link", title: "未分类收藏", url: "https://d.example.com/", category: "", tags: [] }
];
const notes = [{ ...base, id: "n1", type: "note", title: "中转站笔记", content: "笔记正文 A", category: "免费中转站", tags: ["中转"] }];

function contentType(file) {
  return { ".html": "text/html; charset=utf-8", ".js": "text/javascript; charset=utf-8", ".css": "text/css; charset=utf-8", ".svg": "image/svg+xml" }[extname(file).toLowerCase()] || "application/octet-stream";
}

async function fixture() {
  const server = createServer(async (request, response) => {
    const path = new URL(request.url, "http://127.0.0.1").pathname;
    if (path.startsWith("/api/")) {
      const data = path === "/api/links" ? { links }
        : path === "/api/notes" ? { notes }
        : path === "/api/admin/preferences" ? { preferences: { readingList: [], savedFilterViews: [] }, version: 0 }
        : { authenticated: false, secrets: [] };
      response.writeHead(200, { "Content-Type": "application/json", "Cache-Control": "no-store" });
      response.end(JSON.stringify(data));
      return;
    }
    try {
      const file = new URL(path === "/" ? "index.html" : path.slice(1), root);
      response.setHeader("Content-Type", contentType(file.pathname));
      response.end(await readFile(file));
    } catch {
      response.writeHead(404);
      response.end();
    }
  });
  await new Promise((resolve) => server.listen(0, "127.0.0.1", resolve));
  const origin = "http://127.0.0.1:" + server.address().port;
  const browser = await launchChromium({ args: ["--explicitly-allowed-ports=" + server.address().port] });
  const context = await browser.newContext({ viewport: { width: 1440, height: 950 }, serviceWorkers: "block", acceptDownloads: true });
  await context.addInitScript(() => sessionStorage.setItem("ai-links.admin-token.v1", "synthetic-admin"));
  await context.route("**/*", (route) => new URL(route.request().url()).origin === origin ? route.continue() : route.abort());
  const page = await context.newPage();
  const errors = [];
  page.on("pageerror", (error) => errors.push(error.message));
  await page.goto(origin);
  await page.waitForSelector("#linkGrid .link-card");
  return { page, errors, async close() { await browser.close(); await closeServer(server); } };
}

async function pickCategory(page, name) {
  await page.locator("#categoryList .chip", { hasText: name }).first().click();
  await page.waitForTimeout(150);
}

async function chooseFormat(page, format) {
  await page.waitForFunction(() => document.querySelector("#actionDialog").open);
  await page.fill("#actionDialogInput", format);
  const pending = page.waitForEvent("download");
  await page.click("#actionDialogConfirm");
  const download = await pending;
  const file = await download.path();
  return { filename: download.suggestedFilename(), text: readFileSync(file, "utf8") };
}

test("current-category export writes only that category as Markdown", { timeout: 90000 }, async () => {
  const site = await fixture();
  try {
    const { page } = site;
    const panelExport = page.locator("#exportCurrentCategory");
    assert.equal(await panelExport.isHidden(), true, "未选分类时不显示导出");

    await pickCategory(page, "免费中转站");
    assert.equal(await panelExport.isVisible(), true);
    assert.match(await panelExport.getAttribute("title"), /免费中转站/);

    await panelExport.click();
    const md = await chooseFormat(page, "markdown");
    assert.match(md.filename, /免费中转站/);
    assert.match(md.filename, /\.md$/);
    assert.match(md.text, /^# 免费中转站/);
    assert.match(md.text, /\[中转站 A\]\(https:\/\/a\.example\.com\/\)/);
    assert.match(md.text, /\[中转站 B\]/);
    assert.ok(!md.text.includes("梯子 C"), "不应混入其他分类");
    assert.match(md.text, /### 中转站笔记/);
    assert.match(md.text, /笔记正文 A/);
    assert.deepEqual(site.errors, []);
  } finally {
    await site.close();
  }
});

test("category export honours csv, html and json formats", { timeout: 90000 }, async () => {
  const site = await fixture();
  try {
    const { page } = site;
    await pickCategory(page, "免费中转站");
    const panelExport = page.locator("#exportCurrentCategory");

    await panelExport.click();
    const csv = await chooseFormat(page, "csv");
    assert.match(csv.filename, /\.csv$/);
    assert.ok(csv.text.includes("类别,类型,标题,网址"), csv.text.split("\n")[0]);
    assert.equal(csv.text.split("\r\n").filter((row) => row.includes("免费中转站")).length, 3);
    assert.ok(!csv.text.includes("梯子 C"));

    await panelExport.click();
    const html = await chooseFormat(page, "html");
    assert.match(html.filename, /\.html$/);
    assert.match(html.text, /NETSCAPE-Bookmark-file-1/);
    assert.match(html.text, /https:\/\/a\.example\.com\//);
    assert.ok(!html.text.includes("c.example.com"));

    await panelExport.click();
    const json = await chooseFormat(page, "json");
    assert.match(json.filename, /\.json$/);
    const payload = JSON.parse(json.text);
    assert.equal(payload.name, "免费中转站");
    assert.equal(payload.bookmarks.length, 2);
    assert.equal(payload.notes.length, 1);
    assert.deepEqual(site.errors, []);
  } finally {
    await site.close();
  }
});

test("uncategorised items form their own export group", { timeout: 90000 }, async () => {
  const site = await fixture();
  try {
    const { page } = site;
    await pickCategory(page, "未分类");
    const md = await (async () => {
      await page.locator("#exportCurrentCategory").click();
      return chooseFormat(page, "markdown");
    })();
    assert.match(md.filename, /未分类/);
    assert.match(md.text, /未分类收藏/);
    assert.ok(!md.text.includes("中转站 A"));
    assert.deepEqual(site.errors, []);
  } finally {
    await site.close();
  }
});

test("header 分类导出 lists every group and exports the whole set", { timeout: 90000 }, async () => {
  const site = await fixture();
  try {
    const { page } = site;
    await page.evaluate(() => {
      const button = document.querySelector("#exportCategoryButton");
      if (button.closest("details")) button.closest("details").open = true;
    });
    await page.locator("#exportCategoryButton").click();
    await page.waitForFunction(() => document.querySelector("#actionDialog").open);
    const message = await page.locator("#actionDialogMessage").textContent();
    assert.match(message, /免费中转站/);
    assert.match(message, /梯子/);
    assert.match(message, /未分类/);
    await page.fill("#actionDialogInput", "");
    const downloads = [];
    page.on("download", (download) => downloads.push(download.suggestedFilename()));
    await page.click("#actionDialogConfirm");
    await page.waitForFunction(() => [...document.querySelectorAll("#toastMessage")].length >= 0);
    await page.waitForTimeout(800);
    assert.ok(downloads.length >= 3, JSON.stringify(downloads));
    assert.deepEqual(site.errors, []);
  } finally {
    await site.close();
  }
});