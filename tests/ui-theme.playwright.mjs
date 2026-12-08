import test from "node:test";
import assert from "node:assert/strict";
import { createServer } from "node:http";
import { readFile } from "node:fs/promises";
import { extname } from "node:path";
import { closeServer, launchChromium } from "./helpers/chromium.mjs";

const root = new URL(process.env.SPARKBOX_TEST_DIST === "1" ? "../dist/" : "../", import.meta.url);
const common = { category: "学习", tags: ["研究"], useCase: "研究", description: "夜间主题回归用的合成内容，长度足以覆盖两行描述。", note: "## 小标题\n\n- 列表项", visibility: "public", source: "remote", addedAt: "2026-10-20" };
const links = [
  { ...common, id: "a", title: "OpenAI 文档与 API 参考", url: "https://platform.openai.com/docs/overview", favorite: true },
  { ...common, id: "b", title: "Cloudflare Pages 函数与 D1 数据库", url: "https://developers.cloudflare.com/d1/", category: "开发" },
  { ...common, id: "c", title: "超长中文收藏标题用来确认卡片换行而不是撑破页面", url: "https://example.com/very/long/path?with=query", category: "测试" }
];
const notes = [
  { ...common, id: "n1", type: "note", title: "提示词整理", content: "# 结构\n\n- 角色", tags: ["提示词"] }
];

function contentType(file) {
  return { ".html": "text/html; charset=utf-8", ".js": "text/javascript; charset=utf-8", ".css": "text/css; charset=utf-8", ".svg": "image/svg+xml" }[extname(file).toLowerCase()] || "application/octet-stream";
}

