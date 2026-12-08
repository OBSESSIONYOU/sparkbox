import test from "node:test";
import assert from "node:assert/strict";
import { existsSync, readFileSync } from "node:fs";
import { fileURLToPath } from "node:url";
import { dirname, resolve } from "node:path";
import { readApplicationSource } from "./helpers/application-source.mjs";

const __dirname = dirname(fileURLToPath(import.meta.url));
const root = resolve(__dirname, "..");

function readProjectFile(name) {
  return name === "app.js" ? readApplicationSource() : readFileSync(resolve(root, name), "utf8");
}

function readPngSize(name) {
  const bytes = readFileSync(resolve(root, name));
  assert.equal(bytes.toString("ascii", 1, 4), "PNG");
  return {
    width: bytes.readUInt32BE(16),
    height: bytes.readUInt32BE(20)
  };
}

test("PWA manifest has install metadata and shortcuts", () => {
  const manifest = JSON.parse(readProjectFile("manifest.webmanifest"));

  assert.equal(manifest.id, "/");
  assert.equal(manifest.start_url, "/");
  assert.equal(manifest.scope, "/");
  assert.equal(manifest.display, "standalone");
  assert.equal(manifest.orientation, "portrait-primary");
  assert.ok(Array.isArray(manifest.categories));
  assert.ok(manifest.icons.some((item) => item.sizes === "192x192"));
  assert.ok(manifest.icons.some((item) => item.sizes === "512x512"));
  assert.ok(manifest.icons.some((item) => item.purpose === "maskable"));
  assert.ok(manifest.shortcuts.some((item) => item.url.includes("action=search")));
  assert.ok(manifest.shortcuts.some((item) => item.url.includes("action=add")));
  assert.ok(manifest.shortcuts.some((item) => item.url.includes("action=image-import")));
});

test("PWA icon files have the required dimensions", () => {
  assert.deepEqual(readPngSize("icon-192.png"), { width: 192, height: 192 });
  assert.deepEqual(readPngSize("icon-512.png"), { width: 512, height: 512 });
  assert.deepEqual(readPngSize("icon-maskable-512.png"), { width: 512, height: 512 });
});

test("offline shell and service worker exist", () => {
  assert.equal(existsSync(resolve(root, "offline.html")), true);
  assert.equal(existsSync(resolve(root, "service-worker.js")), true);
});

test("service worker never caches APIs, POST, or authorization requests", () => {
  const worker = readProjectFile("service-worker.js");

  assert.match(worker, /request\.method\s*!==\s*["']GET["']/);
  assert.match(worker, /\/api\//);
  assert.match(worker, /authorization/i);
  assert.match(worker, /offline\.html/);
  assert.match(worker, /response && response\.ok/);
});

test("service worker checks the network before serving cached static assets", () => {
  const worker = readProjectFile("service-worker.js");

  assert.match(worker, /function networkFirstStatic\(request\)/);
  assert.match(worker, /networkFirstStatic\(request\)/);
  assert.match(worker, /return cached \|\| Response\.error\(\)/);
  assert.doesNotMatch(worker, /function cacheFirstStatic\(request\)/);
});

test("index exposes a manual PWA install entry", () => {
  const html = readProjectFile("index.html");
  const app = readProjectFile("app.js");

  assert.match(html, /id="installAppButton"/);
  assert.match(html, /安装到手机/);
  assert.match(app, /\bregisterServiceWorker\b/);
  assert.match(app, /\bhandleInstallPrompt\b/);
  assert.match(app, /\bopenInstallHelp\b/);
});

test("security headers allow same-origin microphone for voice notes while blocking unused sensors", () => {
  const headers = readProjectFile("_headers");

  assert.match(headers, /Permissions-Policy:[^\n]*\bmicrophone=\(self\)/);
  assert.match(headers, /Permissions-Policy:[^\n]*\bcamera=\(\)/);
  assert.match(headers, /Permissions-Policy:[^\n]*\bgeolocation=\(\)/);
  assert.match(headers, /Permissions-Policy:[^\n]*\bpayment=\(\)/);
});
