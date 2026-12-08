import { execFileSync } from "node:child_process";
import { readdirSync } from "node:fs";
import { join } from "node:path";

const FUNCTIONS_DIR = "functions";

function listScriptFiles(directory) {
  const files = [];
  for (const entry of readdirSync(directory, { withFileTypes: true })) {
    const entryPath = join(directory, entry.name);
    if (entry.isDirectory()) {
      files.push(...listScriptFiles(entryPath));
    } else if (/\.(js|mjs)$/.test(entry.name)) {
      files.push(entryPath);
    }
  }
  return files;
}

for (const file of listScriptFiles(FUNCTIONS_DIR)) {
  execFileSync(process.execPath, ["--check", file], { stdio: "inherit" });
}
