import test from "node:test";
import assert from "node:assert/strict";
import { existsSync, readFileSync } from "node:fs";
import { readApplicationSource } from "./helpers/application-source.mjs";

const root = new URL("../", import.meta.url);
const read = (file) => file === "app.js" ? readApplicationSource() : readFileSync(new URL(file, root), "utf8");

test("module entry keeps heavy features out of static script tags", () => {
  const html = read("index.html");
  assert.match(html, /<script\s+type="module"\s+src="src\/main\.js"><\/script>/);
  assert.doesNotMatch(html, /<script[^>]+src="(?:\.\/)?(?:qrcode-generator|jsQR)\.js"/);
});

test("lazy feature modules expose the requested entry points", () => {
  const files = [
    "src/main.js",
    "src/core/bootstrap.js",
    "src/core/lazy-loader.js",
    "src/core/state.js",
    "src/core/storage.js",
    "src/core/dom.js",
    "src/core/api-client.js",
    "src/core/markdown.js",
    "src/features/links.js",
    "src/features/notes.js",
    "src/features/admin.js",
    "src/features/quick-launcher.js",
    "src/features/import-export.js",
    "src/features/radar.js",
    "src/features/words.js",
    "src/toolbox/index.js",
    "src/toolbox/qr.js"
  ];

  for (const file of files) {
    assert.equal(existsSync(new URL(file, root)), true, file);
  }

  const loader = read("src/core/lazy-loader.js");
  assert.match(loader, /import\(/);
  assert.match(loader, /toolbox/);
  assert.match(loader, /radar/);
  assert.match(loader, /import-export/);
  assert.match(loader, /qr/);
});

test("core runtime delegates user-triggered heavy entries to the lazy loader", () => {
  const main = read("src/main.js");
  const runtime = read("src/core/runtime.js");
  assert.match(main, /__sparkboxLoadFeature/);
  assert.match(runtime, /ensureLazyFeature\("quick-launcher"/);
  assert.match(runtime, /ensureLazyFeature\("toolbox"/);
  assert.match(runtime, /ensureLazyFeature\("radar"/);
  assert.match(runtime, /ensureLazyFeature\("import-export"/);
  assert.match(runtime, /ensureLazyFeature\("qr"/);
});

test("markdown DOM writes go through the single core adapter", () => {
  const markdown = read("src/core/markdown.js");
  const runtime = read("src/core/runtime.js");

  assert.match(markdown, /这是全项目唯一允许注入 Markdown HTML 的出口/);
  assert.match(markdown, /function setMarkdown|export function setMarkdown/);
  assert.match(markdown, /renderMarkdown/);
  assert.match(runtime, /window\.setMarkdown\(/);
  assert.doesNotMatch(runtime, /actionDialogMessage\.innerHTML\s*=\s*window\.renderMarkdown/);
});

test("DOM registry, persistence state, API client, draft storage, PWA share, voice input, and TOTP controllers live in dedicated modules", async () => {
  const dom = read("src/core/dom.js");
  const stateSource = read("src/core/state.js");
  const apiClient = read("src/core/api-client.js");
  const storage = read("src/core/storage.js");
  const links = read("src/features/links.js");
  const notes = read("src/features/notes.js");
  const admin = read("src/features/admin.js");
  const imageImport = read("src/features/image-import.js");
  const runtime = read("src/core/runtime.js");
  const { normalizeDailyTopicInput } = await import("../src/core/state.js");

  assert.match(dom, /export function collectElements/);
  assert.match(stateSource, /export function createPersistenceController/);
  assert.equal(normalizeDailyTopicInput("  systems   robotics  "), "systems robotics");
  assert.match(apiClient, /export function createApiClient/);
  assert.match(storage, /export function createSnapshotAndDraftController/);
  assert.match(links, /export function createPwaShareController/);
  assert.match(links, /export function createLinkCrudController/);
  assert.match(links, /await openSmartDialog\("image"\)/);
  assert.match(links, /await openSmartDialog\("url"\)/);
  assert.match(imageImport, /export \{[^}]*\bsetSmartImageFile\b[^}]*\bsetSmartStatus\b/);
  assert.match(notes, /export function createNoteVoiceController/);
  assert.match(notes, /export function createNoteCrudController/);
  assert.match(admin, /export function createAdminTotpController/);
  assert.match(admin, /export function createAdminOrganizationController/);
  assert.doesNotMatch(admin, /\bescapeHtml\s*\(/);
  assert.match(runtime, /collectElements\(/);
  assert.match(runtime, /createPersistenceController\(/);
  assert.match(runtime, /createApiClient\(/);
  assert.match(runtime, /createSnapshotAndDraftController\(/);
  assert.match(runtime, /createPwaShareController\(/);
  assert.match(runtime, /createLinkCrudController\(/);
  assert.match(runtime, /createNoteVoiceController\(/);
  assert.match(runtime, /createNoteCrudController\(/);
  assert.match(runtime, /createAdminTotpController\(/);
  assert.match(runtime, /createAdminOrganizationController\(/);
  assert.doesNotMatch(runtime, /\bqrDialogPayload\b/);
});
