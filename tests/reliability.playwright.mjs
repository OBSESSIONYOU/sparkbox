import test from "node:test";
import assert from "node:assert/strict";
import { createServer } from "node:http";
import { readFile } from "node:fs/promises";
import { extname } from "node:path";
import { closeServer, launchChromium } from "./helpers/chromium.mjs";

const root = new URL(process.env.SPARKBOX_TEST_DIST === "1" ? "../dist/" : "../", import.meta.url);
const draftKey = "sparkbox.unsaved-draft.v1";
const baseLink = { id: "fixture-link", title: "公开链接", url: "https://example.com/public", category: "测试", tags: [], description: "", note: "", visibility: "public", source: "remote" };
const baseNote = { id: "fixture-note", title: "公开笔记", category: "测试", tags: [], content: "公开的合成正文", type: "note", visibility: "public", source: "remote" };
const modes = {
  link: { form: "#linkForm", dialog: "#linkDialog", close: "#closeDialog", submit: "#linkSubmitButton", field: "note", path: "/api/links", existing: baseLink.id },
  note: { form: "#noteForm", dialog: "#noteDialog", close: "#closeNoteDialog", submit: "#noteSubmitButton", field: "content", path: "/api/notes", existing: baseNote.id }
};

function deferred() {
  let resolve;
  const promise = new Promise((done) => { resolve = done; });
  return { promise, resolve };
}

async function requestStarted(gate) {
  let timeout;
  try {
    await Promise.race([gate.started.promise, new Promise((resolve, reject) => { timeout = setTimeout(() => reject(new Error("Expected synthetic save request was not started")), 5000); })]);
  } finally { clearTimeout(timeout); }
}

