import test from "node:test";
import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import { fileURLToPath } from "node:url";
import { dirname, resolve } from "node:path";

const __dirname = dirname(fileURLToPath(import.meta.url));
const source = readFileSync(resolve(__dirname, "..", "markdown.js"), "utf8");

function loadRenderer() {
  const factory = new Function("window", source + "\nreturn window.renderMarkdown;");
  const renderer = factory({});
  assert.equal(typeof renderer, "function");
  return renderer;
}

test("markdown renderer escapes html before generating tags", () => {
  const render = loadRenderer();
  const html = render("<script>alert(1)</script> 和 <img onerror=alert(1) src=x>");
  assert.doesNotMatch(html, /<script|<img onerror/i);
  assert.match(html, /&lt;script&gt;/);
  assert.match(html, /&lt;img onerror/);
});

test("markdown renderer supports headings, bold, italic, and inline code", () => {
  const render = loadRenderer();
  assert.equal(render("# 标题"), "<h4>标题</h4>");
  assert.equal(render("###### 六级"), "<h6>六级</h6>");
  assert.equal(render("**加粗** 和 *斜体*"), "<p><strong>加粗</strong> 和 <em>斜体</em></p>");
  assert.equal(render("`<b>代码</b>`"), "<p><code>&lt;b&gt;代码&lt;/b&gt;</code></p>");
});

test("markdown renderer fences code blocks without inner parsing", () => {
  const render = loadRenderer();
  const html = render("前文\n```\n**不是加粗** <script>alert(1)</script>\n```\n后文");
  assert.match(html, /<pre><code>/);
  assert.match(html, /\*\*不是加粗\*\*/);
  assert.match(html, /&lt;script&gt;/);
  assert.doesNotMatch(html, /<script>/);
});

test("markdown renderer only allows http, https, and mailto links", () => {
  const render = loadRenderer();
  const safe = render("[官网](https://example.com/) 和 [邮件](mailto:a@b.c)");
  assert.match(safe, /href="https:\/\/example\.com\/"/);
  assert.match(safe, /href="mailto:a@b\.c"/);
  assert.match(safe, /rel="noopener noreferrer"/);

  const evil = render("[点我](javascript:alert(1)) ![图](javascript:alert(2))");
  assert.doesNotMatch(evil, /href="javascript/i);
  assert.doesNotMatch(evil, /src="javascript/i);

  const data = render("[点我](data:text/html,<script>alert(1)</script>)");
  assert.doesNotMatch(data, /href="data:/i);
  assert.doesNotMatch(data, /<script>/i);
});

test("markdown renderer keeps scripts and tags inside inline code harmless", () => {
  const render = loadRenderer();
  const html = render("<script>alert(1)</script> 和 `<img src=x onerror=alert(1)>`");
  assert.doesNotMatch(html, /<script>|<img\s/i);
  assert.match(html, /&lt;script&gt;alert\(1\)&lt;\/script&gt;/);
  assert.match(html, /<code>&lt;img src=x onerror=alert\(1\)&gt;<\/code>/);
});

test("markdown renderer autolinks bare urls and trims trailing punctuation", () => {
  const render = loadRenderer();
  const html = render("看这个 https://example.com/a?b=1&c=2。很好");
  assert.match(html, /<a href="https:\/\/example\.com\/a\?b=1&amp;c=2"/);
  assert.doesNotMatch(html, /<a href="[^"]*。/);
  const chinesePunctuation = render("https://example.com/a，https://example.com/b！");
  assert.match(chinesePunctuation, /example\.com\/a/);
  assert.doesNotMatch(chinesePunctuation, /href="[^"]*，/);

  const quoted = render('访问 "https://example.com/a?b=1&c=2"、\'https://example.com/b\' 和 <https://example.com/c>');
  assert.match(quoted, /&quot;<a href="https:\/\/example\.com\/a\?b=1&amp;c=2"[^>]*>https:\/\/example\.com\/a\?b=1&amp;c=2<\/a>&quot;/);
  assert.match(quoted, /&#39;<a href="https:\/\/example\.com\/b"[^>]*>https:\/\/example\.com\/b<\/a>&#39;/);
  assert.match(quoted, /&lt;<a href="https:\/\/example\.com\/c"[^>]*>https:\/\/example\.com\/c<\/a>&gt;/);
});

test("markdown renderer supports lists, quotes, rules, and line breaks", () => {
  const render = loadRenderer();
  assert.equal(
    render("- 甲\n- 乙"),
    "<ul><li>甲</li><li>乙</li></ul>"
  );
  assert.equal(
    render("1. 第一\n2. 第二\n1、第三"),
    "<ol><li>第一</li><li>第二</li><li>第三</li></ol>"
  );
  assert.match(render("> 引用一行\n> 引用两行"), /<blockquote><p>引用一行<br>引用两行<\/p><\/blockquote>/);
  assert.match(render("---"), /<hr>/);
  assert.match(render("第一行\n第二行"), /<p>第一行<br>第二行<\/p>/);
});

test("markdown renderer supports images with alt text", () => {
  const render = loadRenderer();
  const html = render("![封面](https://example.com/cover.png)");
  assert.match(html, /<img src="https:\/\/example\.com\/cover\.png" alt="封面" loading="lazy">/);
});

test("markdown renderer leaves plain text untouched", () => {
  const render = loadRenderer();
  assert.equal(render("就是普通文字"), "<p>就是普通文字</p>");
  assert.equal(render(""), "");
});
