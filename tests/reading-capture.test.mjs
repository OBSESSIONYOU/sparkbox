import test from "node:test";
import assert from "node:assert/strict";
import vm from "node:vm";
import { buildBookmarklet, parseCapturePayload, buildReadingNote } from "../src/core/capture-model.js";
import { extractReadableArticle, fetchArticle } from "../functions/_lib/article.mjs";
import { onRequestPost as captureArticle } from "../functions/api/article.js";

test("desktop capture sends only URL, title and selection in a fragment to the configured site", () => {
  const bookmarklet = buildBookmarklet("https://sparkbox.test/");
  let opened;
  vm.runInNewContext(bookmarklet.replace(/^javascript:/, ""), {
    location: { href: "https://example.com/article?q=1#part" },
    document: { title: "文章标题" },
    window: { getSelection: () => "选中摘录", open: (...args) => { opened = args; } },
    encodeURIComponent, JSON
  });
  assert.ok(opened);
  const target = new URL(opened[0]);
  assert.equal(target.origin, "https://sparkbox.test");
  assert.equal(target.search, "");
  assert.deepEqual(parseCapturePayload(target.hash), {
    url: "https://example.com/article?q=1#part", title: "文章标题", text: "选中摘录"
  });
  assert.match(opened[2], /noopener/);
});

test("capture parser rejects unsafe URLs, malformed data and oversized payloads", () => {
  const hash = (value) => "#capture=" + encodeURIComponent(JSON.stringify(value));
  assert.equal(parseCapturePayload(hash({ url: "javascript:alert(1)" })), null);
  assert.equal(parseCapturePayload("#capture=%broken"), null);
  assert.equal(parseCapturePayload(hash({ url: "https://example.com", text: "x".repeat(70_000) })), null);
  assert.throws(() => buildBookmarklet("javascript:alert(1)"), /网址/);
});

test("reading note retains source and capture date, stays private and fits the note limit", () => {
  const note = buildReadingNote({ url: "https://example.com/article", title: "原文", text: "正文".repeat(12_000), annotation: "批注", fetchedAt: "2026-10-17T12:00:00Z" });
  assert.equal(note.visibility, "private");
  assert.match(note.content, /https:\/\/example.com\/article/);
  assert.match(note.content, /2026-10-17T12:00:00.000Z/);
  assert.match(note.content, /批注/);
  assert.ok(note.content.length <= 20_000);
  const longUrlNote = buildReadingNote({ url: "https://example.com/?q=" + "x".repeat(7000), text: "x".repeat(16000), annotation: "y".repeat(2000) });
  assert.ok(longUrlNote.content.length <= 20_000);
  assert.ok(longUrlNote.content.endsWith("y".repeat(2000)));
});

test("article extraction prefers main article and removes scripts, navigation and forms", () => {
  const html = `<html><head><title>标题 &amp; 测试</title></head><body><nav>不要导航</nav><article><h1>正文标题</h1><p>第一段 &lt;script&gt; &#20013;&#25991;</p><script>不要脚本</script><style>不要样式</style><form>不要表单</form><p>第二段</p></article><footer>不要页脚</footer></body></html>`;
  const article = extractReadableArticle(html, "https://example.com/article");
  assert.equal(article.title, "标题 & 测试");
  assert.match(article.text, /正文标题/);
  assert.match(article.text, /第一段 <script> 中文/);
  assert.match(article.text, /第二段/);
  assert.doesNotMatch(article.text, /不要/);
});

test("article fetching blocks unsafe redirect destinations before the second fetch", async () => {
  const calls = [];
  await assert.rejects(() => fetchArticle("https://example.com/article", async (url) => {
    calls.push(url);
    return new Response("", { status: 302, headers: { location: "http://127.0.0.1/private" } });
  }), /security reasons/);
  assert.equal(calls.length, 1);
});

test("article fetch extracts bounded text without executing third party code", async () => {
  const article = await fetchArticle("https://example.com/article", async () => new Response(
    "<title>长文</title><main><p>" + "正文内容".repeat(8_000) + "</p></main>",
    { headers: { "content-type": "text/html" } }
  ));
  assert.equal(article.title, "长文");
  assert.ok(article.text.length <= 16_000);
  assert.equal(article.truncated, true);
  assert.match(article.fetchedAt, /^\d{4}-/);
});

test("article API requires admin and rejects private destinations", async () => {
  const request = (url, token) => new Request("https://sparkbox.test/api/article", {
    method: "POST", headers: { "Content-Type": "application/json", ...(token ? { Authorization: "Bearer " + token } : {}) },
    body: JSON.stringify({ url })
  });
  const denied = await captureArticle({ request: request("https://example.com"), env: { ADMIN_TOKEN: "fixture" } });
  assert.equal(denied.status, 401);
  const unsafe = await captureArticle({ request: request("http://127.0.0.1/", "fixture"), env: { ADMIN_TOKEN: "fixture" } });
  assert.equal(unsafe.status, 400);
  assert.equal(unsafe.headers.get("Cache-Control"), "no-store");
});

test("article API treats malformed JSON and non-object input as client errors", async () => {
  for (const body of ["{broken", "null", "[]", '"https://example.com"']) {
    const response = await captureArticle({
      request: new Request("https://sparkbox.test/api/article", {
        method: "POST",
        headers: { "Content-Type": "application/json", Authorization: "Bearer fixture" },
        body
      }),
      env: { ADMIN_TOKEN: "fixture" }
    });
    assert.equal(response.status, 400, body);
    assert.equal(response.headers.get("Cache-Control"), "no-store");
  }
});

test("article API preserves the shared request size limit", async () => {
  const response = await captureArticle({
    request: new Request("https://sparkbox.test/api/article", {
      method: "POST",
      headers: { "Content-Type": "application/json", Authorization: "Bearer fixture" },
      body: JSON.stringify({ url: "https://example.com", padding: "x".repeat(240_000) })
    }),
    env: { ADMIN_TOKEN: "fixture" }
  });
  assert.equal(response.status, 413);
});