async function fixture(options = {}) {
  const requests = [], errors = [], gates = [];
  const pageGates = Object.fromEntries(Object.entries(options.pages || {}).filter(([, config]) => config.holdRemaining).map(([path]) => {
    const gate = { started: deferred(), release: deferred() };
    gates.push(gate);
    return [path, gate];
  }));
  const healthy = { preferences: !options.failPreferences };
  const links = [{ ...baseLink }], notes = [{ ...baseNote }];
  let nextSave, nextSession;
  const server = createServer(async (request, response) => {
    const url = new URL(request.url, "http://127.0.0.1");
    if (url.pathname.startsWith("/api/")) {
      const chunks = [];
      for await (const chunk of request) chunks.push(chunk);
      const raw = Buffer.concat(chunks).toString("utf8");
      const body = raw ? JSON.parse(raw) : null;
      requests.push({ path: url.pathname, query: url.search, method: request.method, body });
      const pageConfig = request.method === "GET" && options.pages?.[url.pathname];
      if (pageConfig) {
        const remaining = url.searchParams.has("cursor");
        const gate = remaining && pageGates[url.pathname];
        if (gate) { gate.started.resolve(); await gate.release.promise; }
        const result = remaining ? pageConfig.remaining : pageConfig.first;
        response.writeHead(result.status || 200, { "content-type": "application/json" });
        response.end(JSON.stringify(result.body));
        return;
      }
      let status = 200, data;
      if (["POST", "PUT"].includes(request.method) && /^\/api\/(links|notes)(\/|$)/.test(url.pathname)) {
        const gate = nextSave;
        nextSave = null;
        if (gate) { gate.started.resolve(); await gate.release.promise; }
        if (options.unauthorizedSave) {
          response.writeHead(401, { "content-type": "application/json" });
          response.end(JSON.stringify({ error: "synthetic expired authentication" }));
          return;
        }
        if (options.conflictOnSave) {
          response.writeHead(409, { "content-type": "application/json" });
          response.end(JSON.stringify({ error: "synthetic URL conflict", existingId: baseLink.id }));
          return;
        }
        const isNote = url.pathname.startsWith("/api/notes");
        const saved = { ...body, id: request.method === "PUT" ? decodeURIComponent(url.pathname.split("/").at(-1)) : "fixture-saved-" + requests.length, source: "remote" };
        const items = isNote ? notes : links;
        const existing = items.findIndex((item) => item.id === saved.id);
        if (existing === -1) items.push(saved); else items[existing] = saved;
        data = { [isNote ? "note" : "link"]: saved };
        status = request.method === "POST" ? 201 : 200;
      } else if (url.pathname === "/api/admin/session" && request.method === "POST") {
        const gate = nextSession;
        nextSession = null;
        if (gate) { gate.started.resolve(); await gate.release.promise; }
        data = { authenticated: Boolean(options.sessionAuthenticated) };
      } else if (url.pathname === "/api/organize" && request.method === "PATCH") {
        for (const item of body.items) {
          const record = (item.type === "note" ? notes : links).find((entry) => entry.id === item.id);
          if (body.category) record.category = body.category;
          if (body.addTags) record.tags = [...new Set([...record.tags, ...body.addTags])];
          if (body.removeTags) record.tags = record.tags.filter((tag) => !body.removeTags.includes(tag));
        }
        data = { requested: body.items.length, updated: body.items.length };
      } else if (url.pathname === "/api/links") data = { links };
      else if (url.pathname === "/api/notes") data = { notes };
      else if (url.pathname === "/api/admin/preferences") {
        if (!healthy.preferences) { status = 503; data = { error: "synthetic temporary failure" }; }
        else data = { preferences: { readingList: [baseLink.url], savedFilterViews: [] }, version: 1 };
      } else data = { authenticated: false, secrets: [] };
      response.writeHead(status, { "content-type": "application/json" });
      response.end(JSON.stringify(data));
      return;
    }
    try {
      const path = new URL(url.pathname === "/" ? "index.html" : url.pathname.slice(1), root);
      response.setHeader("content-type", { ".js": "text/javascript", ".html": "text/html", ".css": "text/css", ".svg": "image/svg+xml" }[extname(path.pathname)] || "application/octet-stream");
      response.end(await readFile(path));
    } catch { response.statusCode = 404; response.end(); }
  });
  await new Promise((resolve) => server.listen(0, "127.0.0.1", resolve));
  const browser = await launchChromium({ args: [`--explicitly-allowed-ports=${server.address().port}`] });
  const context = await browser.newContext({ viewport: { width: 1440, height: 1000 }, serviceWorkers: "block" });
  const origin = `http://127.0.0.1:${server.address().port}`;
  await context.route("**/*", (route) => new URL(route.request().url()).origin === origin ? route.continue() : route.abort());
  await context.addInitScript(({ legacyDraft, key, admin, readingList }) => {
    if (admin !== false) sessionStorage.setItem("ai-links.admin-token.v1", "synthetic-token-never-sent-outside-localhost");
    if (legacyDraft && !sessionStorage.getItem(key)) sessionStorage.setItem(key, JSON.stringify(legacyDraft));
    if (readingList) localStorage.setItem("sparkbox.reading-list.v1", JSON.stringify(readingList));
  }, { legacyDraft: options.legacyDraft, key: draftKey, admin: options.admin, readingList: options.readingList });
  const page = await context.newPage();
  page.setDefaultTimeout(5000);
  page.on("pageerror", (error) => errors.push(error.message));
  const ready = () => page.waitForFunction(() => globalThis.__sparkboxRuntime && !globalThis.__sparkboxRuntime.state.loadingRemote && globalThis.__sparkboxRuntime.state.remoteLinks.length + globalThis.__sparkboxRuntime.state.notes.length > 0);
  try { await page.goto(origin); await ready(); }
  catch (error) { await browser.close(); await closeServer(server); throw error; }
  return {
    page, requests, errors, healthy, ready, pageGates,
    holdSave() { const gate = { started: deferred(), release: deferred() }; gates.push(gate); nextSave = gate; return gate; },
    holdSession() { const gate = { started: deferred(), release: deferred() }; gates.push(gate); nextSession = gate; return gate; },
    async close() { gates.forEach((gate) => gate.release.resolve()); await browser.close(); await closeServer(server); }
  };
}

async function openEditor(page, mode, editing = false) {
  if (editing) await page.locator(`[data-id="${modes[mode].existing}"] .edit-button`).click();
  else if (mode === "note") await page.locator("#heroNoteButton").click();
  else {
    if (!(await page.locator("#topbarMoreMenu").evaluate((node) => node.open))) await page.locator("#topbarMoreMenu summary").click();
    await page.locator("#openAddDialog").click();
  }
}

