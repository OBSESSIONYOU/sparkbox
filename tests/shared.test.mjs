import test from "node:test";
import assert from "node:assert/strict";

import {
  json,
  normalizeUrl,
  readJson,
  rowToLink,
  rowToStandaloneNote,
  sanitizeLinkInput,
  sanitizeStandaloneNoteInput
} from "../functions/_lib/shared.mjs";

test("json responses include baseline security headers", async () => {
  const response = json({ ok: true });

  assert.equal(response.headers.get("Cache-Control"), "no-store");
  assert.equal(response.headers.get("X-Content-Type-Options"), "nosniff");
});

test("json merges object and Headers init headers without losing nosniff", () => {
  const customResponse = json(
    { ok: true },
    {
      headers: {
        "Cache-Control": "public, max-age=60",
        "X-Trace-Id": "object-header",
        "X-Content-Type-Options": "override-attempt"
      }
    }
  );
  const headersResponse = json(
    { ok: true },
    {
      headers: new Headers({
        "Cache-Control": "private, max-age=30",
        "X-Trace-Id": "headers-instance"
      })
    }
  );

  assert.equal(customResponse.headers.get("Cache-Control"), "public, max-age=60");
  assert.equal(customResponse.headers.get("X-Trace-Id"), "object-header");
  assert.equal(customResponse.headers.get("X-Content-Type-Options"), "nosniff");
  assert.equal(headersResponse.headers.get("Cache-Control"), "private, max-age=30");
  assert.equal(headersResponse.headers.get("X-Trace-Id"), "headers-instance");
  assert.equal(headersResponse.headers.get("X-Content-Type-Options"), "nosniff");
});
test("readJson rejects oversized JSON bodies before parsing", async () => {
  const request = new Request("https://site.test/api/links", {
    method: "POST",
    headers: {
      "Content-Type": "application/json",
      "Content-Length": String(260_000)
    },
    body: JSON.stringify({ title: "Too large" })
  });

  await assert.rejects(() => readJson(request), /too large/i);
});

test("readJson rejects bodies that exceed the runtime byte limit", async () => {
  const request = new Request("https://site.test/api/links", {
    method: "POST",
    headers: {
      "Content-Type": "application/json"
    },
    body: JSON.stringify({ note: "x".repeat(260_000) })
  });

  await assert.rejects(() => readJson(request), /too large/i);
});

test("normalizeUrl accepts only http and https URLs", () => {
  assert.equal(normalizeUrl(" HTTPS://Example.com/path#section "), "https://example.com/path#section");
  assert.equal(
    normalizeUrl("https://portal.azure.com/#view/Microsoft_Azure_Billing/SubscriptionsBlade"),
    "https://portal.azure.com/#view/Microsoft_Azure_Billing/SubscriptionsBlade"
  );
  assert.equal(normalizeUrl("http://example.com/?q=ai"), "http://example.com/?q=ai");
  assert.throws(() => normalizeUrl("javascript:alert(1)"), /http/);
  assert.throws(() => normalizeUrl("not a url"), /valid URL/);
});

test("sanitizeLinkInput trims fields and serializes tags", () => {
  const link = sanitizeLinkInput({
    title: "  Test Tool ",
    url: "https://example.com/",
    category: " 文档 ",
    tags: [" AI ", "API", "AI", ""],
    useCase: "  研究 ",
    description: " Useful docs ",
    note: "  line one\nline two  ",
    imageUrl: "https://example.com/card.png",
    faviconUrl: "https://example.com/favicon.ico",
    favorite: true,
    visibility: "private"
  });

  assert.equal(link.title, "Test Tool");
  assert.equal(link.host, "example.com");
  assert.equal(link.category, "文档");
  assert.deepEqual(link.tags, ["AI", "API"]);
  assert.equal(link.tagsJson, "[\"AI\",\"API\"]");
  assert.equal(link.useCase, "研究");
  assert.equal(link.note, "line one\nline two");
  assert.equal(link.favorite, 1);
  assert.equal(link.visibility, "private");
});

test("sanitizeLinkInput defaults missing or invalid visibility to private", () => {
  const link = sanitizeLinkInput({
    title: "Tool",
    url: "https://example.com/",
    visibility: "team-only"
  });

  assert.equal(link.visibility, "private");
});

test("rowToLink returns public camelCase fields", () => {
  const link = rowToLink({
    id: "abc",
    title: "Tool",
    url: "https://example.com/",
    host: "example.com",
    category: "AI 工具",
    tags_json: "[\"搜索\",\"资料\"]",
    use_case: "写作",
    description: "desc",
    note: "markdown note",
    image_url: "https://example.com/image.png",
    favicon_url: "https://example.com/icon.png",
    added_at: "2026-07-03T00:00:00.000Z",
    favorite: 1,
    visibility: "private"
  });

  assert.deepEqual(link, {
    id: "abc",
    title: "Tool",
    url: "https://example.com/",
    host: "example.com",
    category: "AI 工具",
    tags: ["搜索", "资料"],
    useCase: "写作",
    description: "desc",
    note: "markdown note",
    imageUrl: "https://example.com/image.png",
    faviconUrl: "https://example.com/icon.png",
    addedAt: "2026-07-03T00:00:00.000Z",
    favorite: true,
    visibility: "private",
    source: "remote"
  });
});

test("sanitizeStandaloneNoteInput trims fields and serializes tags", () => {
  const note = sanitizeStandaloneNoteInput({
    title: "  Research note ",
    content: "  line one\nline two  ",
    category: " 资料 ",
    useCase: "  灵感 ",
    tags: [" AI ", "API", "AI", ""],
    favorite: true,
    visibility: "public"
  });

  assert.equal(note.title, "Research note");
  assert.equal(note.content, "line one\nline two");
  assert.equal(note.category, "资料");
  assert.equal(note.useCase, "灵感");
  assert.deepEqual(note.tags, ["AI", "API"]);
  assert.equal(note.tagsJson, "[\"AI\",\"API\"]");
  assert.equal(note.favorite, 1);
  assert.equal(note.visibility, "public");
});

test("rowToStandaloneNote returns public note fields", () => {
  const note = rowToStandaloneNote({
    id: "note-1",
    title: "Prompt note",
    content: "markdown body",
    category: "提示词",
    use_case: "开发",
    tags_json: "[\"写作\"]",
    favorite: 1,
    visibility: "private",
    added_at: "2026-07-04T00:00:00.000Z",
    updated_at: "2026-07-04T00:01:00.000Z"
  });

  assert.deepEqual(note, {
    id: "note-1",
    type: "note",
    title: "Prompt note",
    content: "markdown body",
    category: "提示词",
    useCase: "开发",
    tags: ["写作"],
    favorite: true,
    visibility: "private",
    addedAt: "2026-07-04T00:00:00.000Z",
    updatedAt: "2026-07-04T00:01:00.000Z",
    source: "remote"
  });
});
