import test from "node:test";
import assert from "node:assert/strict";
import { createServer } from "node:http";
import { existsSync } from "node:fs";
import { mkdir, readFile } from "node:fs/promises";
import { extname, join } from "node:path";
import { fileURLToPath } from "node:url";
import { dirname, resolve } from "node:path";

const __dirname = dirname(fileURLToPath(import.meta.url));
const root = resolve(__dirname, "..");
const staticRoot = process.env.SPARKBOX_TEST_DIST === "1" ? join(root, "dist") : root;
const tinyPng = Buffer.from(
  "iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAYAAAAfFcSJAAAADUlEQVR42mP8z8BQDwAFgwJ/lxH5yAAAAABJRU5ErkJggg==",
  "base64"
);
const regressionLongLinkUrl = "https://example.com/reading/path?utm_source=sparkbox&view=full";

const playwright = await import("playwright").catch(function (error) {
  throw new Error("Playwright is not installed. Run npm install before npm run test:smoke. " + error.message);
});

function getSystemChromiumExecutable() {
  return [
    "C:\\Program Files\\Google\\Chrome\\Application\\chrome.exe",
    "C:\\Program Files (x86)\\Google\\Chrome\\Application\\chrome.exe",
    "C:\\Program Files\\Microsoft\\Edge\\Application\\msedge.exe",
    "C:\\Program Files (x86)\\Microsoft\\Edge\\Application\\msedge.exe"
  ].find((candidate) => existsSync(candidate));
}

function contentType(filePath) {
  const ext = extname(filePath).toLowerCase();
  if (ext === ".html") return "text/html; charset=utf-8";
  if (ext === ".js") return "text/javascript; charset=utf-8";
  if (ext === ".css") return "text/css; charset=utf-8";
  if (ext === ".svg") return "image/svg+xml";
  if (ext === ".webmanifest") return "application/manifest+json; charset=utf-8";
  return "application/octet-stream";
}

async function startStaticServer() {
  let azureLink = {
    id: "azure-home",
    title: "Azure Portal",
    url: "https://portal.azure.com/#view/HubsExtension/BrowseResource",
    category: "云服务",
    tags: ["Azure"],
    useCase: "云服务",
    description: "Azure 管理入口",
    note: "",
    visibility: "public",
    favorite: false,
    source: "remote"
  };
  const longLink = {
    id: "long-link",
    title: "这是一个用于浏览器回归的超长中文收藏标题，用来确认卡片会换行而不是撑破页面",
    url: regressionLongLinkUrl,
    category: "测试",
    tags: ["长标题"],
    useCase: "阅读",
    description: "没有封面时也应保留标题、来源和必要标签。",
    note: "",
    visibility: "public",
    favorite: false,
    source: "remote"
  };
  const longNote = {
    id: "long-note",
    title: "长笔记与 Markdown 阅读",
    category: "测试",
    tags: ["Markdown"],
    useCase: "记录",
    content: "这是较长的笔记预览。\n\n- 第一项\n- 第二项\n\n```js\nconst safe = true;\n```",
    visibility: "public",
    favorite: false,
    source: "remote"
  };

  const server = createServer(async (req, res) => {
    const url = new URL(req.url || "/", "http://127.0.0.1");

    if (url.pathname === "/api/links" && req.method === "GET") {
      return sendJson(res, { links: [azureLink, longLink] });
    }
    if (url.pathname === "/api/links/azure-home" && req.method === "PUT") {
      const body = await readJsonBody(req);
      if (body.url === "https://portal.azure.com/fail-save") {
        return sendJson(res, { error: "D1 temporarily unavailable" }, 503);
      }
      azureLink = Object.assign({}, azureLink, body, { id: "azure-home", source: "remote" });
      return sendJson(res, { link: azureLink });
    }
    if (url.pathname === "/api/notes" && req.method === "GET") {
      return sendJson(res, { notes: [longNote] });
    }
    if (url.pathname === "/api/daily" && req.method === "GET") {
      return sendJson(res, {
        github: [],
        papers: [],
        words: { cet4: [], cet6: [] },
        generatedAt: new Date().toISOString()
      });
    }
    if (url.pathname === "/api/image-import" && req.method === "POST") {
      return sendJson(res, {
        candidates: [
          {
            title: "OpenAI Docs",
            url: "https://platform.openai.com/docs",
            category: "AI Docs",
            tags: ["OpenAI", "Docs"],
            useCase: "Reference",
            description: "OpenAI developer documentation.",
            confidence: 0.92,
            sourceText: "platform.openai.com/docs"
          }
        ],
        rejected: []
      });
    }

    const filePath = url.pathname === "/" ? "index.html" : url.pathname.slice(1);
    try {
      const body = await readFile(join(staticRoot, filePath));
      res.writeHead(200, { "content-type": contentType(filePath) });
      res.end(body);
    } catch {
      res.writeHead(404, { "content-type": "text/plain; charset=utf-8" });
      res.end("Not found");
    }
  });

  await new Promise((resolveListen) => server.listen(0, "127.0.0.1", resolveListen));
  const address = server.address();
  return {
    baseUrl: `http://127.0.0.1:${address.port}`,
    close: () => new Promise((resolveClose) => server.close(resolveClose))
  };
}