async function fillEditor(page, mode, title, text = "合成的未保存内容") {
  const { form, field } = modes[mode];
  if (mode === "link") await page.locator(`${form} [name=url]`).fill("https://example.com/" + encodeURIComponent(title));
  await page.locator(`${form} [name=title]`).fill(title);
  await page.locator(`${form} [name=${field}]`).fill(text);
  await page.locator(`${form} [name=categorySelect]`).selectOption("测试");
  await page.locator(`${form} [name=visibility]`).selectOption("private");
}

async function beginSave(page, mode) {
  // Keep the actual async handler promise so no timing-based wait can hide a late write.
  await page.evaluate((kind) => {
    const runtime = globalThis.__sparkboxRuntime;
    window.reliabilitySave = (kind === "link" ? runtime.handleFormSubmit : runtime.handleNoteFormSubmit)({ preventDefault() {} });
  }, mode);
}

async function finishSave(page, gate) {
  gate.release.resolve();
  await page.evaluate(async () => { await window.reliabilitySave; });
}

for (const mode of ["link", "note"]) {
  for (const editing of [false, true]) test(`late private ${mode} ${editing ? "update" : "creation"} cannot refill state, cards or cache after logout`, async () => {
    const site = await fixture();
    try {
      const { page } = site;
      await openEditor(page, mode, editing);
      await fillEditor(page, mode, "迟到的合成私有内容");
      const gate = site.holdSave();
      await beginSave(page, mode);
      await requestStarted(gate);
      await page.locator(modes[mode].close).click();
      await page.evaluate(() => globalThis.__sparkboxRuntime.toggleAdminMode());
      await page.waitForFunction(() => !globalThis.__sparkboxRuntime.state.adminToken && !globalThis.__sparkboxRuntime.state.loadingRemote);
      await finishSave(page, gate);
      const state = await page.evaluate(() => ({
        admin: Boolean(globalThis.__sparkboxRuntime.state.adminToken),
        privateLinks: globalThis.__sparkboxRuntime.state.remoteLinks.filter((item) => item.visibility === "private").length,
        privateNotes: globalThis.__sparkboxRuntime.state.notes.filter((item) => item.visibility === "private").length,
        cards: document.querySelector("#linkGrid").textContent,
        cache: localStorage.getItem(globalThis.__sparkboxRuntime.CLOUD_CACHE_KEY) || ""
      }));
      assert.equal(state.admin, false);
      assert.equal(state.privateLinks, 0);
      assert.equal(state.privateNotes, 0);
      assert.doesNotMatch(state.cards + state.cache, /迟到的合成私有内容/);
      assert.deepEqual(site.errors, []);
    } finally { await site.close(); }
  });

  test(`slow ${mode} save locks editable controls while allowing close and leaves the next editor intact`, async () => {
    const site = await fixture();
    try {
      const { page } = site, config = modes[mode];
      await openEditor(page, mode);
      await fillEditor(page, mode, "正在保存的A");
      const gate = site.holdSave();
      await beginSave(page, mode);
      await requestStarted(gate);
      const locked = await page.locator(`${config.form} input, ${config.form} textarea, ${config.form} select, ${config.submit}`).evaluateAll((nodes) => nodes.every((node) => node.disabled));
      assert.equal(locked, true, "all editable controls must lock while A is in flight");
      assert.equal(await page.locator(config.close).isEnabled(), true);
      await page.locator(config.close).click();
      await openEditor(page, mode);
      await fillEditor(page, mode, "随后打开的B", "B需要保留的内容");
      assert.equal(await page.locator(config.submit).isEnabled(), true, "opening B releases A's form lock");
      await finishSave(page, gate);
      assert.equal(await page.locator(config.dialog).evaluate((node) => node.open), true);
      assert.equal(await page.locator(`${config.form} [name=title]`).inputValue(), "随后打开的B");
      assert.equal(await page.locator(`${config.form} [name=${config.field}]`).inputValue(), "B需要保留的内容");
      assert.equal(await page.locator(config.submit).isEnabled(), true);
      assert.equal(await page.locator(config.form).getAttribute("aria-busy"), null);
      assert.equal(await page.locator(config.submit).textContent(), mode === "link" ? "保存到云端" : "保存笔记");
      assert.deepEqual(site.errors, []);
    } finally { await site.close(); }
  });
}

