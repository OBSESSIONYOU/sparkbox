import test from "node:test";
import assert from "node:assert/strict";
import { createSqliteD1 } from "./helpers/d1-sqlite.mjs";
import { createAdminSession } from "../functions/_lib/admin-session.mjs";

const EMPTY = { readingList: [], savedFilterViews: [] };
const view = { id: "view-1", name: "AI", query: "agent", category: "全部", tag: "ai", sort: "favorite", useCase: "学习", visibilityFilter: "all", savedAt: "2026-10-17T00:00:00.000Z" };
function request(method = "GET", input, headers = {}) {
  return new Request("https://site.test/api/admin/preferences", {
    method, headers: { Authorization: "Bearer test-token", Origin: "https://site.test", "Content-Type": "application/json", ...headers },
    ...(input === undefined ? {} : { body: JSON.stringify(input) })
  });
}

test("preferences start empty and require authentication with no-store responses", async (t) => {
  const route = await import("../functions/api/admin/preferences.js");
  const env = { ADMIN_TOKEN: "test-token", DB: createSqliteD1(t) };
  const denied = await route.onRequestGet({ request: request("GET", undefined, { Authorization: "" }), env });
  assert.equal(denied.status, 401);
  const response = await route.onRequestGet({ request: request(), env });
  assert.equal(response.headers.get("Cache-Control"), "no-store");
  assert.deepEqual(await response.json(), { preferences: EMPTY, version: 0, updatedAt: null });
});

test("preference patches preserve omitted fields and normalize existing frontend shapes", async (t) => {
  const route = await import("../functions/api/admin/preferences.js");
  const env = { ADMIN_TOKEN: "test-token", DB: createSqliteD1(t) };
  const first = await route.onRequestPatch({ request: request("PATCH", { version: 0, preferences: { readingList: [" HTTPS://Example.COM/read ", "https://example.com/read"], savedFilterViews: [view] } }), env });
  assert.equal(first.status, 200);
  const initial = await first.json();
  assert.equal(initial.version, 1);
  assert.deepEqual(initial.preferences, { readingList: ["https://example.com/read"], savedFilterViews: [view] });
  const second = await route.onRequestPatch({ request: request("PATCH", { version: 1, preferences: { readingList: [] } }), env });
  assert.equal(second.status, 200);
  const current = await second.json();
  assert.equal(current.version, 2);
  assert.deepEqual(current.preferences, { readingList: [], savedFilterViews: [view] });
});

test("stale and concurrent preference writes cannot replace unseen server state", async (t) => {
  const route = await import("../functions/api/admin/preferences.js");
  const env = { ADMIN_TOKEN: "test-token", DB: createSqliteD1(t) };
  const write = (readingList) => route.onRequestPatch({ request: request("PATCH", { version: 0, preferences: { readingList } }), env });
  const responses = await Promise.all([write(["https://first.example/"]), write(["https://second.example/"])]);
  assert.deepEqual(responses.map((response) => response.status).sort(), [200, 409]);
  const current = await (await route.onRequestGet({ request: request(), env })).json();
  const conflict = await responses.find((response) => response.status === 409).json();
  assert.equal(current.version, 1);
  assert.equal(conflict.version, 1);
  assert.deepEqual(conflict.preferences, current.preferences);
});

test("preference writes reject invalid versions, unknown fields, oversized and invalid values", async (t) => {
  const route = await import("../functions/api/admin/preferences.js");
  const env = { ADMIN_TOKEN: "test-token", DB: createSqliteD1(t) };
  const invalid = [
    { preferences: { readingList: [] } },
    { version: -1, preferences: { readingList: [] } },
    { version: 0, preferences: {} },
    { version: 0, preferences: { unknown: [] } },
    { version: 0, preferences: { readingList: ["javascript:alert(1)"] } },
    { version: 0, preferences: { savedFilterViews: Array(21).fill(view) } },
    { version: 0, preferences: { savedFilterViews: [{ ...view, name: "" }] } }
  ];
  for (const input of invalid) {
    assert.equal((await route.onRequestPatch({ request: request("PATCH", input), env })).status, 400);
  }
});

test("preference writes protect Cookie sessions from cross-origin requests", async (t) => {
  const route = await import("../functions/api/admin/preferences.js");
  const env = { ADMIN_TOKEN: "test-token", DB: createSqliteD1(t) };
  const session = await createAdminSession(env.ADMIN_TOKEN, env);
  const response = await route.onRequestPatch({ request: request("PATCH", { version: 0, preferences: { readingList: [] } }, { Authorization: "", Cookie: "sparkbox_admin.v1=" + session.value, Origin: "https://evil.test" }), env });
  assert.equal(response.status, 403);
});

test("reading preferences preserve case-sensitive URL paths and query tokens", async (t) => {
  const route = await import("../functions/api/admin/preferences.js");
  const env = { ADMIN_TOKEN: "test-token", DB: createSqliteD1(t) };
  const response = await route.onRequestPatch({ request: request("PATCH", { version: 0, preferences: { readingList: ["HTTPS://EXAMPLE.COM:443/Read?Token=ABC", "https://example.com/read?token=abc", "https://example.com/Read?Token=ABC"] } }), env });
  assert.equal(response.status, 200);
  assert.deepEqual((await response.json()).preferences.readingList, ["https://example.com/Read?Token=ABC", "https://example.com/read?token=abc"]);
  assert.deepEqual((await (await route.onRequestGet({ request: request(), env })).json()).preferences.readingList, ["https://example.com/Read?Token=ABC", "https://example.com/read?token=abc"]);
});
