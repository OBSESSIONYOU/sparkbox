import test from "node:test";
import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import { fileURLToPath } from "node:url";
import { dirname, resolve } from "node:path";
import { readApplicationSource } from "./helpers/application-source.mjs";

const __dirname = dirname(fileURLToPath(import.meta.url));
const root = resolve(__dirname, "..");

test("mobile navigation exposes four single-hand actions", () => {
  const html = readFileSync(resolve(root, "index.html"), "utf8");
  const app = readApplicationSource();
  const css = readFileSync(resolve(root, "styles.css"), "utf8");

  assert.match(html, /id="mobileBottomNav"/);
  for (const action of ["home", "search", "add", "tools"]) {
    assert.match(html, new RegExp(`data-mobile-action="${action}"`));
  }
  assert.match(app, /\bhandleMobileNavigation\b/);
  assert.match(app, /mobileBottomNav/);
  assert.match(css, /\.mobile-bottom-nav\s*\{\s*display:\s*none/);
  assert.match(css, /safe-area-inset-bottom/);
  assert.match(css, /#themeToggleButton[\s\S]*#openToolboxButton[\s\S]*display:\s*none/);
  assert.match(css, /\.toast\s*\{[\s\S]*z-index:\s*60/);
  assert.match(css, /\.toast\s*\{[\s\S]*bottom:\s*calc\(82px \+ env\(safe-area-inset-bottom\)\)/);
});