test("ordinary close and Escape preserve multiple new/existing link/note drafts across reload and repeated restore", async () => {
  const site = await fixture();
  try {
    const { page } = site;
    const drafts = [
      { mode: "link", editing: false, title: "未保存的新链接", text: "链接新建的完整备注", escape: false },
      { mode: "link", editing: true, title: "编辑已有链接草稿", text: "已有链接尚未提交的修改", escape: true },
      { mode: "note", editing: false, title: "未保存的新笔记", text: "新笔记尚未提交的完整正文", escape: true },
      { mode: "note", editing: true, title: "编辑已有笔记草稿", text: "已有笔记尚未提交的修改", escape: false }
    ];
    for (const draft of drafts) {
      await openEditor(page, draft.mode, draft.editing);
      await fillEditor(page, draft.mode, draft.title, draft.text);
      if (draft.escape) await page.keyboard.press("Escape"); else await page.locator(modes[draft.mode].close).click();
      assert.equal(await page.locator(modes[draft.mode].dialog).evaluate((node) => node.open), false);
      assert.equal(await page.locator("#draftBanner").isVisible(), true, draft.title + " should be recoverable");
    }
    await page.reload();
    await site.ready();
    for (const draft of drafts) {
      const option = page.locator("#draftSelect option").filter({ hasText: draft.title });
      assert.equal(await option.count(), 1, draft.title + " must have a separate selection; options=" + JSON.stringify(await page.locator("#draftSelect option").allTextContents()));
      await page.locator("#draftSelect").selectOption(await option.getAttribute("value"));
      await page.locator("#restoreDraftButton").click();
      const config = modes[draft.mode];
      assert.equal(await page.locator(config.dialog).evaluate((node) => node.open), true);
      assert.equal(await page.locator(`${config.form} [name=title]`).inputValue(), draft.title);
      assert.equal(await page.locator(`${config.form} [name=${config.field}]`).inputValue(), draft.text);
      assert.equal(await page.locator(`${config.form} [name=visibility]`).inputValue(), "private");
      await page.keyboard.press("Escape");
    }
    for (const draft of drafts) assert.equal(await page.locator("#draftSelect option").filter({ hasText: draft.title }).count(), 1, "restoring and closing must retain every draft");
    assert.equal(site.requests.some((item) => ["POST", "PUT"].includes(item.method) && /^\/api\/(links|notes)/.test(item.path)), false);
    assert.deepEqual(site.errors, []);
  } finally { await site.close(); }
});

test("a legacy v1 draft still restores and survives a close and reload", async () => {
  const site = await fixture({ legacyDraft: { version: 1, mode: "link", editingId: "", editing: null, savedAt: Date.now(), fields: { title: "旧版草稿", url: "https://example.com/legacy", categorySelect: "测试", categoryCustom: "", tags: "旧标签", useCase: "旧用途", description: "旧描述", note: "旧版完整备注", visibility: "private", favorite: true } } });
  try {
    const { page } = site;
    await page.locator("#restoreDraftButton").click();
    assert.equal(await page.locator("#linkForm [name=title]").inputValue(), "旧版草稿");
    assert.equal(await page.locator("#linkForm [name=note]").inputValue(), "旧版完整备注");
    assert.equal(await page.locator("#linkForm [name=favorite]").isChecked(), true);
    await page.keyboard.press("Escape");
    await page.reload();
    await site.ready();
    await page.locator("#restoreDraftButton").click();
    assert.equal(await page.locator("#linkForm [name=note]").inputValue(), "旧版完整备注");
    assert.deepEqual(site.errors, []);
  } finally { await site.close(); }
});

test("failed preference loading exposes a working retry button and recovers cloud state", async () => {
  const site = await fixture({ failPreferences: true });
  try {
    const { page } = site;
    await page.waitForFunction(() => globalThis.__sparkboxRuntime.state.preferencesSyncStatus === "pending");
    assert.equal(await page.locator("#retryPreferencesButton").isVisible(), true);
    assert.equal(await page.locator("#retryPreferencesButton").isEnabled(), true);
    site.healthy.preferences = true;
    await page.locator("#retryPreferencesButton").click();
    await page.waitForFunction(() => globalThis.__sparkboxRuntime.state.preferencesSyncStatus === "ready");
    assert.deepEqual(await page.evaluate(() => [...globalThis.__sparkboxRuntime.state.readingList]), [baseLink.url]);
    assert.equal(site.requests.filter((item) => item.path === "/api/admin/preferences" && item.method === "GET").length, 2);
    assert.equal(await page.locator("#retryPreferencesButton").isVisible(), false);
    assert.deepEqual(site.errors, []);
  } finally { await site.close(); }
});

