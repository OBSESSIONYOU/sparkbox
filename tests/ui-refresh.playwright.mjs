import test from "node:test";
import assert from "node:assert/strict";
import { createServer } from "node:http";
import { readFile } from "node:fs/promises";
import { extname } from "node:path";
import { fileURLToPath } from "node:url";
import { closeServer, launchChromium } from "./helpers/chromium.mjs";

const root = new URL(process.env.SPARKBOX_TEST_DIST === "1" ? "../dist/" : "../", import.meta.url);
const noteBase = { category: "学习", tags: ["研究"], useCase: "研究", description: "合成界面测试内容", visibility: "public", source: "remote", addedAt: "2026-10-22" };
const notes = [
  { ...noteBase, id: "note-a", type: "note", title: "研究笔记 A", content: "第一份笔记正文", favorite: false },
  { ...noteBase, id: "note-b", type: "note", title: "研究笔记 B", content: "第二份笔记正文", favorite: false }
];
const links = [
  { ...noteBase, id: "link-a", title: "示例收藏 A", url: "https://example.com/a", favorite: true },
  { ...noteBase, id: "link-b", title: "示例收藏 B", url: "https://example.com/b", favorite: false }
];

function contentType(file) {
  return { ".html": "text/html; charset=utf-8", ".js": "text/javascript; charset=utf-8", ".css": "text/css; charset=utf-8", ".svg": "image/svg+xml" }[extname(file).toLowerCase()] || "application/octet-stream";
}

