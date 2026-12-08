import test from "node:test";
import assert from "node:assert/strict";

import { fetchSiteMetadata, parseMetadata } from "../functions/_lib/metadata.mjs";

test("parseMetadata extracts title, description, og image, and icon", () => {
  const html = `
    <!doctype html>
    <html>
      <head>
        <title>Fallback Title</title>
        <meta property="og:title" content="AI Tool">
        <meta name="description" content="A useful AI website.">
        <meta property="og:image" content="/assets/card.png">
        <link rel="shortcut icon" href="/favicon.ico">
      </head>
      <body></body>
    </html>
  `;

  const metadata = parseMetadata(html, "https://example.com/path/page");

  assert.equal(metadata.title, "AI Tool");
  assert.equal(metadata.description, "A useful AI website.");
  assert.equal(metadata.imageUrl, "https://example.com/assets/card.png");
  assert.equal(metadata.faviconUrl, "https://example.com/favicon.ico");
});

test("parseMetadata falls back to title and generated favicon", () => {
  const metadata = parseMetadata(
    "<html><head><title>Only Title</title></head><body></body></html>",
    "https://docs.example.com"
  );

  assert.equal(metadata.title, "Only Title");
  assert.equal(metadata.description, "");
  assert.equal(metadata.imageUrl, "");
  assert.equal(metadata.faviconUrl, "https://docs.example.com/favicon.ico");
});
test("fetchSiteMetadata rejects local and private URLs before fetching", async () => {
  const unsafeUrls = [
    "http://localhost/",
    "http://127.0.0.1/",
    "http://10.0.0.5/",
    "http://172.16.0.1/",
    "http://192.168.1.1/",
    "http://169.254.169.254/latest/meta-data/",
    "http://100.100.100.200/",
    "http://metadata.google.internal/"
  ];

  for (const url of unsafeUrls) {
    let called = false;
    await assert.rejects(
      () =>
        fetchSiteMetadata(url, async () => {
          called = true;
          return new Response("<title>Unsafe</title>", {
            headers: { "content-type": "text/html" }
          });
        }),
      /security reasons/
    );
    assert.equal(called, false, `${url} should be blocked before fetch`);
  }
});

test("fetchSiteMetadata rejects redirects to unsafe URLs", async () => {
  const calls = [];

  await assert.rejects(
    () =>
      fetchSiteMetadata("https://example.com/start", async (url) => {
        calls.push(String(url));
        return new Response("", {
          status: 302,
          headers: { location: "http://127.0.0.1/admin" }
        });
      }),
    /security reasons/
  );

  assert.deepEqual(calls, ["https://example.com/start"]);
});

test("fetchSiteMetadata follows safe redirects and parses public pages", async () => {
  const calls = [];

  const metadata = await fetchSiteMetadata("https://example.com/start", async (url) => {
    calls.push(String(url));
    if (String(url).endsWith("/start")) {
      return new Response("", {
        status: 302,
        headers: { location: "/final" }
      });
    }

    return new Response("<html><head><title>Final Page</title></head></html>", {
      headers: { "content-type": "text/html; charset=utf-8" }
    });
  });

  assert.deepEqual(calls, ["https://example.com/start", "https://example.com/final"]);
  assert.equal(metadata.title, "Final Page");
});

test("fetchSiteMetadata rejects an oversized HTML response from Content-Length", async () => {
  let textWasRead = false;

  await assert.rejects(
    () =>
      fetchSiteMetadata("https://example.com/", async () => ({
        ok: true,
        status: 200,
        url: "https://example.com/",
        headers: new Headers({
          "content-type": "text/html; charset=utf-8",
          "content-length": "240001"
        }),
        text: async () => {
          textWasRead = true;
          return "<title>Too large</title>";
        }
      })),
    /too large/i
  );

  assert.equal(textWasRead, false);
});

test("fetchSiteMetadata reads unknown-length HTML as a capped stream and cancels it", async () => {
  let cancelled = false;
  const bytes = new TextEncoder().encode("<title>Stream Page</title>" + "x".repeat(250000));
  const reader = {
    readCalls: 0,
    async read() {
      this.readCalls += 1;
      if (this.readCalls === 1) {
        return { done: false, value: bytes };
      }
      return { done: true, value: undefined };
    },
    async cancel() {
      cancelled = true;
    },
    releaseLock() {}
  };

  const metadata = await fetchSiteMetadata("https://example.com/", async () => ({
    ok: true,
    status: 200,
    url: "https://example.com/",
    headers: new Headers({ "content-type": "text/html; charset=utf-8" }),
    body: { getReader: () => reader },
    text: async () => {
      throw new Error("response.text() must not be used");
    }
  }));

  assert.equal(metadata.title, "Stream Page");
  assert.equal(cancelled, true);
  assert.equal(reader.readCalls, 1);
});