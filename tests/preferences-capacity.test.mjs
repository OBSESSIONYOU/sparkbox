import test from "node:test";
import assert from "node:assert/strict";
import { createPreferencesSync, mergePreferences, normalizePreferences } from "../src/core/preferences-sync.js";
import { onRequestGet, onRequestPatch } from "../functions/api/admin/preferences.js";
import { createSqliteD1 } from "./helpers/d1-sqlite.mjs";

const empty = () => ({ readingList: [], savedFilterViews: [] });
const urls = (count, prefix = "https://capacity.test/Read/") => Array.from({ length: count }, (_, index) => prefix + String(index).padStart(5, "0"));
const views = (count) => Array.from({ length: count }, (_, index) => ({ id: "view-" + index, name: "视图" + index, query: "" }));
const localAddition = "https://capacity.test/Local?Token=ABC";
const remoteAddition = "https://capacity.test/Remote?Token=XYZ";

function harness(t, request, cached = null) {
  let local = { readingList: ["https://visitor.test/Keep"], savedFilterViews: [] };
  let cache = cached;
  const errors = [], statuses = [];
  const sync = createPreferencesSync({
    request, isAdmin: () => true, readLocal: () => local,
    applyLocal: (value) => { local = structuredClone(value); },
    loadCache: () => cache, saveCache: (value) => { cache = structuredClone(value); },
    onError: (error) => errors.push(error), onStatus: (status) => statuses.push(status)
  });
  t.after(() => sync.stop());
  return { sync, errors, statuses, get local() { return local; }, set local(value) { local = value; }, get cache() { return cache; } };
}

function api(t) {
  const env = { ADMIN_TOKEN: "synthetic-capacity-token", DB: createSqliteD1(t) };
  const calls = [];
  const request = async (method, payload) => {
    calls.push({ method, payload: structuredClone(payload) });
    const request = new Request("https://capacity.test/api/admin/preferences", {
      method,
      headers: { Authorization: "Bearer synthetic-capacity-token", Origin: "https://capacity.test", "Content-Type": "application/json" },
      ...(payload === undefined ? {} : { body: JSON.stringify(payload) })
    });
    const response = await (method === "GET" ? onRequestGet : onRequestPatch)({ request, env });
    const body = await response.json();
    if (!response.ok) throw Object.assign(new Error(body.error), { status: response.status });
    return body;
  };
  return { env, calls, request };
}

test("normalization preserves over-capacity pending URLs and views instead of truncating them", () => {
  const pending = { readingList: urls(5001), savedFilterViews: views(21) };
  const normalized = normalizePreferences(pending);
  assert.equal(normalized.readingList.length, 5001);
  assert.equal(normalized.savedFilterViews.length, 21);
  assert.equal(normalized.readingList.at(-1), pending.readingList.at(-1));
  assert.equal(normalized.savedFilterViews[0].id, "view-0");
});

test("a full reading-list merge preserves independent local and remote additions", () => {
  const base = { readingList: urls(4999), savedFilterViews: [] };
  const merged = mergePreferences(base, { ...base, readingList: [...base.readingList, localAddition] }, { ...base, readingList: [...base.readingList, remoteAddition] });
  assert.equal(merged.readingList.length, 5001);
  assert.equal(merged.readingList.includes(localAddition), true);
  assert.equal(merged.readingList.includes(remoteAddition), true);
});

