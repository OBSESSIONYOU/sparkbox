import { readFileSync } from "node:fs";
import { dirname, resolve } from "node:path";
import { fileURLToPath } from "node:url";

const root = resolve(dirname(fileURLToPath(import.meta.url)), "../..");
const sourceFiles = [
  "src/core/dom.js",
  "src/core/state.js",
  "src/core/api-client.js",
  "src/core/storage.js",
  "src/features/links.js",
  "src/features/notes.js",
  "src/features/admin.js",
  "src/features/quick-launcher.js",
  "src/features/import-export.js",
  "src/features/radar.js",
  "src/features/image-import.js",
  "src/features/duplicates.js",
  "src/features/link-check.js",
  "src/toolbox/index.js",
  "src/toolbox/qr.js",
  "src/features/backup-crypto.js",
  "src/core/runtime.js",
  "src/main.js"
];

export function readApplicationSource() {
  return sourceFiles.map((file) => readFileSync(resolve(root, file), "utf8")).join("\n");
}