async function readJsonBody(req) {
  const chunks = [];
  for await (const chunk of req) {
    chunks.push(chunk);
  }
  return JSON.parse(Buffer.concat(chunks).toString("utf8") || "{}");
}

function sendJson(res, data, status = 200) {
  res.writeHead(status, {
    "content-type": "application/json; charset=utf-8",
    "cache-control": "no-store",
    "x-content-type-options": "nosniff"
  });
  res.end(JSON.stringify(data));
}

test("browser smoke covers Azure deep-link editing, menus, image import, export, and mobile overflow", async () => {
  const site = await startStaticServer();
  let browser;
  try {
    browser = await playwright.chromium.launch();
  } catch (error) {
    const executablePath = getSystemChromiumExecutable();
    if (!executablePath) {
      await site.close();
      throw new Error("Playwright browser is not installed. Run: npx playwright install chromium. " + error.message);
    }
    browser = await playwright.chromium.launch({ executablePath });
  }

  const context = await browser.newContext({ acceptDownloads: true, viewport: { width: 390, height: 900 } });
  const page = await context.newPage();
  page.setDefaultTimeout(15000);

  try {
    await page.goto(site.baseUrl + "/", { waitUntil: "domcontentloaded" });
    await page.waitForSelector("#topbarMoreMenu summary");
    await page.waitForFunction(() => navigator.serviceWorker && navigator.serviceWorker.ready);
    await page.reload({ waitUntil: "domcontentloaded" });
    const precache = await page.evaluate(async () => {
      const cache = await caches.open("sparkbox-static-v2");
      const urls = (await cache.keys()).map((request) => new URL(request.url).pathname);
      return { runtime: urls.includes("/src/core/runtime.js"), qr: urls.includes("/qrcode-generator.js") || urls.includes("/jsQR.js") };
    });
    assert.equal(precache.runtime, true);
    assert.equal(precache.qr, false);
    await page.waitForSelector('[data-id="azure-home"]');
    await page.waitForSelector('[data-id="long-link"]');
    await page.waitForSelector('[data-id="long-note"]');
    assert.equal(await page.locator("#draftBanner").isVisible(), false);
    assert.equal(
      await page.locator('[data-id="long-link"] .card-title').getAttribute("href"),
      regressionLongLinkUrl
    );
    assert.equal(await page.locator('[data-id="long-note"] .note-title').evaluate((node) => node.tagName), "BUTTON");
    await page.locator('[data-id="long-note"] .note-title').focus();
    await page.keyboard.press("Enter");
    await page.waitForFunction(() => document.querySelector("#actionDialog").open);
    await page.keyboard.press("Escape");
    await page.waitForFunction(() => !document.querySelector("#actionDialog").open);
    await page.locator("#searchInput").fill("Azure");
    await page.waitForSelector('[data-id="azure-home"]');
    assert.equal(await page.locator('[data-id="azure-home"]').count(), 1);
    await page.locator("#clearFilters").click();

    await page.locator("#heroSearchButton").click();
    await page.locator("#quickLauncherInput").fill("长笔记与 Markdown 阅读");
    await page.locator("#quickLauncherInput").dispatchEvent("keydown", { key: "Enter", isComposing: true });
    assert.equal(await page.locator("#quickLauncherDialog").evaluate((node) => node.open), true);
    assert.equal(await page.locator("#actionDialog").evaluate((node) => node.open), false);
    await page.keyboard.press("Enter");
    await page.waitForFunction(() => document.querySelector("#actionDialog").open);
    await page.keyboard.press("Escape");
    await page.locator("#categoryList .chip").filter({ hasText: "云服务" }).click();
    assert.equal(await page.locator('[data-id="azure-home"]').count(), 1);
    await page.locator("#clearFilters").click();
    await page.locator("#searchInput").fill("不存在的 SparkBox 测试词");
    await page.waitForFunction(() => {
      const emptyState = document.querySelector("#emptyState");
      return !emptyState.hidden && document.querySelector("#emptyStateTitle").textContent === "没有匹配的内容";
    });
    await page.locator("#clearFilters").click();

    const updatedAzureUrl =
      "https://portal.azure.com/#view/Microsoft_Azure_Billing/SubscriptionsBlade";
    await page.evaluate(() => {
      sessionStorage.setItem("ai-links.admin-token.v1", "secret");
    });
    await page.reload({ waitUntil: "domcontentloaded" });
    await page.locator('[data-id="azure-home"] .edit-button').click();
    await page.locator('#linkForm input[name="url"]').fill(updatedAzureUrl);
    await page.locator("#linkSubmitButton").click();
    await page.waitForFunction(
      (expectedUrl) =>
        document.querySelector('[data-id="azure-home"] .card-title')?.getAttribute("href") === expectedUrl,
      updatedAzureUrl
    );
    assert.equal(
      await page.locator('[data-id="azure-home"] .card-title').getAttribute("href"),
      updatedAzureUrl
    );

    await page.locator('[data-id="azure-home"] .edit-button').click();
    await page.locator('#linkForm input[name="url"]').fill("https://portal.azure.com/fail-save");
    await page.locator("#linkSubmitButton").click();
    await page.waitForFunction(
      () => !document.querySelector("#toast").hidden && document.querySelector("#toast").textContent.includes("云端服务暂时不可用")
    );
    assert.equal(await page.locator("#linkDialog").evaluate((node) => node.open), true);
    assert.equal(await page.locator("#linkSubmitButton").isDisabled(), false);
    assert.equal(await page.locator('[data-id="azure-home"] .card-title').getAttribute("href"), updatedAzureUrl);
    await page.keyboard.press("Escape");
    await page.waitForFunction(() => !document.querySelector("#linkDialog").open);
    assert.equal(
      await page.locator('[data-id="azure-home"] .edit-button').evaluate((node) => node === document.activeElement),
      true
    );

    await page.locator("#topbarMoreMenu summary").click();
    await page.locator("#openAddDialog").click();
    await page.locator('#linkForm input[name="title"]').fill("更新前暂存的链接");
    await page.locator('#linkForm input[name="url"]').fill("https://example.com/unsaved-before-update");
    await page.evaluate(() => {
      document.querySelector("#adminTokenInput").value = "fixture-admin-only";
      document.querySelector("#providerApiKeyInput").value = "fixture-api-only";
      const credential = document.createElement("input");
      credential.name = "token";
      credential.value = "fixture-extra-sensitive-field";
      document.querySelector("#linkForm").append(credential);
      localStorage.setItem("sparkbox.sw-version.v1", "old-version");
      window.__sparkboxRuntime.handleServiceWorkerVersion("new-version");
    });
    await page.locator('#linkForm input[name="title"]').fill("更新提示后继续修改的链接");
    await page.locator("#categorySelect").selectOption("__new__");
    await page.locator("#categoryCustomInput").fill("尚未保存的新分类");
    await page.locator('#linkForm [name="favorite"]').check();
    await page.keyboard.press("Escape");
    await page.waitForFunction(() => !document.querySelector("#linkDialog").open);
    const storedDraft = await page.evaluate(() => sessionStorage.getItem("sparkbox.unsaved-draft.v1"));
    assert.doesNotMatch(storedDraft, /fixture-admin-only|fixture-api-only|fixture-extra-sensitive-field/);
    assert.equal(await page.evaluate(() => localStorage.getItem("sparkbox.unsaved-draft.v1")), null);
    await page.locator("#updateReloadButton").click();
    await page.waitForFunction(() => !document.querySelector("#draftBanner").hidden);
    await page.locator("#restoreDraftButton").click();
    await page.waitForFunction(() => document.querySelector("#linkDialog").open);
    assert.equal(await page.locator('#linkForm input[name="title"]').inputValue(), "更新提示后继续修改的链接");
    assert.equal(await page.locator("#categoryCustomInput").inputValue(), "尚未保存的新分类");
    assert.equal(await page.locator('#linkForm [name="favorite"]').isChecked(), true);
    assert.equal(
      await page.locator('#linkForm input[name="url"]').inputValue(),
      "https://example.com/unsaved-before-update"
    );
    await page.keyboard.press("Escape");
    await page.waitForFunction(() => !document.querySelector("#linkDialog").open);
    await page.locator("#dismissDraftButton").click();

    // Restore an edit even when the refreshed cloud list has not arrived.
    await page.locator('[data-id="azure-home"] .edit-button').click();
    await page.locator('#linkForm input[name="url"]').fill("https://portal.azure.com/fail-save");
    await page.locator('#linkForm textarea[name="note"]').fill("编辑草稿必须保留原 ID");
    await page.route("**/api/links?*", (route) => route.fulfill({ json: { links: [] } }));
    await page.reload({ waitUntil: "domcontentloaded" });
    await page.locator("#restoreDraftButton").click();
    await page.waitForFunction(() => document.querySelector("#linkDialog").open);
    assert.equal(await page.locator("#dialogTitle").textContent(), "编辑链接");
    const failedEdit = page.waitForRequest((request) => request.method() === "PUT");
    await page.locator("#linkSubmitButton").click();
    assert.ok((await failedEdit).url().endsWith("/api/links/azure-home"));
    await page.waitForFunction(() => !document.querySelector("#linkSubmitButton").disabled);
    assert.equal(await page.locator('#linkForm textarea[name="note"]').inputValue(), "编辑草稿必须保留原 ID");
    await page.unroute("**/api/links?*");
    await page.locator('#linkForm input[name="url"]').fill(updatedAzureUrl);
    await page.locator("#linkSubmitButton").click();
    await page.waitForFunction(() => !document.querySelector("#linkDialog").open);
    assert.equal(await page.evaluate(() => sessionStorage.getItem("sparkbox.unsaved-draft.v1")), null);

    const noteDraft = "未保存的私有正文\n".repeat(2400);
    await page.locator("#heroNoteButton").click();
    await page.locator('#noteForm [name="title"]').fill("刷新前的长笔记");
    await page.locator("#noteCategorySelect").selectOption("测试");
    // A 2400-line draft is intentionally heavy; give the editor room on slow CI machines.
    await page.locator('#noteForm [name="content"]').fill(noteDraft, { timeout: 30000 });
    await page.reload({ waitUntil: "domcontentloaded" });
    await page.locator("#restoreDraftButton").click();
    await page.waitForFunction(() => document.querySelector("#noteDialog").open);
    assert.equal(await page.locator('#noteForm [name="content"]').inputValue(), noteDraft);
    await page.route("**/api/notes", (route) => route.fulfill({ status: 503, json: { error: "fixture save failed" } }));
    await page.locator("#noteSubmitButton").click();
    await page.waitForFunction(() => !document.querySelector("#noteSubmitButton").disabled);
    assert.equal(await page.locator("#noteDialog").evaluate((node) => node.open), true);
    assert.equal(await page.locator('#noteForm [name="content"]').inputValue(), noteDraft);
    await page.unroute("**/api/notes");
    await page.evaluate(() => {
      window.originalStorageSetItem = Storage.prototype.setItem;
      Storage.prototype.setItem = function (key, value) {
        if (key === "sparkbox.unsaved-draft.v1") throw new DOMException("fixture quota", "QuotaExceededError");
        return window.originalStorageSetItem.call(this, key, value);
      };
    });
    await page.locator("#closeNoteDialog").click();
    assert.equal(await page.locator("#noteDialog").evaluate((node) => node.open), true);
    await page.evaluate(() => { Storage.prototype.setItem = window.originalStorageSetItem; });
    await page.locator("#closeNoteDialog").click();
    await page.locator("#dismissDraftButton").click();
    assert.equal(await page.locator("#draftBanner").isVisible(), false);

    const hasNoHorizontalOverflow = await page.evaluate(
      () => document.documentElement.scrollWidth <= document.documentElement.clientWidth + 1
    );
    assert.equal(hasNoHorizontalOverflow, true);

    await page.locator("#topbarMoreMenu summary").click();
    assert.equal(await page.locator("#topbarMoreMenu").evaluate((node) => node.open), true);
    await page.locator(".workspace").click({ position: { x: 10, y: 10 } });
    assert.equal(await page.locator("#topbarMoreMenu").evaluate((node) => node.open), false);

    await page.locator("#topbarMoreMenu summary").click();
    await page.locator("#openSmartDialog").click();
    await page.locator("#adminTokenInput").fill("secret");
    await page.locator("#smartImageModeButton").click();
    await page.locator("#smartImageInput").setInputFiles({
      name: "shot.png",
      mimeType: "image/png",
      buffer: tinyPng
    });
    await page.waitForFunction(() => !document.querySelector("#smartImagePreview").hidden);
    assert.match(await page.locator("#smartImagePreviewImg").getAttribute("src"), /^blob:/);

    await page.locator("#smartImageAnalyzeButton").click();
    await page.waitForSelector(".smart-candidate-card");
    assert.equal(
      await page.locator('.smart-candidate-card [data-field="category"]').evaluate((node) => node.tagName),
      "SELECT"
    );

    await page.keyboard.press("Escape");
    await page.locator("#topbarMoreMenu summary").click();
    await page.locator("#exportMode").selectOption("share");
    const downloadPromise = page.waitForEvent("download");
    await page.locator("#exportButton").click();
    const download = await downloadPromise;
    assert.match(download.suggestedFilename(), /^sparkbox-bookmarks-\d{4}-\d{2}-\d{2}\.json$/);

    for (const viewport of [
      { width: 360, height: 800 },
      { width: 390, height: 844 },
      { width: 844, height: 390 },
      { width: 1440, height: 900 }
    ]) {
      await page.setViewportSize(viewport);
      await page.goto(site.baseUrl + "/", { waitUntil: "domcontentloaded" });
      await page.waitForSelector('[data-id="azure-home"]');
      const layout = await page.evaluate(() => {
        const action = document.querySelector("#heroSearchButton").getBoundingClientRect();
        const bottomNav = document.querySelector("#mobileBottomNav");
        return {
          scrollWidth: document.documentElement.scrollWidth,
          clientWidth: document.documentElement.clientWidth,
          actionHeight: action.height,
          bottomNavDisplay: getComputedStyle(bottomNav).display,
          bodyPaddingBottom: parseFloat(getComputedStyle(document.body).paddingBottom)
        };
      });
      assert.ok(layout.scrollWidth <= layout.clientWidth + 1, `horizontal overflow at ${viewport.width}px`);
      assert.ok(layout.actionHeight >= 44, `hero action is too small at ${viewport.width}px`);
      // Keep the long form scrollable without scrolling its shell or the background page.
      await page.locator("#topbarMoreMenu summary").click();
      await page.locator("#openAddDialog").click();
      const modalLayout = await page.locator("#linkDialog").evaluate((dialog) => {
        const form = dialog.querySelector("form");
        const bounds = dialog.getBoundingClientRect();
        return {
          outerOverflow: getComputedStyle(dialog).overflowY,
          pageOverflow: getComputedStyle(document.documentElement).overflowY,
          formOverflow: getComputedStyle(form).overflowY,
          formCanScroll: form.scrollHeight > form.clientHeight,
          top: bounds.top,
          bottom: bounds.bottom,
          pageScroll: window.scrollY
        };
      });
      assert.ok(["clip", "hidden"].includes(modalLayout.outerOverflow), "dialog shell must not show a scrollbar");
      assert.equal(modalLayout.pageOverflow, "hidden", "background page must be locked while the modal is open");
      assert.equal(modalLayout.formOverflow, "auto");
      assert.equal(modalLayout.formCanScroll, true, "long form must remain scrollable");
      assert.ok(modalLayout.top >= 0 && modalLayout.bottom <= viewport.height, "dialog must fit the viewport");
      if (process.env.SPARKBOX_SCREENSHOTS) {
        await mkdir(process.env.SPARKBOX_SCREENSHOTS, { recursive: true });
        await page.screenshot({ path: join(process.env.SPARKBOX_SCREENSHOTS, `dialog-${viewport.width}.png`) });
      }
      await page.locator("#linkSubmitButton").focus();
      const scrolledModal = await page.locator("#linkDialog").evaluate((dialog) => {
        const form = dialog.querySelector("form");
        const button = form.querySelector("#linkSubmitButton").getBoundingClientRect();
        const bounds = form.getBoundingClientRect();
        return {
          outerScroll: dialog.scrollTop,
          formScroll: form.scrollTop,
          buttonVisible: button.top >= bounds.top && button.bottom <= bounds.bottom + 1,
          pageScroll: window.scrollY
        };
      });
      assert.equal(scrolledModal.outerScroll, 0, "focusing the last button must not scroll the dialog shell");
      assert.ok(scrolledModal.formScroll > 0);
      assert.equal(scrolledModal.buttonVisible, true, "save button must be reachable");
      assert.equal(scrolledModal.pageScroll, modalLayout.pageScroll);
      await page.keyboard.press("Escape");
      assert.notEqual(await page.evaluate(() => getComputedStyle(document.documentElement).overflowY), "hidden", "closing the modal must restore page scrolling");
      if (process.env.SPARKBOX_SCREENSHOTS) {
        await mkdir(process.env.SPARKBOX_SCREENSHOTS, { recursive: true });
        await page.screenshot({ path: join(process.env.SPARKBOX_SCREENSHOTS, `sparkbox-${viewport.width}.png`) });
      }
      if (viewport.width <= 390) {
        assert.notEqual(layout.bottomNavDisplay, "none");
        assert.ok(layout.bodyPaddingBottom > 0);
        await page.locator("#heroNoteButton").click();
        await page.waitForFunction(() => document.querySelector("#noteDialog").open);
        const dialogHeight = await page.locator("#noteDialog").evaluate((node) => node.getBoundingClientRect().height);
        assert.ok(dialogHeight <= viewport.height, `note dialog exceeds ${viewport.height}px viewport`);
        await page.keyboard.press("Escape");
        await page.waitForFunction(() => !document.querySelector("#noteDialog").open);
        assert.equal(
          await page.locator("#heroNoteButton").evaluate((node) => node === document.activeElement),
          true
        );
      }
    }

    const shareAndQrCheck = await page.evaluate(async (pngBytes) => {
      const copied = [];
      Object.defineProperty(navigator, "clipboard", {
        value: { writeText: async (text) => { copied.push(text); } },
        configurable: true
      });
      const runtime = globalThis.__sparkboxRuntime;
      await runtime.openQrDialog("Azure Portal", "https://portal.azure.com/#qr-copy");
      document.getElementById("qrDialogCopy").click();
      await new Promise((resolve) => setTimeout(resolve, 50));
      await runtime.closeQrDialog();

      await runtime.handleSharedPayload({
        id: "share-url-1",
        url: "https://shared.example.com/post",
        title: "Shared Post"
      });
      const sharedUrlValue = document.getElementById("smartUrlInput").value;
      const sharedUrlStatus = document.getElementById("smartStatus").textContent;
      await runtime.closeSmartDialog();

      const blob = new Blob([new Uint8Array(pngBytes)], { type: "image/png" });
      await runtime.handleSharedPayload({
        id: "share-img-1",
        image: { name: "shared-shot.png", type: "image/png", size: blob.size, blob }
      });
      const sharedImageName = document.getElementById("smartImagePreviewName").textContent;
      const sharedImageStatus = document.getElementById("smartStatus").textContent;
      await runtime.closeSmartDialog();

      return { copied, sharedUrlValue, sharedUrlStatus, sharedImageName, sharedImageStatus };
    }, Array.from(tinyPng));

    assert.deepEqual(shareAndQrCheck.copied, ["https://portal.azure.com/#qr-copy"]);
    assert.equal(shareAndQrCheck.sharedUrlValue, "https://shared.example.com/post");
    assert.equal(shareAndQrCheck.sharedUrlStatus, "已填入系统分享的网址，确认后再保存。");
    assert.equal(shareAndQrCheck.sharedImageName, "shared-shot.png");
    assert.equal(shareAndQrCheck.sharedImageStatus, "已收到系统分享的截图，可开始识别。");
  } finally {
    await context.close();
    await browser.close();
    await site.close();
  }
});
