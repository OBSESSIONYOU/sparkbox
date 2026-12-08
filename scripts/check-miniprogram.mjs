import { readFileSync, readdirSync, statSync, existsSync } from "node:fs";
import { join, relative, resolve, dirname } from "node:path";
import { fileURLToPath } from "node:url";
import { createRequire } from "node:module";

const root = resolve(dirname(fileURLToPath(import.meta.url)), "..");
const mini = join(root, "miniprogram");
const errors = [];

function walk(directory) {
  return readdirSync(directory).flatMap((name) => {
    const path = join(directory, name);
    return statSync(path).isDirectory() ? walk(path) : [path];
  });
}

const files = walk(mini);
const jsFiles = files.filter((file) => file.endsWith(".js"));
const jsonFiles = files.filter((file) => file.endsWith(".json"));
const wxmlFiles = files.filter((file) => file.endsWith(".wxml"));
const wxssFiles = files.filter((file) => file.endsWith(".wxss"));

for (const file of jsonFiles) {
  try {
    JSON.parse(readFileSync(file, "utf8"));
  } catch (error) {
    errors.push(relative(mini, file) + ": invalid JSON (" + error.message + ")");
  }
}

for (const file of jsFiles) {
  const source = readFileSync(file, "utf8");
  try {
    new Function(source);
  } catch (error) {
    errors.push(relative(mini, file) + ": syntax error (" + error.message + ")");
  }
  for (const pattern of ["document.", "window.", "localStorage", "navigator."]) {
    if (source.includes(pattern)) errors.push(relative(mini, file) + ": uses browser API " + pattern);
  }
}

const app = JSON.parse(readFileSync(join(mini, "app.json"), "utf8"));
for (const page of app.pages || []) {
  for (const extension of [".js", ".json", ".wxml", ".wxss"]) {
    const file = join(mini, page + extension);
    if (!existsSync(file)) errors.push("app.json page missing: " + page + extension);
  }
}

function checkWxml(file) {
  const source = readFileSync(file, "utf8").replace(/<!--[\s\S]*?-->/g, "");
  const stack = [];
  const tagPattern = /<(\/?)([a-zA-Z][\w-]*)([^>]*?)(\/?)>/g;
  let match;
  while ((match = tagPattern.exec(source))) {
    const closing = match[1] === "/";
    const name = match[2];
    const selfClosing = match[4] === "/";
    if (selfClosing) continue;
    if (closing) {
      const open = stack.pop();
      if (open !== name) errors.push(relative(mini, file) + ": mismatched </" + name + "> (open: " + (open || "none") + ")");
    } else {
      stack.push(name);
    }
  }
  if (stack.length) errors.push(relative(mini, file) + ": unclosed tags " + stack.join(", "));
}

for (const file of wxmlFiles) checkWxml(file);

for (const file of wxssFiles) {
  const source = readFileSync(file, "utf8");
  const open = (source.match(/{/g) || []).length;
  const close = (source.match(/}/g) || []).length;
  if (open !== close) errors.push(relative(mini, file) + ": unbalanced braces " + open + "/" + close);
  if (/color-mix\(|backdrop-filter|:root|@media/.test(source)) {
    errors.push(relative(mini, file) + ": uses web-only CSS feature");
  }
}

for (const file of wxmlFiles) {
  const source = readFileSync(file, "utf8");
  const pageJs = file.replace(/\.wxml$/, ".js");
  if (!existsSync(pageJs)) continue;
  const js = readFileSync(pageJs, "utf8");
  const handlers = new Set();
  const handlerPattern = /(?:bind|catch)(?:tap|input|change|confirm|longpress|submit|scroll|load|error)="([A-Za-z_$][\w$]*)"/g;
  let match;
  while ((match = handlerPattern.exec(source))) handlers.add(match[1]);
  for (const name of handlers) {
    if (!new RegExp("\\b" + name + "\\s*:").test(js) && !new RegExp("function\\s+" + name + "\\b").test(js)) {
      errors.push(relative(mini, file) + ": handler not found in page JS: " + name);
    }
  }
}

const require = createRequire(import.meta.url);
const { prepare, hostOf } = require(join(mini, "utils", "format.js"));
const mockPath = join(mini, "data", "links.js");
const { links } = existsSync(mockPath)
  ? require(mockPath)
  : { links: [{ id: "demo-chatgpt", title: "ChatGPT", url: "https://chatgpt.com/", category: "AI 工具", tags: ["对话"] }] };
if (hostOf("https://example.com/a/b") !== "example.com") errors.push("format.hostOf regression");
if (prepare({ title: "T", url: "https://example.com/x" }, 0).host !== "example.com") errors.push("format.prepare regression");
if (!links.length || links.some((link) => !prepare(link, 0))) errors.push("mock data cannot be normalized");

if (errors.length) {
  console.error("MINIPROGRAM CHECK FAILED");
  for (const error of errors) console.error(" - " + error);
  process.exit(1);
}

console.log("MINIPROGRAM OK: " + jsonFiles.length + " json, " + jsFiles.length + " js, " + wxmlFiles.length + " wxml, " + wxssFiles.length + " wxss");