test("explicit administrator logout clears saved drafts and active editors without recreating drafts on unload", async () => {
  const site = await fixture();
  try {
    const { page } = site;
    for (const mode of ["link", "note"]) {
      await openEditor(page, mode);
      await fillEditor(page, mode, "退出后不能保留的草稿" + mode);
      await page.locator(modes[mode].close).click();
    }
    assert.equal(await page.locator("#draftBanner").isVisible(), true);
    await openEditor(page, "note");
    await fillEditor(page, "note", "退出时仍打开的草稿");
    const state = await page.evaluate(() => {
      globalThis.__sparkboxRuntime.toggleAdminMode();
      window.dispatchEvent(new Event("beforeunload"));
      return {
        admin: Boolean(globalThis.__sparkboxRuntime.state.adminToken),
        editorsOpen: ["linkDialog", "noteDialog"].some((id) => document.getElementById(id).open),
        storedDrafts: Object.keys(sessionStorage).filter((key) => /draft/i.test(key)).map((key) => sessionStorage.getItem(key)).filter((value) => value && value !== "{}")
      };
    });
    assert.deepEqual(state, { admin: false, editorsOpen: false, storedDrafts: [] });
    assert.equal(await page.locator("#draftBanner").isVisible(), false);
    assert.deepEqual(site.errors, []);
  } finally { await site.close(); }
});

for (const mode of ["link", "note"]) test(`a failed ${mode} save retains the full draft after a canceled authentication prompt and restores it after login`, async () => {
  const site = await fixture({ unauthorizedSave: true, sessionAuthenticated: true });
  try {
    const { page } = site, config = modes[mode];
    let prompts = 0;
    page.on("dialog", async (dialog) => {
      prompts += 1;
      if (prompts === 1) await dialog.dismiss(); else await dialog.accept("synthetic-renewed-token");
    });
    await openEditor(page, mode);
    await fillEditor(page, mode, "认证失效也不能丢的标题", "认证失效前输入的完整正文与备注");
    await beginSave(page, mode);
    await page.evaluate(async () => { await window.reliabilitySave; });
    assert.equal(prompts, 1, "the failed save should offer one authentication retry");
    const afterFailure = await page.evaluate(() => ({
      admin: Boolean(globalThis.__sparkboxRuntime.state.adminToken),
      editorsOpen: ["linkDialog", "noteDialog"].some((id) => document.getElementById(id).open),
      savedDrafts: Object.keys(sessionStorage).filter((key) => /draft/i.test(key)).map((key) => sessionStorage.getItem(key)).join("\n")
    }));
    assert.equal(afterFailure.admin, false);
    assert.equal(afterFailure.editorsOpen, false);
    assert.equal(await page.locator("#draftBanner").isVisible(), false, "visitor mode hides private draft controls");
    assert.match(afterFailure.savedDrafts, /认证失效也不能丢的标题/);
    assert.match(afterFailure.savedDrafts, /认证失效前输入的完整正文与备注/);
    await page.evaluate(() => globalThis.__sparkboxRuntime.toggleAdminMode());
    await page.waitForFunction(() => globalThis.__sparkboxRuntime.state.adminToken && !globalThis.__sparkboxRuntime.state.loadingRemote);
    assert.equal(prompts, 2);
    assert.equal(await page.locator("#draftBanner").isVisible(), true);
    await page.locator("#restoreDraftButton").click();
    assert.equal(await page.locator(config.dialog).evaluate((node) => node.open), true);
    assert.equal(await page.locator(`${config.form} [name=title]`).inputValue(), "认证失效也不能丢的标题");
    assert.equal(await page.locator(`${config.form} [name=${config.field}]`).inputValue(), "认证失效前输入的完整正文与备注");
    assert.equal(await page.locator(`${config.form} [name=visibility]`).inputValue(), "private");
    assert.deepEqual(site.errors, []);
  } finally { await site.close(); }
});