test("an overflowing initial merge stays pending with every URL cached and resumes after removal", async (t) => {
  const base = { readingList: urls(4999), savedFilterViews: [] };
  let server = { preferences: { ...base, readingList: [...base.readingList, remoteAddition] }, version: 2 };
  const calls = [];
  const h = harness(t, async (method, payload) => {
    calls.push(method);
    if (method === "PATCH") server = { preferences: payload.preferences, version: server.version + 1 };
    return structuredClone(server);
  }, { base, local: { ...base, readingList: [...base.readingList, localAddition] }, version: 1 });
  await h.sync.start();
  assert.equal(h.local.readingList.includes(localAddition), true, "the local addition must survive cloud loading");
  assert.equal(h.local.readingList.includes(remoteAddition), true);
  assert.equal(h.cache.local.readingList.length, 5001);
  assert.deepEqual(h.cache.base, normalizePreferences(server.preferences));
  assert.equal(h.cache.version, 2);
  assert.deepEqual(calls, ["GET"], "an invalid merged snapshot must never be submitted");
  assert.equal(h.statuses.at(-1), "pending");
  assert.equal(h.errors.at(-1)?.status, 400);
  assert.equal(h.errors.at(-1)?.capacity, true, "the UI must distinguish capacity failures from transient network errors");
  assert.match(h.errors.at(-1)?.message || "", /5000|5,000/);

  h.local = { ...h.local, readingList: h.local.readingList.filter((url) => url !== base.readingList[0]) };
  await h.sync.changed();
  assert.deepEqual(calls, ["GET", "PATCH"]);
  assert.equal(server.preferences.readingList.length, 5000);
  assert.equal(server.preferences.readingList.includes(localAddition), true);
  assert.equal(server.preferences.readingList.includes(remoteAddition), true);
  assert.equal(h.cache.version, 3);
  assert.equal(h.statuses.at(-1), "ready");
});

test("a CAS conflict that fills capacity retains both additions without a second invalid write", async (t) => {
  const base = { readingList: urls(4999), savedFilterViews: [] };
  let server = { preferences: base, version: 1 };
  const calls = [];
  const h = harness(t, async (method) => {
    calls.push(method);
    if (method === "GET") return structuredClone(server);
    server = { preferences: { ...base, readingList: [...base.readingList, remoteAddition] }, version: 2 };
    throw Object.assign(new Error("synthetic concurrent update"), { status: 409 });
  });
  await h.sync.start();
  h.local = { ...base, readingList: [...base.readingList, localAddition] };
  await h.sync.changed();
  assert.equal(h.local.readingList.includes(localAddition), true);
  assert.equal(h.local.readingList.includes(remoteAddition), true);
  assert.equal(h.cache.local.readingList.length, 5001);
  assert.equal(h.cache.base.readingList.length, 5000);
  assert.equal(h.cache.version, 2);
  assert.deepEqual(calls, ["GET", "PATCH", "GET"]);
  assert.equal(h.errors.at(-1)?.status, 400);
  assert.equal(h.statuses.at(-1), "pending");
});

test("concurrent saved-view additions remain intact above 20 and report a recoverable limit", async (t) => {
  const base = { readingList: [], savedFilterViews: views(19) };
  const localView = { id: "local-view", name: "本地新增", query: "type:note" };
  const remoteView = { id: "remote-view", name: "远端新增", query: "is:unread" };
  const server = { preferences: { ...base, savedFilterViews: [...base.savedFilterViews, remoteView] }, version: 2 };
  const calls = [];
  const h = harness(t, async (method) => { calls.push(method); return structuredClone(server); }, { base, local: { ...base, savedFilterViews: [...base.savedFilterViews, localView] }, version: 1 });
  await h.sync.start();
  assert.equal(h.cache.local.savedFilterViews.length, 21);
  assert.deepEqual(new Set(h.cache.local.savedFilterViews.map((view) => view.id)), new Set([...base.savedFilterViews, localView, remoteView].map((view) => view.id)));
  assert.deepEqual(calls, ["GET"]);
  assert.equal(h.errors.at(-1)?.status, 400);
  assert.match(h.errors.at(-1)?.message || "", /20/);
});

test("over-capacity views do not schedule retry writes and synchronize after deliberate removal", async (t) => {
  t.mock.timers.enable({ apis: ["setTimeout"] });
  let server = { preferences: empty(), version: 0 };
  const calls = [];
  const h = harness(t, async (method, payload) => {
    calls.push(method);
    if (method === "PATCH") server = { preferences: payload.preferences, version: server.version + 1 };
    return structuredClone(server);
  });
  await h.sync.start();
  h.local = { ...empty(), savedFilterViews: views(21) };
  await h.sync.changed();
  for (const delay of [1000, 3000, 10000, 60000]) {
    t.mock.timers.tick(delay);
    await new Promise(setImmediate);
  }
  assert.deepEqual(calls, ["GET"]);
  assert.equal(h.cache.local.savedFilterViews.length, 21);
  assert.equal(h.statuses.at(-1), "pending");
  h.local = { ...h.local, savedFilterViews: h.local.savedFilterViews.filter((entry) => entry.id !== "view-0") };
  await h.sync.changed();
  assert.deepEqual(calls, ["GET", "PATCH"]);
  assert.equal(server.preferences.savedFilterViews.length, 20);
  assert.equal(h.statuses.at(-1), "ready");
});

