import test from "node:test";
import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import { fileURLToPath } from "node:url";
import { dirname, resolve } from "node:path";
import { readApplicationSource } from "./helpers/application-source.mjs";

const __dirname = dirname(fileURLToPath(import.meta.url));
const root = resolve(__dirname, "..");
const app = readApplicationSource();
const manifest = JSON.parse(readFileSync(resolve(root, "manifest.webmanifest"), "utf8"));

test("manifest declares a multipart share target", () => {
  assert.equal(manifest.share_target.method, "POST");
  assert.equal(manifest.share_target.enctype, "multipart/form-data");
  assert.equal(manifest.share_target.params.url, "url");
  assert.equal(manifest.share_target.params.text, "text");
});

test("share target implementation preserves full web URLs", () => {
  assert.match(app, /\bopenShareInbox\b/);
  assert.match(app, /\bconsumeSharePayload\b/);
  assert.match(app, /\bextractSharedUrl\b/);
  assert.match(app, /SHARE_PAYLOAD_TTL_MS\s*=\s*30\s*\*\s*60\s*\*\s*1000/);
  assert.match(app, /https?:\/\//);
  assert.match(app, /history\.replaceState/);
  assert.match(app, /indexedDB\.open/);
  assert.match(app, /shareInbox/);
});

test("service worker stores share posts temporarily and redirects", () => {
  const worker = readFileSync(resolve(root, "service-worker.js"), "utf8");
  assert.match(worker, /\/share-target/);
  assert.match(worker, /formData\(\)/);
  assert.match(worker, /Response\.redirect\(["']\/?\?share=1/);
  assert.match(worker, /shareInbox/);
  assert.match(worker, /30\s*\*\s*60\s*\*\s*1000/);
});

test("server-side share target fallback redirects when the service worker is unavailable", async () => {
  const { onRequestGet, onRequestPost } = await import("../functions/share-target.js");

  const post = await onRequestPost({ request: new Request("https://site.test/share-target", { method: "POST" }) });
  assert.equal(post.status, 303);
  assert.equal(post.headers.get("Location"), "https://site.test/?share-error=unsupported");

  const directVisit = await onRequestGet({ request: new Request("https://site.test/share-target") });
  assert.equal(directVisit.status, 302);
  assert.equal(directVisit.headers.get("Location"), "https://site.test/");
});