test("upgrading the same raw token to a cookie session preserves an already pending save", async () => {
  const site = await fixture({ sessionAuthenticated: true });
  try {
    const { page } = site;
    await openEditor(page, "link");
    await fillEditor(page, "link", "会话升级中提交的内容");
    const gate = site.holdSave();
    await beginSave(page, "link");
    await requestStarted(gate);
    const upgraded = await page.evaluate(async () => {
      const runtime = globalThis.__sparkboxRuntime;
      const generation = runtime.state.authGeneration;
      const success = await runtime.establishAdminSession(runtime.state.adminToken, false);
      return { success, cookieMarker: runtime.state.adminToken === runtime.SESSION_ADMIN_MARKER, sameGeneration: generation === runtime.state.authGeneration };
    });
    assert.deepEqual(upgraded, { success: true, cookieMarker: true, sameGeneration: true });
    await finishSave(page, gate);
    assert.equal(await page.locator("#linkDialog").evaluate((node) => node.open), false);
    assert.equal(await page.evaluate(() => globalThis.__sparkboxRuntime.state.remoteLinks.some((item) => item.title === "会话升级中提交的内容")), true);
    assert.deepEqual(site.errors, []);
  } finally { await site.close(); }
});

test("a late cookie-session establishment cannot sign the administrator back in after logout", async () => {
  const site = await fixture({ sessionAuthenticated: true });
  try {
    const { page } = site;
    const gate = site.holdSession();
    await page.evaluate(() => {
      const runtime = globalThis.__sparkboxRuntime;
      window.reliabilitySession = runtime.establishAdminSession(runtime.state.adminToken, false);
    });
    await requestStarted(gate);
    await page.evaluate(() => globalThis.__sparkboxRuntime.toggleAdminMode());
    await page.waitForFunction(() => !globalThis.__sparkboxRuntime.state.adminToken && !globalThis.__sparkboxRuntime.state.loadingRemote);
    gate.release.resolve();
    assert.equal(await page.evaluate(async () => await window.reliabilitySession), false);
    assert.equal(await page.evaluate(() => Boolean(globalThis.__sparkboxRuntime.state.adminToken)), false);
    assert.equal(await page.locator("#draftBanner").isVisible(), false);
    assert.deepEqual(site.errors, []);
  } finally { await site.close(); }
});

test("a URL conflict opens the original record only after confirmation and retains the candidate as a separate draft", async () => {
  const site = await fixture({ conflictOnSave: true });
  try {
    const { page } = site;
    await openEditor(page, "link");
    await fillEditor(page, "link", "冲突时不能覆盖的候选内容", "候选的重要备注");
    await page.locator("#linkForm [name=url]").fill(baseLink.url);
    await beginSave(page, "link");
    await page.locator("#actionDialog").waitFor({ state: "visible" });
    assert.match(await page.locator("#actionDialogTitle").textContent(), /已收藏/);
    assert.equal(await page.evaluate(() => globalThis.__sparkboxRuntime.state.remoteLinks.find((item) => item.id === "fixture-link").title), baseLink.title);
    await page.locator("#actionDialogConfirm").click();
    await page.evaluate(async () => { await window.reliabilitySave; });
    assert.equal(await page.locator("#linkForm [name=title]").inputValue(), baseLink.title);
    assert.equal(await page.locator("#linkForm [name=note]").inputValue(), baseLink.note);
    assert.equal(await page.locator("#linkDialog").evaluate((node) => node.open), true);
    await page.locator("#closeDialog").click();
    assert.equal(await page.locator("#draftSelect option").filter({ hasText: "冲突时不能覆盖的候选内容" }).count(), 1);
    const writes = site.requests.filter((item) => ["POST", "PUT"].includes(item.method) && item.path.startsWith("/api/links"));
    assert.deepEqual(writes.map((item) => item.method), ["POST"]);
    assert.equal(await page.evaluate(() => globalThis.__sparkboxRuntime.state.remoteLinks.find((item) => item.id === "fixture-link").title), baseLink.title);
    assert.deepEqual(site.errors, []);
  } finally { await site.close(); }
});