async function fixture(options = {}) {
  const requests = [];
  const server = createServer(async (request, response) => {
    const path = new URL(request.url, "http://127.0.0.1").pathname;
    requests.push(path);
    if (path.startsWith("/api/")) {
      const data = path === "/api/links" ? { links }
        : path === "/api/notes" ? { notes }
        : path === "/api/admin/preferences" ? { preferences: { readingList: [], savedFilterViews: [] }, version: 0 }
        : path === "/api/daily" ? { topic: "ai", github: [], papers: [], words: { cet4: [], cet6: [] }, generatedAt: "" }
        : { authenticated: true, secrets: [] };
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
  const context = await browser.newContext({ viewport: { width: 1440, height: 950 }, serviceWorkers: "block", ...(options.colorScheme ? { colorScheme: options.colorScheme } : {}) });
  await context.route("**/*", (route) => new URL(route.request().url()).origin === origin ? route.continue() : route.abort());
  const page = await context.newPage();
  const errors = [];
  page.on("pageerror", (error) => errors.push(error.message));
  await page.goto(origin);
  await page.waitForSelector(".link-card");
  return { page, errors, requests, origin, async close() { await browser.close(); await closeServer(server); } };
}

async function readTheme(page) {
  return page.evaluate(() => ({
    theme: document.documentElement.dataset.theme,
    stored: localStorage.getItem("ai-links.theme.v1"),
    meta: document.querySelector('meta[name="theme-color"]').getAttribute("content"),
    scheme: getComputedStyle(document.documentElement).colorScheme,
    label: document.querySelector("#themeToggleButton").textContent.trim(),
    aria: document.querySelector("#themeToggleButton").getAttribute("aria-label"),
    body: getComputedStyle(document.body).backgroundColor
  }));
}

const auditNight = () => {
  const rgba = (color) => { const match = color.match(/rgba?\(([^)]+)\)/); if (!match) return null; const parts = match[1].split(/[,\s/]+/).filter(Boolean).map(Number); return { r: parts[0], g: parts[1], b: parts[2], a: parts.length > 3 ? parts[3] : 1 }; };
  const luminance = ({ r, g, b }) => { const channel = (value) => { value /= 255; return value <= 0.03928 ? value / 12.92 : Math.pow((value + 0.055) / 1.055, 2.4); }; return 0.2126 * channel(r) + 0.7152 * channel(g) + 0.0722 * channel(b); };
  const blend = (top, bottom) => ({ r: top.r * top.a + bottom.r * (1 - top.a), g: top.g * top.a + bottom.g * (1 - top.a), b: top.b * top.a + bottom.b * (1 - top.a), a: 1 });
  const backgroundOf = (element) => {
    let node = element, layer = null;
    while (node && node.nodeType === 1) {
      const color = rgba(getComputedStyle(node).backgroundColor);
      if (color && color.a > 0) { layer = layer ? blend(layer, color) : color; if (color.a >= 1) return layer; }
      node = node.parentElement;
    }
    if (layer && layer.a < 1) layer = blend(layer, { r: 255, g: 255, b: 255, a: 1 });
    return layer || { r: 255, g: 255, b: 255, a: 1 };
  };
  const isVisible = (element) => { const rect = element.getBoundingClientRect(); const style = getComputedStyle(element); return rect.width > 0 && rect.height > 0 && style.visibility !== "hidden" && style.display !== "none" && Number(style.opacity) > 0.05; };
  const skip = "canvas, svg, img, .qr-canvas-wrap, .qr-tool-preview, .card-placeholder, .preview-placeholder";
  const scope = document.querySelector("dialog[open]") || document.body;
  const lightSurfaces = [];
  const lowContrast = [];
  for (const element of scope.querySelectorAll("*")) {
    if (element.closest(skip) || element.tagName === "DIALOG" || !isVisible(element)) continue;
    const rect = element.getBoundingClientRect();
    const area = rect.width * rect.height;
    const style = getComputedStyle(element);
    const own = rgba(style.backgroundColor);
    const background = backgroundOf(element);
    const max = Math.max(background.r, background.g, background.b);
    const min = Math.min(background.r, background.g, background.b);
    const saturation = max > 0 ? (max - min) / max : 0;
    if (area > 1400 && own && own.a > 0.2 && luminance(background) > 0.42 && saturation < 0.2) {
      lightSurfaces.push({ tag: element.tagName, cls: String(element.className).slice(0, 40), bg: style.backgroundColor });
    }
    const hasText = [...element.childNodes].some((node) => node.nodeType === 3 && node.textContent.trim());
    if (!hasText) continue;
    const foreground = rgba(style.color);
    if (!foreground) continue;
    const textColor = foreground.a < 1 ? blend(foreground, background) : foreground;
    const ratio = (Math.max(luminance(textColor), luminance(background)) + 0.05) / (Math.min(luminance(textColor), luminance(background)) + 0.05);
    const size = parseFloat(style.fontSize);
    const large = size >= 24 || (size >= 18.66 && parseInt(style.fontWeight, 10) >= 700);
    if (ratio < (large ? 3 : 4.5)) {
      lowContrast.push({ tag: element.tagName, cls: String(element.className).slice(0, 34), text: element.textContent.trim().slice(0, 20), ratio: Math.round(ratio * 100) / 100 });
    }
  }
  return { lightSurfaces: lightSurfaces.slice(0, 8), lowContrast: lowContrast.slice(0, 8) };
};

test("first visit follows the system color scheme without pinning a theme", { timeout: 60000 }, async () => {
  const site = await fixture({ colorScheme: "dark" });
  try {
    const { page } = site;
    const initial = await readTheme(page);
    assert.equal(initial.theme, "night");
    assert.equal(initial.stored, null);
    assert.equal(initial.meta, "#0a0f14");
    assert.equal(initial.scheme, "dark");
    await page.click("#themeToggleButton");
    const afterToggle = await readTheme(page);
    assert.equal(afterToggle.theme, "classic");
    assert.equal(afterToggle.stored, "classic");
    assert.deepEqual(site.errors, []);
  } finally {
    await site.close();
  }
});

test("theme toggle cycles system, classic, night, and obsession", { timeout: 60000 }, async () => {
  const site = await fixture();
  try {
    const { page } = site;
    const first = await readTheme(page);
    assert.equal(first.theme, "obsession");
    assert.equal(first.stored, null);
    assert.equal(first.meta, "#f8d84a");
    assert.match(first.aria, /当前主题：跟随系统/);

    await page.click("#themeToggleButton");
    const second = await readTheme(page);
    assert.equal(second.theme, "classic");
    assert.equal(second.meta, "#f6f7f9");
    assert.equal(second.stored, "classic");

    await page.click("#themeToggleButton");
    const third = await readTheme(page);
    assert.equal(third.theme, "night");
    assert.equal(third.stored, "night");
    assert.equal(third.meta, "#0a0f14");
    assert.equal(third.scheme, "dark");
    assert.match(third.aria, /当前主题：夜间主题/);
    assert.equal(third.label.includes("电气主题"), true, third.label);

    await page.click("#themeToggleButton");
    const fourth = await readTheme(page);
    assert.equal(fourth.theme, "obsession");
    assert.equal(fourth.stored, "obsession");

    await page.click("#themeToggleButton");
    const fifth = await readTheme(page);
    assert.equal(fifth.theme, "obsession");
    assert.equal(fifth.stored, "system");
    assert.match(fifth.aria, /当前主题：跟随系统/);

    await page.emulateMedia({ colorScheme: "dark" });
    await page.waitForFunction(() => document.documentElement.dataset.theme === "night");
    const systemDark = await readTheme(page);
    assert.equal(systemDark.theme, "night");
    assert.equal(systemDark.stored, "system");
    assert.equal(systemDark.meta, "#0a0f14");

    await page.emulateMedia({ colorScheme: "light" });
    await page.waitForFunction(() => document.documentElement.dataset.theme === "obsession");

    await page.reload();
    await page.waitForSelector(".link-card");
    const persisted = await readTheme(page);
    assert.equal(persisted.theme, "obsession");
    assert.equal(persisted.stored, "system");
    assert.deepEqual(site.errors, []);
  } finally {
    await site.close();
  }
});

test("night palette keeps neutral surfaces dark and text above AA contrast", { timeout: 90000 }, async () => {
  const site = await fixture();
  try {
    const { page } = site;
    await page.evaluate(() => { localStorage.setItem("ai-links.theme.v1", "night"); });
    await page.reload();
    await page.waitForSelector(".link-card");
    await page.waitForTimeout(200);

    const pageAudit = await page.evaluate(auditNight);
    assert.deepEqual(pageAudit.lightSurfaces, []);
    assert.deepEqual(pageAudit.lowContrast, []);

    await page.keyboard.press("Control+k");
    await page.waitForFunction(() => document.querySelector("#quickLauncherDialog").open);
    const paletteAudit = await page.evaluate(auditNight);
    assert.deepEqual(paletteAudit.lightSurfaces, []);
    assert.deepEqual(paletteAudit.lowContrast, []);
    await page.keyboard.press("Escape");

    await page.evaluate(() => { globalThis.__sparkboxRuntime.openDialog(); });
    await page.waitForFunction(() => document.querySelector("#linkDialog").open);
    const dialogAudit = await page.evaluate(auditNight);
    assert.deepEqual(dialogAudit.lightSurfaces, []);
    assert.deepEqual(dialogAudit.lowContrast, []);
    await page.evaluate(() => document.querySelector("#linkDialog").close());

    const cardBackground = await page.evaluate(() => getComputedStyle(document.querySelector(".link-card")).backgroundColor);
    const match = cardBackground.match(/\d+/g).map(Number);
    assert.ok(match[0] < 60 && match[1] < 60 && match[2] < 60, cardBackground);
    assert.deepEqual(site.errors, []);
  } finally {
    await site.close();
  }
});

test("mobile keeps a reachable theme control inside the more menu", { timeout: 60000 }, async () => {
  const site = await fixture();
  try {
    const { page } = site;
    await page.setViewportSize({ width: 390, height: 844 });
    await page.reload();
    await page.waitForSelector(".link-card");
    const visibility = await page.evaluate(() => ({
      topbar: getComputedStyle(document.querySelector("#themeToggleButton")).display,
      menu: getComputedStyle(document.querySelector("#mobileThemeToggle")).display,
      menuHeight: document.querySelector("#mobileThemeToggle").getBoundingClientRect().height
    }));
    assert.equal(visibility.topbar, "none");
    assert.notEqual(visibility.menu, "none");
    assert.ok(visibility.menuHeight >= 32, JSON.stringify(visibility));

    await page.click("#topbarMoreMenu summary");
    await page.click("#mobileThemeToggle");
    const theme = await page.evaluate(() => document.documentElement.dataset.theme);
    assert.equal(theme, "classic");
    assert.deepEqual(site.errors, []);
  } finally {
    await site.close();
  }
});

test("theme boot sets the palette before application scripts run", { timeout: 60000 }, async () => {
  const site = await fixture({ colorScheme: "dark" });
  try {
    const { page } = site;
    await page.route("**/src/**", (route) => route.abort());
    await page.route("**/app.js", (route) => route.abort());
    await page.reload({ waitUntil: "load" });
    const systemDark = await page.evaluate(() => document.documentElement.dataset.theme);
    assert.equal(systemDark, "night");

    await page.evaluate(() => localStorage.setItem("ai-links.theme.v1", "classic"));
    await page.reload({ waitUntil: "load" });
    assert.equal(await page.evaluate(() => document.documentElement.dataset.theme), "classic");

    await page.evaluate(() => localStorage.setItem("ai-links.theme.v1", "system"));
    await page.reload({ waitUntil: "load" });
    assert.equal(await page.evaluate(() => document.documentElement.dataset.theme), "night");

    await page.emulateMedia({ colorScheme: "light" });
    await page.reload({ waitUntil: "load" });
    assert.equal(await page.evaluate(() => document.documentElement.dataset.theme), "obsession");
  } finally {
    await site.close();
  }
});

test("offline shell follows the system theme and avoids inline handlers", { timeout: 60000 }, async () => {
  const site = await fixture({ colorScheme: "dark" });
  try {
    const { page } = site;
    await page.goto(site.origin + "/offline.html");
    const shell = await page.evaluate(() => {
      const html = getComputedStyle(document.documentElement);
      const main = getComputedStyle(document.querySelector("main"));
      const link = document.querySelector("a.reconnect");
      return {
        scheme: html.colorScheme,
        background: html.backgroundColor,
        panel: main.backgroundColor,
        reconnect: link ? link.getAttribute("href") : null,
        inlineHandlers: document.querySelectorAll("[onclick], [onload], [onerror]").length
      };
    });
    assert.equal(shell.scheme, "dark");
    const rgb = shell.background.match(/\d+/g).map(Number);
    assert.ok(rgb[0] < 40 && rgb[1] < 40 && rgb[2] < 40, shell.background);
    assert.equal(shell.reconnect, "./");
    assert.equal(shell.inlineHandlers, 0);
  } finally {
    await site.close();
  }
});

test("radar without a cached word date does not throw", { timeout: 60000 }, async () => {
  const site = await fixture();
  try {
    const { page } = site;
    await page.click("#openDailyRadarButton");
    await page.waitForFunction(() => document.querySelector("#dailyRadarDialog").open);
    await page.waitForTimeout(500);
    assert.equal(await page.locator("#dailyRadarDialog").evaluate((dialog) => dialog.open), true);
    assert.deepEqual(site.errors, []);
  } finally {
    await site.close();
  }
});
