import assert from "node:assert/strict";
import { existsSync, readFileSync } from "node:fs";
import { fileURLToPath } from "node:url";
import { dirname, resolve } from "node:path";

const root = resolve(dirname(fileURLToPath(import.meta.url)), "..");
const manifest = JSON.parse(readFileSync(resolve(root, "manifest.webmanifest"), "utf8"));

assert.equal(manifest.display, "standalone");
assert.equal(manifest.id, "/");
assert.equal(manifest.share_target.method, "POST");
assert.equal(existsSync(resolve(root, "service-worker.js")), true);
assert.equal(existsSync(resolve(root, "offline.html")), true);

for (const [name, width, height] of [
  ["icon-192.png", 192, 192],
  ["icon-512.png", 512, 512],
  ["icon-maskable-512.png", 512, 512]
]) {
  const file = readFileSync(resolve(root, name));
  assert.equal(file.toString("ascii", 1, 4), "PNG");
  assert.equal(file.readUInt32BE(16), width);
  assert.equal(file.readUInt32BE(20), height);
}

console.log("PWA manifest, service worker, offline shell, and icons verified.");