test("a count-valid 5000-URL payload over 240 KB remains local without attempting a doomed PATCH", async (t) => {
  const route = api(t);
  const h = harness(t, route.request);
  await h.sync.start();
  const pending = { readingList: urls(5000, "https://capacity.test/reading/an-ordinary-article?source=SparkBox&item="), savedFilterViews: [] };
  const bytes = new TextEncoder().encode(JSON.stringify({ version: 0, preferences: pending })).length;
  assert.ok(bytes > 240_000);
  t.diagnostic("synthetic 5000-URL JSON bytes: " + bytes);
  h.local = pending;
  await h.sync.changed();
  assert.deepEqual(h.local, pending);
  assert.deepEqual(h.cache.local, pending);
  assert.equal(route.calls.filter((call) => call.method === "PATCH").length, 0);
  assert.equal(h.cache.version, 0);
  assert.equal(h.errors.at(-1)?.status, 413);
  assert.equal(h.errors.at(-1)?.capacity, true);
  assert.match(h.errors.at(-1)?.message || "", /240.?000/);
  assert.equal(h.statuses.at(-1), "pending");

  h.local = { ...pending, readingList: pending.readingList.slice(0, 10) };
  await h.sync.changed();
  assert.equal(route.calls.filter((call) => call.method === "PATCH").length, 1);
  assert.equal(h.cache.version, 1);
  assert.deepEqual(h.cache.base, h.local);
  assert.equal(h.statuses.at(-1), "ready");
});

test("capacity preflight measures serialized UTF-8 bytes including saved-view text", async (t) => {
  const route = api(t);
  const h = harness(t, route.request);
  await h.sync.start();
  const pending = normalizePreferences({ readingList: urls(5000), savedFilterViews: views(20).map((view) => ({ ...view, query: "研".repeat(600) })) });
  while (JSON.stringify({ version: 0, preferences: pending }).length < 220_000) pending.readingList = pending.readingList.map((url) => url + "x");
  const body = JSON.stringify({ version: 0, preferences: pending });
  assert.ok(body.length < 240_000);
  assert.ok(new TextEncoder().encode(body).length > 240_000);
  h.local = pending;
  await h.sync.changed();
  assert.deepEqual(h.cache.local, pending);
  assert.equal(route.calls.filter((call) => call.method === "PATCH").length, 0);
  assert.equal(h.errors.at(-1)?.status, 413);
});

test("the API byte limit rejects oversized valid shapes without changing saved CAS state", async (t) => {
  const route = api(t);
  const initial = { readingList: [localAddition], savedFilterViews: [] };
  await route.request("PATCH", { version: 0, preferences: initial });
  const before = await route.request("GET");
  await assert.rejects(route.request("PATCH", { version: 1, preferences: { readingList: urls(5000, "https://capacity.test/reading/an-ordinary-article?source=SparkBox&item=") } }), (error) => error.status === 413);
  assert.deepEqual(await route.request("GET"), before);
});

test("5000 short URLs still synchronize through the existing API and increment CAS once", async (t) => {
  const route = api(t);
  const h = harness(t, route.request);
  await h.sync.start();
  const pending = { readingList: urls(5000), savedFilterViews: [] };
  assert.ok(new TextEncoder().encode(JSON.stringify({ version: 0, preferences: pending })).length < 240_000);
  h.local = pending;
  await h.sync.changed();
  assert.equal(route.calls.filter((call) => call.method === "PATCH").length, 1);
  assert.deepEqual(h.cache.local, pending);
  assert.deepEqual(h.cache.base, pending);
  assert.equal(h.cache.version, 1);
  assert.equal(h.statuses.at(-1), "ready");
  assert.deepEqual(h.errors, []);
});