test("bulk category and tag controls submit typed link/note selections and refresh the edited cards", async () => {
  const site = await fixture();
  try {
    const { page } = site;
    for (const operation of [
      { button: "#bulkSetCategory", value: "批量合成分类", field: "category", expected: "批量合成分类" },
      { button: "#bulkAddTags", value: "合成标签, 共有", field: "addTags", expected: ["合成标签", "共有"] },
      { button: "#bulkRemoveTags", value: "合成标签", field: "removeTags", expected: ["共有"] }
    ]) {
      for (const id of [baseLink.id, baseNote.id]) await page.locator(`[data-id="${id}"] .bulk-select input`).check();
      assert.match(await page.locator("#bulkSelectedCount").textContent(), /2/);
      await page.locator(operation.button).click();
      await page.locator("#actionDialogInput").fill(operation.value);
      const response = page.waitForResponse((item) => new URL(item.url()).pathname === "/api/organize" && item.request().method() === "PATCH");
      await page.locator("#actionDialogConfirm").click();
      assert.equal((await response).status(), 200);
      await page.waitForFunction(({ field, expected }) => {
        const runtime = globalThis.__sparkboxRuntime;
        const items = [runtime.state.remoteLinks.find((item) => item.id === "fixture-link"), runtime.state.notes.find((item) => item.id === "fixture-note")];
        return !runtime.state.loadingRemote && items.every((item) => item && JSON.stringify(field === "category" ? item.category : item.tags) === JSON.stringify(expected));
      }, { field: operation.field, expected: operation.expected });
      const request = site.requests.filter((item) => item.path === "/api/organize").at(-1);
      assert.deepEqual(request.body.items.sort((a, b) => a.type.localeCompare(b.type)), [{ type: "link", id: baseLink.id }, { type: "note", id: baseNote.id }]);
      assert.ok(Object.hasOwn(request.body, operation.field));
      assert.equal(await page.evaluate(() => globalThis.__sparkboxRuntime.state.selectedItems.size), 0);
    }
    assert.deepEqual(site.errors, []);
  } finally { await site.close(); }
});

const caseUpper = { ...baseLink, id: "case-upper", title: "大小写大写路径", url: "https://case.test/Read?Token=ABC" };
const caseLower = { ...baseLink, id: "case-lower", title: "大小写小写路径", url: "https://case.test/read?token=abc" };
const finalPage = (kind, items) => ({ body: { [kind]: items, pagination: { hasMore: false } } });
const firstPage = (kind, items) => ({ body: { [kind]: items, pagination: { hasMore: true, nextCursor: "synthetic-next-page" } } });

test("same-host path and query case variants remain separate cards with independent reading marks", async () => {
  const site = await fixture({ admin: false, pages: { "/api/links": { first: finalPage("links", [caseUpper, caseLower]) }, "/api/notes": { first: finalPage("notes", []) } } });
  try {
    const { page } = site;
    await page.waitForFunction(() => globalThis.__sparkboxRuntime.state.remoteCollectionComplete);
    assert.equal(await page.locator("#linkGrid .link-card").count(), 2);
    const upper = page.locator('[data-id="case-upper"] .later-button');
    const lower = page.locator('[data-id="case-lower"] .later-button');
    await page.locator('[data-id="case-upper"] .card-more summary').click();
    await upper.click();
    assert.equal(await upper.getAttribute("aria-pressed"), "true");
    assert.equal(await lower.getAttribute("aria-pressed"), "false");
    assert.deepEqual(await page.evaluate(() => [...globalThis.__sparkboxRuntime.state.readingList]), [caseUpper.url]);
    await page.locator('[data-id="case-lower"] .card-more summary').click();
    await lower.click();
    assert.deepEqual(new Set(await page.evaluate(() => [...globalThis.__sparkboxRuntime.state.readingList])), new Set([caseUpper.url, caseLower.url]));
    await page.locator('[data-id="case-upper"] .card-more summary').click();
    await upper.click();
    assert.equal(await upper.getAttribute("aria-pressed"), "false");
    assert.equal(await lower.getAttribute("aria-pressed"), "true");
    await page.locator("#topbarMoreMenu summary").click();
    await page.locator("#readingListFilterButton").click();
    assert.equal(await page.locator("#linkGrid .link-card").count(), 1);
    assert.equal(await page.locator('#linkGrid [data-id="case-lower"]').count(), 1);
    assert.deepEqual(site.errors, []);
  } finally { await site.close(); }
});