async function fixture(options = {}) {
  let mutableLinks = options.mutable ? links.map((link) => ({ ...link })) : null;
  const server = createServer(async (request, response) => {
    const path = new URL(request.url, "http://127.0.0.1").pathname;
    if (path.startsWith("/api/")) {
      if (path === "/api/links" && options.delayLinks) {
        await new Promise((resolve) => setTimeout(resolve, options.delayLinks));
      }
      if (options.mutable && path.startsWith("/api/links/") && request.method === "DELETE") {
        const id = decodeURIComponent(path.split("/").pop());
        mutableLinks = mutableLinks.filter((link) => link.id !== id);
        response.writeHead(200, { "Content-Type": "application/json" });
        response.end(JSON.stringify({ ok: true }));
        return;
      }
      if (options.mutable && path === "/api/links" && request.method === "POST") {
        const chunks = [];
        for await (const chunk of request) chunks.push(chunk);
        const body = JSON.parse(Buffer.concat(chunks).toString("utf8") || "{}");
        const link = { ...body, id: body.id || "restored-" + Date.now(), source: "remote" };
        mutableLinks.push(link);
        response.writeHead(200, { "Content-Type": "application/json" });
        response.end(JSON.stringify({ link }));
        return;
      }
      const data = path === "/api/links" ? { links: options.mutable ? mutableLinks : options.seedLinks === false || options.empty ? [] : links }
        : path === "/api/notes" ? { notes: options.empty ? [] : notes }
        : path === "/api/admin/preferences" ? { preferences: { readingList: [], savedFilterViews: [] }, version: 0 }
        : { authenticated: false, secrets: [] };
      response.writeHead(200, { "Content-Type": "application/json", "Cache-Control": "no-store" });
      response.end(JSON.stringify(data));
      return;
    }
    if (path === "/links-data.js" && (options.seedLinks === false || options.empty)) {
      response.writeHead(200, { "Content-Type": "text/javascript; charset=utf-8" });
      response.end("window.AI_LINKS = [];\n");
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
  const context = await browser.newContext({ viewport: { width: 1440, height: 950 }, serviceWorkers: "block" });
  if (options.admin) {
    await context.addInitScript(() => sessionStorage.setItem("ai-links.admin-token.v1", "synthetic-admin"));
  }
  await context.route("**/*", (route) => new URL(route.request().url()).origin === origin ? route.continue() : route.abort());
  const page = await context.newPage();
  const errors = [];
  page.on("pageerror", (error) => errors.push(error.message));
  await page.goto(origin);
  return {
    page,
    errors,
    origin,
    async close() {
      await browser.close();
      await closeServer(server);
    }
  };
}

test("command palette groups results and Enter opens the highlighted row", { timeout: 60000 }, async () => {
  const site = await fixture();
  try {
    const { page } = site;
    await page.waitForSelector("#linkGrid .link-card");
    await page.keyboard.press("Control+k");
    await page.waitForFunction(() => document.querySelector("#quickLauncherDialog").open);

    const input = page.locator("#quickLauncherInput");
    assert.equal(await input.getAttribute("role"), "combobox");
    assert.equal(await input.getAttribute("aria-expanded"), "true");
    await input.fill("研究笔记");

    const state = await page.evaluate(() => {
      const rows = [...document.querySelectorAll(".launcher-item")];
      return {
        sections: [...document.querySelectorAll(".launcher-section-title")].map((node) => node.textContent),
        rows: rows.length,
        activeIndex: rows.findIndex((row) => row.classList.contains("is-active")),
        selected: rows.filter((row) => row.getAttribute("aria-selected") === "true").length,
        activeDescendant: document.querySelector("#quickLauncherInput").getAttribute("aria-activedescendant"),
        firstRowId: rows[0] && rows[0].id
      };
    });
    assert.deepEqual(state.sections, ["笔记"], JSON.stringify(state));
    assert.equal(state.rows, 2);
    assert.equal(state.activeIndex, 0);
    assert.equal(state.selected, 1);
    assert.equal(state.activeDescendant, state.firstRowId);

    await page.keyboard.press("ArrowDown");
    const moved = await page.evaluate(() => {
      const rows = [...document.querySelectorAll(".launcher-item")];
      return {
        activeIndex: rows.findIndex((row) => row.classList.contains("is-active")),
        activeDescendant: document.querySelector("#quickLauncherInput").getAttribute("aria-activedescendant")
      };
    });
    assert.equal(moved.activeIndex, 1);
    assert.equal(moved.activeDescendant, "launcher-option-1");

    await page.keyboard.press("Enter");
    await page.waitForFunction(() => document.querySelector("#actionDialog").open);
    assert.match(await page.locator("#actionDialogMessage").textContent(), /第二份笔记正文/);
    await page.waitForFunction(() => !document.querySelector("#quickLauncherDialog").open);
    assert.equal(await input.getAttribute("aria-expanded"), "false");
    assert.deepEqual(site.errors, []);
  } finally {
    await site.close();
  }
});

test("command palette keeps one section per kind and constant row height", { timeout: 60000 }, async () => {
  const site = await fixture();
  try {
    const { page } = site;
    await page.waitForSelector("#linkGrid .link-card");
    await page.keyboard.press("Control+k");
    await page.waitForFunction(() => document.querySelector("#quickLauncherDialog").open);
    const layout = await page.evaluate(() => {
      const headings = [...document.querySelectorAll(".launcher-section-title")].map((node) => node.textContent);
      const rows = [...document.querySelectorAll(".launcher-item")].map((row) => Math.round(row.getBoundingClientRect().height));
      const input = document.querySelector("#quickLauncherInput").getBoundingClientRect();
      const dialog = document.querySelector("#quickLauncherDialog").getBoundingClientRect();
      return { headings, unique: new Set(headings).size === headings.length, rows, inputHeight: Math.round(input.height), dialogTop: Math.round(dialog.top) };
    });
    assert.equal(layout.unique, true, JSON.stringify(layout.headings));
    assert.ok(layout.headings.length >= 3, JSON.stringify(layout.headings));
    assert.ok(layout.rows.length >= 6);
    const commandRows = await page.evaluate(() => {
      const group = [...document.querySelectorAll(".launcher-section")].find(
        (section) => section.querySelector(".launcher-section-title")?.textContent === "命令"
      );
      return group ? group.querySelectorAll(".launcher-item").length : 0;
    });
    assert.ok(commandRows > 0 && commandRows <= 6, String(commandRows));
    assert.ok(layout.rows.every((height) => height >= 44), JSON.stringify(layout.rows));
    assert.ok(layout.inputHeight >= 47, String(layout.inputHeight));
    assert.ok(layout.dialogTop > 0 && layout.dialogTop < 160, String(layout.dialogTop));
    await page.keyboard.press("Escape");
    assert.deepEqual(site.errors, []);
  } finally {
    await site.close();
  }
});

test("command palette executes actions and hides admin-only commands", { timeout: 60000 }, async () => {
  const site = await fixture();
  try {
    const { page } = site;
    await page.waitForSelector("#linkGrid .link-card");
    await page.keyboard.press("Control+k");
    await page.waitForFunction(() => document.querySelector("#quickLauncherDialog").open);
    assert.equal(await page.locator(".launcher-section-title").filter({ hasText: "命令" }).count(), 1);

    await page.locator("#quickLauncherInput").fill("切换主题");
    const headings = await page.locator(".launcher-section-title").allTextContents();
    assert.deepEqual(headings, ["命令"]);
    await page.keyboard.press("Enter");
    await page.waitForFunction(() => !document.querySelector("#quickLauncherDialog").open);
    assert.equal(await page.evaluate(() => document.documentElement.dataset.theme), "classic");

    await page.keyboard.press("Control+k");
    await page.locator("#quickLauncherInput").fill("写一篇独立笔记");
    await page.waitForTimeout(120);
    assert.match(await page.locator("#quickLauncherResults").textContent(), /没有匹配/);
    await page.keyboard.press("Escape");
    assert.deepEqual(site.errors, []);
  } finally {
    await site.close();
  }
});

test("administrator palette exposes the write-note command", { timeout: 60000 }, async () => {
  const site = await fixture({ admin: true });
  try {
    const { page } = site;
    await page.waitForSelector("#linkGrid .link-card");
    await page.keyboard.press("Control+k");
    await page.locator("#quickLauncherInput").fill("写一篇独立笔记");
    await page.waitForTimeout(120);
    assert.deepEqual(await page.locator(".launcher-section-title").allTextContents(), ["命令"]);
    await page.keyboard.press("Enter");
    await page.waitForFunction(() => document.querySelector("#noteDialog").open);
    await page.keyboard.press("Escape");
    assert.deepEqual(site.errors, []);
  } finally {
    await site.close();
  }
});

test("palette promotes recently used entries without duplicating them", { timeout: 60000 }, async () => {
  const site = await fixture();
  try {
    const { page } = site;
    await page.waitForSelector("#linkGrid .link-card");
    await page.keyboard.press("Control+k");
    await page.locator("#quickLauncherInput").fill("研究笔记 A");
    await page.keyboard.press("Enter");
    await page.waitForFunction(() => document.querySelector("#actionDialog").open);
    await page.keyboard.press("Escape");
    await page.waitForFunction(() => !document.querySelector("#actionDialog").open);

    await page.keyboard.press("Control+k");
    await page.waitForTimeout(150);
    const sections = await page.locator(".launcher-section-title").allTextContents();
    assert.equal(sections[0], "最近使用");
    const firstRow = await page.locator(".launcher-item").first().textContent();
    assert.match(firstRow, /研究笔记 A/);
    assert.equal(await page.locator(".launcher-item", { hasText: "研究笔记 A" }).count(), 1);

    await page.locator("#quickLauncherInput").fill("示例");
    await page.waitForTimeout(120);
    assert.equal((await page.locator(".launcher-section-title").allTextContents()).includes("最近使用"), false);

    await page.reload();
    await page.waitForSelector("#linkGrid .link-card");
    await page.keyboard.press("Control+k");
    await page.waitForTimeout(150);
    assert.equal((await page.locator(".launcher-section-title").allTextContents())[0], "最近使用");
    await page.locator(".launcher-clear-recent").click();
    await page.waitForTimeout(120);
    assert.equal((await page.locator(".launcher-section-title").allTextContents()).includes("最近使用"), false);
    assert.equal(await page.evaluate(() => localStorage.getItem("sparkbox.launcher-recent.v1")), "[]");
    assert.equal(await page.locator("#quickLauncherDialog").evaluate((dialog) => dialog.open), true);
    await page.keyboard.press("Escape");
    assert.deepEqual(site.errors, []);
  } finally {
    await site.close();
  }
});

test("palette commands set theme, density, and help directly", { timeout: 60000 }, async () => {
  const site = await fixture();
  try {
    const { page } = site;
    await page.waitForSelector("#linkGrid .link-card");
    const runCommand = async (query) => {
      await page.keyboard.press("Control+k");
      await page.locator("#quickLauncherInput").fill(query);
      await page.waitForTimeout(100);
      await page.keyboard.press("Enter");
      await page.waitForFunction(() => !document.querySelector("#quickLauncherDialog").open);
    };

    await runCommand("主题：夜间");
    assert.equal(await page.evaluate(() => document.documentElement.dataset.theme), "night");
    assert.equal(await page.evaluate(() => localStorage.getItem("ai-links.theme.v1")), "night");

    await runCommand("切换紧凑视图");
    assert.equal(
      await page.locator("#linkGrid").evaluate((grid) => grid.classList.contains("is-compact")),
      true
    );

    await runCommand("打开键盘快捷键");
    await page.waitForFunction(() => document.querySelector("#shortcutsDialog").open);
    await page.keyboard.press("Escape");
    await page.waitForFunction(() => !document.querySelector("#shortcutsDialog").open);

    await runCommand("清空最近使用");
    assert.equal(
      await page.evaluate(() => localStorage.getItem("sparkbox.launcher-recent.v1")),
      "[]"
    );
    await page.keyboard.press("Control+k");
    await page.waitForTimeout(120);
    assert.equal(
      (await page.locator(".launcher-section-title").allTextContents()).includes("最近使用"),
      false
    );
    await page.keyboard.press("Escape");
    assert.deepEqual(site.errors, []);
  } finally {
    await site.close();
  }
});

test("toast actions run once and dismiss the toast", { timeout: 60000 }, async () => {
  const site = await fixture();
  try {
    const { page } = site;
    await page.waitForSelector(".link-card");
    await page.evaluate(() => {
      window.__toastClicks = 0;
      globalThis.__sparkboxRuntime.showToast("测试提示", 6000, {
        label: "撤销",
        onClick: () => { window.__toastClicks += 1; }
      });
    });
    await page.waitForFunction(() => !document.querySelector("#toast").hidden);
    assert.match(await page.locator("#toast").textContent(), /测试提示/);
    assert.equal(await page.locator("#toastAction").textContent(), "撤销");
    await page.locator("#toastAction").click();
    assert.equal(await page.evaluate(() => window.__toastClicks), 1);
    assert.equal(await page.locator("#toast").isVisible(), false);
    assert.deepEqual(site.errors, []);
  } finally {
    await site.close();
  }
});

test("deleting a remote link offers an undo that restores it", { timeout: 60000 }, async () => {
  const site = await fixture({ admin: true, mutable: true });
  try {
    const { page } = site;
    await page.waitForSelector(".link-card");
    const before = await page.locator(".link-card").count();
    const card = page.locator(".link-card").first();
    await card.locator(".card-more > summary").click();
    await card.locator(".delete-button").click();
    await page.waitForFunction(() => document.querySelector("#actionDialog").open);
    await page.locator("#actionDialogConfirm").click();
    await page.waitForFunction(() => {
      const toast = document.querySelector("#toast");
      return toast && !toast.hidden && toast.textContent.includes("撤销");
    });
    await page.locator("#toastAction").click();
    await page.waitForFunction(() => document.querySelector("#toast").textContent.includes("已恢复"));
    await page.waitForFunction((expected) => document.querySelectorAll(".link-card").length === expected, before);
    assert.equal(await page.locator(".link-card").count(), before);
    assert.deepEqual(site.errors, []);
  } finally {
    await site.close();
  }
});

test("search clear button clears the query and returns focus", { timeout: 60000 }, async () => {
  const site = await fixture();
  try {
    const { page } = site;
    await page.waitForSelector("#linkGrid .link-card");
    assert.equal(await page.locator("#clearSearchButton").isVisible(), false);
    await page.locator("#searchInput").fill("OpenAI");
    assert.equal(await page.locator("#clearSearchButton").isVisible(), true);
    await page.locator("#clearSearchButton").click();
    assert.equal(await page.locator("#searchInput").inputValue(), "");
    assert.equal(await page.locator("#clearSearchButton").isVisible(), false);
    assert.equal(await page.evaluate(() => document.activeElement.id), "searchInput");
    assert.ok(await page.locator("#linkGrid .link-card").count() >= 1);
    assert.deepEqual(site.errors, []);
  } finally {
    await site.close();
  }
});

test("an empty collection points at the first action", { timeout: 60000 }, async () => {
  const site = await fixture({ empty: true });
  try {
    const { page } = site;
    await page.waitForFunction(() => {
      const state = document.querySelector("#emptyState");
      return state && !state.hidden;
    });
    assert.equal(await page.locator("#emptyAddLink").isVisible(), true);
    assert.equal(await page.locator("#emptyWriteNote").isVisible(), false);
    assert.equal(await page.locator("#emptyClearFilters").isVisible(), false);
    await page.locator("#emptyAddLink").click();
    await page.waitForFunction(() => document.querySelector("#smartDialog").open);
    await page.keyboard.press("Escape");
    assert.deepEqual(site.errors, []);
  } finally {
    await site.close();
  }
});

test("question mark opens the keyboard shortcut sheet", { timeout: 60000 }, async () => {
  const site = await fixture();
  try {
    const { page } = site;
    await page.waitForSelector("#linkGrid .link-card");
    await page.evaluate(() => document.body.focus());
    await page.keyboard.press("Shift+/");
    await page.waitForFunction(() => document.querySelector("#shortcutsDialog").open);
    assert.ok(await page.locator(".shortcut-row").count() >= 6);
    assert.match(await page.locator("#shortcutsDialog").textContent(), /打开命令面板/);
    assert.match(await page.locator("#shortcutsDialog").textContent(), /Ctrl/);
    await page.keyboard.press("Escape");
    await page.waitForFunction(() => !document.querySelector("#shortcutsDialog").open);

    await page.locator("#searchInput").click();
    await page.keyboard.type("?");
    assert.match(await page.locator("#searchInput").inputValue(), /\?/);
    assert.equal(await page.locator("#shortcutsDialog").evaluate((dialog) => dialog.open), false);
    await page.locator("#searchInput").fill("");

    await page.evaluate(() => document.querySelector("#openShortcutsDialog").click());
    await page.waitForFunction(() => document.querySelector("#shortcutsDialog").open);
    await page.locator("#closeShortcutsDialog").click();
    await page.waitForFunction(() => !document.querySelector("#shortcutsDialog").open);
    assert.deepEqual(site.errors, []);
  } finally {
    await site.close();
  }
});

test("cold start renders skeletons instead of a blank collection", { timeout: 60000 }, async () => {
  const site = await fixture({ seedLinks: false, delayLinks: 600 });
  try {
    const { page } = site;
    await page.waitForSelector(".skeleton-card", { timeout: 10000 });
    const skeletons = await page.evaluate(() => {
      const cards = [...document.querySelectorAll(".skeleton-card")];
      return { count: cards.length, visible: cards.every((card) => card.getBoundingClientRect().height > 200), ariaHidden: cards.every((card) => card.getAttribute("aria-hidden") === "true") };
    });
    assert.ok(skeletons.count >= 3, JSON.stringify(skeletons));
    assert.equal(skeletons.visible, true);
    assert.equal(skeletons.ariaHidden, true);
    await page.waitForSelector("#linkGrid .link-card");
    assert.equal(await page.locator(".skeleton-card").count(), 0);
    assert.deepEqual(site.errors, []);
  } finally {
    await site.close();
  }
});

test("mobile navigation uses icon controls with a visible current state", { timeout: 60000 }, async () => {
  const site = await fixture();
  try {
    const { page } = site;
    await page.setViewportSize({ width: 390, height: 844 });
    await page.reload();
    await page.waitForSelector(".link-card");
    const nav = await page.evaluate(() => {
      const bar = document.querySelector("#mobileBottomNav");
      const buttons = [...bar.querySelectorAll("[data-mobile-action]")];
      const cs = getComputedStyle(bar);
      return {
        svg: bar.querySelectorAll("svg").length,
        height: Math.round(bar.getBoundingClientRect().height),
        blur: cs.backdropFilter,
        docWidth: document.documentElement.scrollWidth,
        winWidth: innerWidth,
        buttons: buttons.map((button) => {
          const box = button.getBoundingClientRect();
          const icon = button.querySelector(".nav-icon");
          const label = button.querySelector(".nav-label");
          return {
            action: button.dataset.mobileAction,
            height: Math.round(box.height),
            width: Math.round(box.width),
            current: button.getAttribute("aria-current"),
            iconBackground: icon ? getComputedStyle(icon).backgroundColor : "",
            labelColor: label ? getComputedStyle(label).color : ""
          };
        })
      };
    });
    assert.equal(nav.svg, 4);
    assert.ok(nav.height >= 48 && nav.height <= 76, String(nav.height));
    assert.match(nav.blur, /blur/);
    assert.ok(nav.docWidth <= nav.winWidth);
    for (const button of nav.buttons) {
      assert.ok(button.height >= 44, JSON.stringify(button));
      assert.ok(button.width >= 44, JSON.stringify(button));
      assert.ok(/^rgb\(/.test(button.labelColor), JSON.stringify(button));
    }
    const home = nav.buttons.find((button) => button.action === "home");
    assert.equal(home.current, "page");
    assert.notEqual(home.iconBackground, "rgba(0, 0, 0, 0)");
    assert.deepEqual(site.errors, []);
  } finally {
    await site.close();
  }
});

test("skip link and keyboard focus rings are visible", { timeout: 60000 }, async () => {
  const site = await fixture();
  try {
    const { page } = site;
    await page.waitForSelector(".link-card");
    await page.keyboard.press("Tab");
    const first = await page.evaluate(() => {
      const element = document.activeElement;
      const style = getComputedStyle(element);
      return { cls: String(element.className), href: element.getAttribute("href"), transform: style.transform };
    });
    assert.equal(first.cls, "skip-link");
    assert.equal(first.href, "#mainContent");

    let focus = { tag: "" };
    for (let index = 0; index < 12 && focus.tag !== "SUMMARY"; index += 1) {
      await page.keyboard.press("Tab");
      focus = await page.evaluate(() => {
        const element = document.activeElement;
        const style = getComputedStyle(element);
        return { tag: element.tagName, outline: style.outlineStyle, width: style.outlineWidth, color: style.outlineColor };
      });
    }
    assert.equal(focus.tag, "SUMMARY");
    assert.equal(focus.outline, "solid");
    assert.equal(focus.width, "2px");
    assert.match(focus.color, /rgb/);
    assert.deepEqual(site.errors, []);
  } finally {
    await site.close();
  }
});

test("slash focuses search and Escape clears the query", { timeout: 60000 }, async () => {
  const site = await fixture();
  try {
    const { page } = site;
    await page.waitForSelector("#linkGrid .link-card");
    await page.evaluate(() => document.body.focus());
    await page.keyboard.press("/");
    assert.equal(await page.evaluate(() => document.activeElement.id), "searchInput");
    await page.keyboard.type("OpenAI");
    assert.equal(await page.locator("#searchInput").inputValue(), "OpenAI");
    await page.keyboard.press("/");
    assert.equal(await page.locator("#searchInput").inputValue(), "OpenAI/");
    await page.keyboard.press("Escape");
    assert.equal(await page.locator("#searchInput").inputValue(), "");
    assert.ok(await page.locator("#linkGrid .link-card").count() >= 1);
    assert.deepEqual(site.errors, []);
  } finally {
    await site.close();
  }
});

test("cards keep one type scale and no clipped actions at narrow widths", { timeout: 60000 }, async () => {
  const site = await fixture();
  try {
    const { page } = site;
    await page.setViewportSize({ width: 320, height: 800 });
    await page.reload();
    await page.waitForSelector(".link-card");
    const metrics = await page.evaluate(() => {
      const card = document.querySelector(".link-card");
      const sizes = new Set();
      document.querySelectorAll(".link-card :is(h3, .card-host, .card-description, .card-tag, .category-pill, .type-mark)").forEach((element) => {
        if (element.textContent.trim()) sizes.add(getComputedStyle(element).fontSize);
      });
      const actions = [...card.querySelectorAll(".card-actions > *")].filter((element) => element.checkVisibility ? element.checkVisibility() : true);
      return {
        sizes: [...sizes].sort(),
        titleSize: getComputedStyle(card.querySelector("h3")).fontSize,
        hostSize: getComputedStyle(card.querySelector(".card-host")).fontSize,
        docWidth: document.documentElement.scrollWidth,
        winWidth: innerWidth,
        actions: actions.map((element) => ({ text: element.textContent.trim().slice(0, 8), overflow: element.scrollWidth - element.clientWidth }))
      };
    });
    assert.ok(metrics.sizes.length <= 6, JSON.stringify(metrics.sizes));
    // The scale is anchored to a 17px root: title ~18px, metadata ~13.8px.
    const titleSize = parseFloat(metrics.titleSize);
    const hostSize = parseFloat(metrics.hostSize);
    assert.ok(titleSize >= 17.5 && titleSize <= 19, "title size " + metrics.titleSize);
    assert.ok(hostSize >= 13 && hostSize <= 15, "host size " + metrics.hostSize);
    assert.ok(metrics.docWidth <= metrics.winWidth);
    for (const action of metrics.actions) {
      assert.ok(action.overflow <= 1, JSON.stringify(action));
    }
    assert.deepEqual(site.errors, []);
  } finally {
    await site.close();
  }
});
