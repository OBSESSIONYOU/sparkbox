import test from "node:test";
import assert from "node:assert/strict";
import { readFileSync } from "node:fs";

const packageJson = JSON.parse(readFileSync(new URL("../package.json", import.meta.url), "utf8"));
const buildScript = readFileSync(new URL("../scripts/build.mjs", import.meta.url), "utf8");
const workflow = readFileSync(new URL("../.github/workflows/ci.yml", import.meta.url), "utf8");

test("static assets use the cross-platform build pipeline", () => {
  assert.equal(packageJson.scripts.build, "node scripts/build.mjs");
  assert.equal(packageJson.scripts["sync:dist"], undefined);
  assert.match(packageJson.scripts.deploy, /^npm run build && /);
  assert.match(buildScript, /node:fs/);
  assert.match(buildScript, /esbuild/);
  assert.doesNotMatch(buildScript, /powershell|Copy-Item|xcopy/i);
  assert.match(workflow, /npm run build/);
});
