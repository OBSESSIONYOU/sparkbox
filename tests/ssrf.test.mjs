import test from "node:test";
import assert from "node:assert/strict";

import { onRequestPost as onCheckLinksPost } from "../functions/api/check-links.js";
import { onRequestPost as onAnalyzePost } from "../functions/api/analyze.js";
import { resolveOpenAIConfig } from "../functions/_lib/openai.mjs";
import { assertPublicHttpUrl } from "../functions/_lib/shared.mjs";

const ADMIN_ENV = { ADMIN_TOKEN: "secret" };

test("assertPublicHttpUrl rejects loopback, private, link-local, and IPv6 literals", () => {
  const blockedUrls = [
    "http://localhost/",
    "http://LOCALHOST./",
    "http://metadata/",
    "http://instance-data/",
    "http://app.local./",
    "http://service.internal./",
    "http://127.0.0.1/",
    "http://10.1.2.3/",
    "http://172.16.0.1/",
    "http://172.31.255.254/",
    "http://192.168.1.1/",
    "http://169.254.169.254/latest/meta-data/",
    "http://0.0.0.0/",
    "http://[::1]/",
    "http://[fc00::1]/",
    "http://[fe80::1]/",
    "http://[2001:db8::1]/"
  ];

  for (const url of blockedUrls) {
    assert.throws(
      () => assertPublicHttpUrl(url),
      (error) => error?.status === 400 && error.message === "Refusing to fetch a private or loopback address.",
      url
    );
  }
});

test("assertPublicHttpUrl accepts a normal public hostname", () => {
  assert.equal(assertPublicHttpUrl(" HTTPS://Example.com/path "), "https://example.com/path");
});

test("check-links filters unsafe input and keeps public checks", async () => {
  const originalFetch = globalThis.fetch;
  const calls = [];
  globalThis.fetch = async (url, options = {}) => {
    calls.push({ url: String(url), options });
    return { status: 200 };
  };

  try {
    const response = await onCheckLinksPost({
      request: new Request("https://site.test/api/check-links", {
        method: "POST",
        headers: { Authorization: "Bearer secret", "Content-Type": "application/json" },
        body: JSON.stringify({ urls: ["http://127.0.0.1/", "https://example.com/"] })
      }),
      env: ADMIN_ENV
    });
    const body = await response.json();

    assert.equal(response.status, 200);
    assert.deepEqual(body.results, [{ url: "https://example.com/", status: 200, ok: true }]);
    assert.equal(calls.length, 1);
    assert.equal(calls[0].options.redirect, "manual");
  } finally {
    globalThis.fetch = originalFetch;
  }
});

test("check-links blocks a public redirect to loopback", async () => {
  const originalFetch = globalThis.fetch;
  const calls = [];
  globalThis.fetch = async (url) => {
    calls.push(String(url));
    return new Response("", {
      status: 302,
      headers: { location: "http://127.0.0.1/admin" }
    });
  };

  try {
    const response = await onCheckLinksPost({
      request: new Request("https://site.test/api/check-links", {
        method: "POST",
        headers: { Authorization: "Bearer secret", "Content-Type": "application/json" },
        body: JSON.stringify({ urls: ["https://example.com/start"] })
      }),
      env: ADMIN_ENV
    });
    const body = await response.json();

    assert.deepEqual(body.results, [
      { url: "https://example.com/start", status: 0, ok: false, reason: "blocked" }
    ]);
    assert.deepEqual(calls, ["https://example.com/start"]);
  } finally {
    globalThis.fetch = originalFetch;
  }
});

test("check-links blocks redirects beyond the three-hop limit", async () => {
  const originalFetch = globalThis.fetch;
  const calls = [];
  globalThis.fetch = async (url) => {
    calls.push(String(url));
    const next = new URL(url);
    next.pathname = "/hop-" + (calls.length + 1);
    return new Response("", { status: 302, headers: { location: next.href } });
  };

  try {
    const response = await onCheckLinksPost({
      request: new Request("https://site.test/api/check-links", {
        method: "POST",
        headers: { Authorization: "Bearer secret", "Content-Type": "application/json" },
        body: JSON.stringify({ urls: ["https://example.com/start"] })
      }),
      env: ADMIN_ENV
    });
    const body = await response.json();

    assert.deepEqual(body.results, [
      { url: "https://example.com/start", status: 0, ok: false, reason: "blocked" }
    ]);
    assert.equal(calls.length, 4);
  } finally {
    globalThis.fetch = originalFetch;
  }
});

test("OpenAI provider baseUrl blocks loopback, private, IPv6 literal, and cloud metadata SSRF targets", async () => {
  const blockedBaseUrls = [
    "http://127.0.0.1:8080/v1",
    "http://localhost:11434/v1",
    "http://169.254.169.254/latest/meta-data",
    "http://10.0.0.5/v1",
    "http://192.168.1.10/v1",
    "http://metadata.google.internal/computeMetadata/v1",
    "http://[::1]:8000/v1"
  ];

  for (const baseUrl of blockedBaseUrls) {
    assert.throws(
      () => resolveOpenAIConfig({ OPENAI_API_KEY: "secret" }, { baseUrl }),
      (error) => error?.status === 400 && /private or loopback/i.test(error.message),
      baseUrl
    );
  }

  let upstreamCalled = false;
  const originalFetch = globalThis.fetch;
  globalThis.fetch = async (url) => {
    const target = String(url);
    if (target === "https://example.com/") {
      return new Response("<title>Example</title>", {
        status: 200,
        headers: { "content-type": "text/html" }
      });
    }
    upstreamCalled = true;
    return Response.json({});
  };

  try {
    const response = await onAnalyzePost({
      request: new Request("https://site.test/api/analyze", {
        method: "POST",
        headers: { Authorization: "Bearer secret", "Content-Type": "application/json" },
        body: JSON.stringify({
          url: "https://example.com/",
          provider: { apiKey: "sk-test", baseUrl: "http://169.254.169.254/v1" }
        })
      }),
      env: ADMIN_ENV
    });
    assert.equal(response.status, 400);
    assert.equal(upstreamCalled, false);
  } finally {
    globalThis.fetch = originalFetch;
  }
});

test("check-links bounds concurrent subrequests to 5 and cancels GET fallback streams", async () => {
  const originalFetch = globalThis.fetch;
  let inFlight = 0;
  let maxInFlight = 0;
  let canceledBodies = 0;
  const urls = Array.from({ length: 12 }, (_, idx) => `https://example-${idx + 1}.com/`);

  globalThis.fetch = async (_url, options = {}) => {
    inFlight += 1;
    if (inFlight > maxInFlight) maxInFlight = inFlight;
    await new Promise((resolve) => setTimeout(resolve, 8));
    inFlight -= 1;
    if (options.method === "HEAD") {
      return { status: 405, body: { cancel: async () => {} } };
    }
    return {
      status: 200,
      body: {
        cancel: async () => {
          canceledBodies += 1;
        }
      }
    };
  };

  try {
    const response = await onCheckLinksPost({
      request: new Request("https://site.test/api/check-links", {
        method: "POST",
        headers: { Authorization: "Bearer secret", "Content-Type": "application/json" },
        body: JSON.stringify({ urls })
      }),
      env: ADMIN_ENV
    });
    const body = await response.json();
    assert.equal(response.status, 200);
    assert.equal(maxInFlight <= 5, true, `expected maxInFlight <= 5, got ${maxInFlight}`);
    assert.equal(canceledBodies, 12);
    assert.deepEqual(body.results.map((item) => item.url), urls);
  } finally {
    globalThis.fetch = originalFetch;
  }
});