test("legacy lowercase reading keys wait for every page and retain their exact key when page two makes the URL ambiguous", async () => {
  const site = await fixture({ admin: false, readingList: [caseLower.url], pages: {
    "/api/links": { first: firstPage("links", [caseUpper]), remaining: finalPage("links", [caseLower]), holdRemaining: true },
    "/api/notes": { first: finalPage("notes", []) }
  } });
  try {
    const { page } = site, gate = site.pageGates["/api/links"];
    await requestStarted(gate);
    const before = await page.evaluate(() => ({ complete: globalThis.__sparkboxRuntime.state.remoteCollectionComplete, count: globalThis.__sparkboxRuntime.state.remoteLinks.length, reading: [...globalThis.__sparkboxRuntime.state.readingList], stored: JSON.parse(localStorage.getItem("sparkbox.reading-list.v1")) }));
    assert.deepEqual(before, { complete: false, count: 1, reading: [caseLower.url], stored: [caseLower.url] });
    assert.equal(await page.locator('[data-id="case-upper"] .later-button').getAttribute("aria-pressed"), "false");
    gate.release.resolve();
    await page.evaluate(async () => { await globalThis.__sparkboxRuntime.state.remoteFullLoad; });
    assert.equal(await page.locator("#linkGrid .link-card").count(), 2);
    const after = await page.evaluate(() => ({ complete: globalThis.__sparkboxRuntime.state.remoteCollectionComplete, reading: [...globalThis.__sparkboxRuntime.state.readingList], stored: JSON.parse(localStorage.getItem("sparkbox.reading-list.v1")) }));
    assert.deepEqual(after, { complete: true, reading: [caseLower.url], stored: [caseLower.url] });
    assert.equal(await page.locator('[data-id="case-upper"] .later-button').getAttribute("aria-pressed"), "false");
    assert.equal(await page.locator('[data-id="case-lower"] .later-button').getAttribute("aria-pressed"), "true");
    assert.equal(site.requests.filter((item) => item.path === "/api/links" && item.query.includes("cursor=")).length, 1);
    assert.deepEqual(site.errors, []);
  } finally { await site.close(); }
});

test("a failed first links or notes page keeps the collection incomplete after the other endpoint finishes pagination", async () => {
  for (const failed of ["links", "notes"]) {
    const successful = failed === "links" ? "notes" : "links";
    const firstItems = successful === "links" ? [caseUpper] : [baseNote];
    const remainingItems = successful === "links" ? [{ ...baseLink, id: "unrelated-next", url: "https://unrelated.test/" }] : [{ ...baseNote, id: "note-next", title: "第二页合成笔记" }];
    const site = await fixture({ admin: false, readingList: [caseLower.url], pages: {
      ["/api/" + failed]: { first: { status: 503, body: { error: "synthetic first-page failure" } } },
      ["/api/" + successful]: { first: firstPage(successful, firstItems), remaining: finalPage(successful, remainingItems), holdRemaining: true }
    } });
    try {
      const { page } = site, gate = site.pageGates["/api/" + successful];
      await requestStarted(gate);
      assert.equal(await page.evaluate(() => globalThis.__sparkboxRuntime.state.remoteCollectionComplete), false);
      assert.deepEqual(await page.evaluate(() => [...globalThis.__sparkboxRuntime.state.readingList]), [caseLower.url]);
      gate.release.resolve();
      await page.evaluate(async () => { await globalThis.__sparkboxRuntime.state.remoteFullLoad; });
      const state = await page.evaluate(() => ({
        complete: globalThis.__sparkboxRuntime.state.remoteCollectionComplete,
        failure: Boolean(globalThis.__sparkboxRuntime.state.remoteFailure),
        reading: [...globalThis.__sparkboxRuntime.state.readingList],
        stored: JSON.parse(localStorage.getItem("sparkbox.reading-list.v1")),
        cache: localStorage.getItem(globalThis.__sparkboxRuntime.CLOUD_CACHE_KEY)
      }));
      assert.deepEqual(state, { complete: false, failure: true, reading: [caseLower.url], stored: [caseLower.url], cache: null }, failed + " first-page failure must survive the other endpoint's successful pagination");
      assert.equal(site.requests.filter((item) => item.path === "/api/" + successful && item.query.includes("cursor=")).length, 1);
      assert.deepEqual(site.errors, []);
    } finally { await site.close(); }
  }
});
