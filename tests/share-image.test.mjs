import test from "node:test";
import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import { fileURLToPath } from "node:url";
import { dirname, resolve } from "node:path";
import { readApplicationSource } from "./helpers/application-source.mjs";

const __dirname = dirname(fileURLToPath(import.meta.url));
const root = resolve(__dirname, "..");
const app = readApplicationSource();
const worker = readFileSync(resolve(root, "service-worker.js"), "utf8");
const manifest = JSON.parse(readFileSync(resolve(root, "manifest.webmanifest"), "utf8"));

test("share target accepts at most one supported image", () => {
  const fileRule = manifest.share_target.params.files[0];
  assert.equal(fileRule.name, "image");
  assert.equal(fileRule.max, 1);
  assert.deepEqual(fileRule.accept.sort(), ["image/jpeg", "image/png", "image/webp"]);
});

test("shared image uses the existing preview and 4MB validation path", () => {
  assert.match(worker, /image\/png/);
  assert.match(worker, /image\/jpeg/);
  assert.match(worker, /image\/webp/);
  assert.match(worker, /4\s*\*\s*1024\s*\*\s*1024/);
  assert.match(app, /setSmartImageFile\(sharedFile,\s*["']shared["']\)/);
  assert.match(app, /new File\(\[payload\.image\.blob\]/);
  assert.match(app, /clearSharePayload/);
});
