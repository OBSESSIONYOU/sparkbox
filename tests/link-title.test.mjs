import test from "node:test";
import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import { fileURLToPath } from "node:url";
import { dirname, resolve } from "node:path";
import { readApplicationSource } from "./helpers/application-source.mjs";

const __dirname = dirname(fileURLToPath(import.meta.url));
const root = resolve(__dirname, "..");
const app = readApplicationSource();

function extractFunction(source, name) {
  const marker = `function ${name}(`;
  const start = source.indexOf(marker);
  assert.notEqual(start, -1, `${name} should exist`);
  const bodyStart = source.indexOf("{", start);
  let depth = 0;
  for (let index = bodyStart; index < source.length; index += 1) {
    const char = source[index];
    if (char === "{") {
      depth += 1;
    } else if (char === "}") {
      depth -= 1;
      if (depth === 0) {
        return source.slice(start, index + 1);
      }
    }
  }
  assert.fail(`${name} body should close`);
}

function extractConst(source, name) {
  const match = source.match(new RegExp(`var ${name} = ([\\s\\S]*?);\\r?\\n`));
  assert.ok(match, `${name} should exist`);
  return match[1];
}

// 把 app.js 里的纯函数抽出来直接在 Node 里跑，验证真实的解析行为
const factory = new Function(`
  var SITE_LABEL_SUFFIXES = ${extractConst(app, "SITE_LABEL_SUFFIXES")};
  var IPV4_HOST_PATTERN = ${extractConst(app, "IPV4_HOST_PATTERN")};
  var FALLBACK_LINK_TITLE = ${extractConst(app, "FALLBACK_LINK_TITLE")};
  ${extractFunction(app, "parseHostname")}
  ${extractFunction(app, "getHostname")}
  ${extractFunction(app, "getSiteLabel")}
  ${extractFunction(app, "getAutoLinkTitle")}
  return {
    getHostname: getHostname,
    getSiteLabel: getSiteLabel,
    getAutoLinkTitle: getAutoLinkTitle
  };
`);

const { getHostname, getSiteLabel, getAutoLinkTitle } = factory();

test("自动标题从网址解析主域名名称部分", () => {
  const cases = [
    // 需求里给的两个例子
    { url: "https://ikuuu.foo/auth/register?code=g1KL", expected: "ikuuu" },
    { url: "https://www.ikuuu.foo:8080/path?x=1", expected: "ikuuu" },
    // 省略协议头的写法
    { url: "ikuuu.foo/auth/register?code=g1KL", expected: "ikuuu" },
    { url: "www.ikuuu.foo:8080/path?x=1", expected: "ikuuu" },
    // 协议头与 www 前缀
    { url: "http://www.example.com", expected: "example" },
    { url: "https://example.com/path/to/page?q=1#top", expected: "example" },
    // 多级后缀
    { url: "https://example.com.cn/page", expected: "example" },
    { url: "https://shop.example.co.uk", expected: "example" },
    { url: "http://www.example.co.jp/a/b", expected: "example" },
    { url: "https://a.b.example.com.cn", expected: "example" },
    // 子域名取主域名部分
    { url: "https://docs.github.com/en/get-started", expected: "github" }
  ];

  for (const item of cases) {
    assert.equal(getSiteLabel(item.url), item.expected, item.url);
    assert.equal(getAutoLinkTitle(item.url), item.expected, item.url);
  }
});

test("自动标题正确处理 IP 地址", () => {
  assert.equal(getSiteLabel("https://192.168.1.1:8080/path"), "192.168.1.1");
  assert.equal(getSiteLabel("http://127.0.0.1"), "127.0.0.1");
  assert.equal(getAutoLinkTitle("https://192.168.1.1:8080/path"), "192.168.1.1");
  // IPv6：URL 的 hostname 带方括号，标题里去掉
  assert.equal(getSiteLabel("https://[::1]:8080/"), "::1");
});

test("自动标题在解析失败时使用兜底标题", () => {
  assert.equal(getSiteLabel(""), "");
  assert.equal(getAutoLinkTitle(""), "未命名链接");
  assert.equal(getAutoLinkTitle("http://"), "未命名链接");
  assert.equal(getAutoLinkTitle("   "), "未命名链接");
});

test("getHostname 兼容不带协议头的网址并去掉端口与 www", () => {
  assert.equal(getHostname("https://www.ikuuu.foo:8080/path?x=1"), "ikuuu.foo");
  assert.equal(getHostname("ikuuu.foo/auth/register?code=g1KL"), "ikuuu.foo");
  assert.equal(getHostname("www.ikuuu.foo:8080/path?x=1"), "ikuuu.foo");
  assert.equal(getHostname("localhost:3000"), "localhost");
  assert.equal(getHostname(""), "");
});

test("保存时只在标题为空才自动填充，手填标题不会被覆盖", () => {
  // 填充前先判断标题是否为空
  assert.match(app, /elements\.form\.elements\.title\.value\.trim\(\) === ""/);
  // 填充逻辑走带兜底的 getAutoLinkTitle
  assert.match(app, /elements\.form\.elements\.title\.value = getAutoLinkTitle\(/);
  // 不再直接调用没有兜底的 getSiteLabel
  assert.doesNotMatch(app, /elements\.form\.elements\.title\.value = getSiteLabel\(/);
  // 标题输入框允许留空（没有 required），校验只作用于网址
  const html = readFileSync(resolve(root, "index.html"), "utf8");
  assert.match(html, /<input name="title" autocomplete="off" placeholder="留空将用网址自动命名/);
});

test("手动编辑标题后即使与自动标题相同也不会被网址变化覆盖", () => {
  const markBody = extractFunction(app, "markLinkTitleEdited");
  const result = new Function(`
    var SITE_LABEL_SUFFIXES = ${extractConst(app, "SITE_LABEL_SUFFIXES")};
    var IPV4_HOST_PATTERN = ${extractConst(app, "IPV4_HOST_PATTERN")};
    ${extractFunction(app, "parseHostname")}
    ${extractFunction(app, "getHostname")}
    ${extractFunction(app, "getSiteLabel")}
    var state = { editingLink: null, linkTitleAutofilled: true };
    var elements = { form: { elements: { title: { value: "example" }, url: { value: "https://example.com" } } } };
    ${markBody}
    markLinkTitleEdited();
    return state.linkTitleAutofilled;
  `)();

  assert.equal(result, false);
});
