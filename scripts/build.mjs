import assert from "node:assert/strict";
import {
  copyFileSync,
  cpSync,
  existsSync,
  mkdirSync,
  readdirSync,
  readFileSync,
  rmSync,
  writeFileSync
} from "node:fs";
import { dirname, join, resolve } from "node:path";
import { fileURLToPath } from "node:url";
import { build, transform } from "esbuild";
import { zipSync } from "fflate";

const root = resolve(dirname(fileURLToPath(import.meta.url)), "..");
const dist = join(root, "dist");
const staticFiles = [
  "_headers",
  "index.html",
  "manifest.webmanifest",
  "icon.svg",
  "offline.html",
  "icon-192.png",
  "icon-512.png",
  "icon-maskable-512.png"
];
const rootScriptFiles = [
  "links-data.js",
  "qrcode-generator.js",
  "jsQR.js",
  "markdown.js",
  "theme-boot.js"
];

rmSync(dist, { recursive: true, force: true });
mkdirSync(dist, { recursive: true });
cpSync(join(root, "src"), join(dist, "src"), { recursive: true });

function collectJavaScriptFiles(directory) {
  return readdirSync(directory, { withFileTypes: true }).flatMap((entry) => {
    const filePath = join(directory, entry.name);
    return entry.isDirectory() ? collectJavaScriptFiles(filePath) : filePath.endsWith(".js") ? [filePath] : [];
  });
}

for (const entryPoint of collectJavaScriptFiles(join(root, "src"))) {
  const relativePath = entryPoint.slice(join(root, "src").length + 1);
  const outputPath = join(dist, "src", relativePath);
  mkdirSync(dirname(outputPath), { recursive: true });
  await build({
    entryPoints: [entryPoint],
    outfile: outputPath,
    bundle: false,
    minify: true,
    charset: "utf8",
    legalComments: "none",
    platform: "browser",
    target: "es2020"
  });
}

for (const file of staticFiles) {
  copyFileSync(join(root, file), join(dist, file));
}

for (const file of rootScriptFiles) {
  const raw = readFileSync(join(root, file), "utf8");
  const minified = await transform(raw, {
    loader: "js",
    minify: true,
    charset: "utf8",
    legalComments: "none",
    target: "es2020"
  });
  writeFileSync(join(dist, file), minified.code);
}

const extension = join(root, "browser-extension");
const manifestBytes = readFileSync(join(extension, "manifest.json"));
const manifest = JSON.parse(manifestBytes.toString("utf8"));
const extensionFiles = new Set([
  manifest.background.service_worker,
  manifest.action.default_popup,
  "popup.css",
  "popup.js",
  ...Object.values(manifest.icons),
  ...Object.values(manifest.action.default_icon)
]);
const zipEntries = { "manifest.json": manifestBytes };
for (const file of extensionFiles) {
  if (file.endsWith(".js") || file.endsWith(".css")) {
    const raw = readFileSync(join(extension, file), "utf8");
    const minified = await transform(raw, {
      loader: file.endsWith(".css") ? "css" : "js",
      minify: true,
      charset: "utf8",
      legalComments: "none",
      target: "es2022"
    });
    zipEntries[file] = new TextEncoder().encode(minified.code);
  } else {
    zipEntries[file] = readFileSync(join(extension, file));
  }
}
writeFileSync(join(dist, "sparkbox-extension.zip"), zipSync(zipEntries));

await build({
  entryPoints: [join(root, "src/compat-app.js")],
  outfile: join(dist, "app.js"),
  bundle: false,
  minify: true,
  legalComments: "none",
  platform: "browser",
  target: "es2020"
});

await build({
  entryPoints: [join(root, "styles.css")],
  outfile: join(dist, "styles.css"),
  minify: true
});

await build({
  entryPoints: [join(root, "collection-polish.css")],
  outfile: join(dist, "collection-polish.css"),
  minify: true
});

await build({
  entryPoints: [join(root, "ui-refresh.css")],
  outfile: join(dist, "ui-refresh.css"),
  minify: true
});

const swSource = readFileSync(join(root, "service-worker.js"), "utf8");
const swVersion = "sparkbox-sw-v" + Date.now();
const sw = swSource.replace(/const SW_VERSION = "[^"]*";/, `const SW_VERSION = "${swVersion}";`);
assert.notEqual(sw, swSource, "service-worker.js must declare SW_VERSION");
const minifiedSw = await transform(sw, {
  loader: "js",
  minify: true,
  charset: "utf8",
  legalComments: "none",
  target: "es2020"
});
writeFileSync(join(dist, "service-worker.js"), minifiedSw.code);

const precacheMatch = sw.match(/const PRECACHE_URLS = \[([\s\S]*?)\];/);
assert.ok(precacheMatch, "service-worker.js must declare PRECACHE_URLS");
const precacheUrls = Array.from(precacheMatch[1].matchAll(/"([^"]+)"/g), (match) => match[1]);
for (const url of precacheUrls) {
  const relativePath = url === "/" ? "index.html" : url.replace(/^\//, "").split("?", 1)[0];
  assert.ok(existsSync(join(dist, relativePath)), `Missing precache asset: ${url}`);
}

console.log(`Built ${dist} with ${swVersion}.`);
