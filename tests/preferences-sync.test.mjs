import test from "node:test";
import assert from "node:assert/strict";

const preferences = await import("../src/core/preferences-sync.js").catch(() => null);
const empty = () => ({ readingList: [], savedFilterViews: [] });
const view = (id, name = id) => ({ id, name, query: "Azure", savedAt: "2026-10-17T00:00:00.000Z" });
function harness(request, cached = null) {
  let local = { readingList: ["https://visitor.test/"], savedFilterViews: [view("visitor")] };
  let cache = cached;
  let admin = true;
  const errors = [];
  const sync = preferences.createPreferencesSync({ request, isAdmin: () => admin, readLocal: () => local, applyLocal: (value) => { local = value; }, loadCache: () => cache, saveCache: (value) => { cache = value; }, onError: (error) => errors.push(error) });
  return { sync, errors, get local() { return local; }, set local(value) { local = value; }, get cache() { return cache; }, logout() { admin = false; sync.stop(); } };
}

test("first administrator load reads cloud before writing and never uploads visitor preferences", async () => {
  assert.ok(preferences, "the preferences sync module should be available");
  const calls = [];
  const cloud = { readingList: ["https://cloud.test/"], savedFilterViews: [view("cloud")] };
  const h = harness(async (method) => { calls.push(method); return { preferences: cloud, version: 2 }; });
  await h.sync.start();
  assert.deepEqual(calls, ["GET"]);
  assert.deepEqual(h.local, preferences.normalizePreferences(cloud));
});

test("offline changes survive a failed initial read and merge with cloud on retry", async () => {
  assert.ok(preferences);
  let offline = true;
  let server = { preferences: { readingList: ["https://remote.test/"], savedFilterViews: [] }, version: 1 };
  const calls = [];
  const h = harness(async (method, payload) => {
    calls.push(method);
    if (offline) throw new Error("offline");
    if (method === "PATCH") server = { preferences: payload.preferences, version: server.version + 1 };
    return server;
  });
  await h.sync.start();
  h.local = { readingList: ["https://local.test/"], savedFilterViews: [] };
  await h.sync.changed();
  assert.equal(calls.includes("PATCH"), false);
  assert.deepEqual(h.cache.local.readingList, ["https://local.test/"]);
  offline = false;
  await h.sync.start();
  assert.deepEqual(new Set(server.preferences.readingList), new Set(["https://remote.test/", "https://local.test/"]));
});

test("version conflicts preserve independent additions and local removals", async () => {
  assert.ok(preferences);
  const base = { readingList: ["https://remove.test/"], savedFilterViews: [view("old")] };
  let server = { preferences: base, version: 1 };
  let conflict = true;
  const h = harness(async (method, payload) => {
    if (method === "GET") return structuredClone(server);
    if (conflict) { conflict = false; server = { preferences: { readingList: [...base.readingList, "https://other-device.test/"], savedFilterViews: [...base.savedFilterViews, view("remote")] }, version: 2 }; throw Object.assign(new Error("conflict"), { status: 409 }); }
    assert.equal(payload.version, 2);
    server = { preferences: payload.preferences, version: 3 };
    return structuredClone(server);
  });
  await h.sync.start();
  h.local = { readingList: ["https://new.test/"], savedFilterViews: [view("new")] };
  await h.sync.changed();
  assert.deepEqual(new Set(server.preferences.readingList), new Set(["https://other-device.test/", "https://new.test/"]));
  assert.deepEqual(new Set(server.preferences.savedFilterViews.map((v) => v.id)), new Set(["remote", "new"]));
});

test("logout ignores in-flight cloud responses and prevents subsequent writes", async () => {
  assert.ok(preferences);
  let resolve;
  const calls = [];
  const h = harness((method) => { calls.push(method); return new Promise((done) => { resolve = done; }); });
  const pending = h.sync.start();
  h.logout();
  h.local = empty();
  resolve({ preferences: { readingList: ["https://private.test/"], savedFilterViews: [] }, version: 1 });
  await pending;
  await h.sync.changed();
  assert.deepEqual(h.local, empty());
  assert.deepEqual(calls, ["GET"]);
});

test("preferences use the API canonical URL and complete view shape", () => {
  assert.ok(preferences);
  assert.deepEqual(preferences.normalizePreferences({ readingList: ["HTTPS://EXAMPLE.COM", "javascript:alert(1)"], savedFilterViews: [{ id: " view-1 ", name: " 云服务 ", query: " Azure " }] }), {
    readingList: ["https://example.com/"],
    savedFilterViews: [{ id: "view-1", name: "云服务", query: "Azure", category: "", tag: "", sort: "favorite", useCase: "", visibilityFilter: "all", savedAt: "" }]
  });
});

test("changes made during a pending write are sent after the first write completes", async () => {
  assert.ok(preferences);
  let server = { preferences: empty(), version: 0 };
  let resolveFirst;
  let writes = 0;
  const h = harness(async (method, payload) => {
    if (method === "GET") return structuredClone(server);
    writes += 1;
    if (writes === 1) await new Promise((resolve) => { resolveFirst = resolve; });
    server = { preferences: payload.preferences, version: server.version + 1 };
    return structuredClone(server);
  });
  await h.sync.start();
  h.local = { readingList: ["https://first.test/"], savedFilterViews: [] };
  const firstWrite = h.sync.changed();
  h.local = { readingList: ["https://first.test/", "https://second.test/"], savedFilterViews: [view("during-write")] };
  const secondWrite = h.sync.changed();
  resolveFirst();
  await Promise.all([firstWrite, secondWrite]);
  assert.equal(writes, 2);
  assert.deepEqual(server.preferences, preferences.normalizePreferences(h.local));
});

test("an invalid cloud response never enables writes or replaces pending cache", async () => {
  assert.ok(preferences);
  const calls = [];
  const cached = { base: empty(), local: { readingList: ["https://pending.test/"], savedFilterViews: [] }, version: 0 };
  const h = harness(async (method) => { calls.push(method); return {}; }, cached);
  await h.sync.start();
  await h.sync.changed();
  assert.deepEqual(calls, ["GET"]);
  assert.deepEqual(h.local.readingList, ["https://pending.test/"]);
  assert.equal(h.errors.length, 1);
});

test("a refresh that arrives after a newer write cannot roll that write back", async () => {
  assert.ok(preferences);
  let reads = 0;
  let resolveWrite;
  let resolveRefresh;
  const h = harness(async (method, payload) => {
    if (method === "GET") {
      reads += 1;
      if (reads === 1) return { preferences: empty(), version: 0 };
      return new Promise((resolve) => { resolveRefresh = resolve; });
    }
    await new Promise((resolve) => { resolveWrite = resolve; });
    return { preferences: payload.preferences, version: 1 };
  });
  await h.sync.start();
  h.local = { readingList: ["https://new.test/"], savedFilterViews: [] };
  const write = h.sync.changed();
  const refresh = h.sync.start();
  resolveWrite();
  await write;
  resolveRefresh({ preferences: empty(), version: 0 });
  await refresh;
  assert.deepEqual(h.local.readingList, ["https://new.test/"]);
  assert.deepEqual(h.cache.base.readingList, ["https://new.test/"]);
  assert.equal(h.cache.version, 1);
});

test("a failed initial cloud read retries automatically and uploads edits made while waiting", async (t) => {
  t.mock.timers.enable({ apis: ["setTimeout"] });
  let attempts = 0;
  let server = { preferences: { readingList: ["https://remote.test/Read"], savedFilterViews: [] }, version: 2 };
  const calls = [];
  const h = harness(async (method, payload) => {
    calls.push(method);
    if (method === "GET" && ++attempts === 1) throw Object.assign(new Error("unavailable"), { status: 503 });
    if (method === "PATCH") server = { preferences: payload.preferences, version: 3 };
    return structuredClone(server);
  });
  t.after(() => h.sync.stop());
  await h.sync.start();
  h.local = { readingList: ["https://local.test/Read?Token=ABC"], savedFilterViews: [] };
  await h.sync.changed();
  assert.deepEqual(calls, ["GET"]);
  t.mock.timers.tick(1000);
  await new Promise(setImmediate);
  assert.deepEqual(calls, ["GET", "GET", "PATCH"]);
  assert.deepEqual(new Set(server.preferences.readingList), new Set(["https://remote.test/Read", "https://local.test/Read?Token=ABC"]));
});

test("automatic preference retries stop after bounded backoff and explicit retry starts a new attempt", async (t) => {
  t.mock.timers.enable({ apis: ["setTimeout"] });
  let calls = 0;
  let unavailable = true;
  const h = harness(async () => {
    calls += 1;
    if (unavailable) throw Object.assign(new Error("unavailable"), { status: 503 });
    return { preferences: empty(), version: 0 };
  });
  t.after(() => h.sync.stop());
  await h.sync.start();
  for (const delay of [1000, 3000, 10000, 60000]) {
    t.mock.timers.tick(delay);
    await new Promise(setImmediate);
  }
  assert.equal(calls, 4);
  unavailable = false;
  await h.sync.retry();
  assert.equal(calls, 5);
  assert.equal(h.errors.length, 4);
});

test("failed writes use the same bounded retry and stop cancels scheduled work", async (t) => {
  t.mock.timers.enable({ apis: ["setTimeout"] });
  let writes = 0;
  const h = harness(async (method, payload) => {
    if (method === "GET") return { preferences: empty(), version: 0 };
    writes += 1;
    if (writes === 1) throw Object.assign(new Error("unavailable"), { status: 503 });
    return { preferences: payload.preferences, version: 1 };
  });
  await h.sync.start();
  h.local = { readingList: ["https://pending.test/"], savedFilterViews: [] };
  await h.sync.changed();
  t.mock.timers.tick(1000);
  await new Promise(setImmediate);
  assert.equal(writes, 2);
  h.sync.stop();

  let reads = 0;
  const stopped = harness(async () => { reads += 1; throw new Error("offline"); });
  await stopped.sync.start();
  stopped.sync.stop();
  t.mock.timers.tick(60000);
  await new Promise(setImmediate);
  assert.equal(reads, 1);
});

test("preference URL keys preserve path and query case and migrate only unique legacy aliases", async () => {
  const keys = await import("../src/core/url-key.js").catch(() => null);
  assert.ok(keys, "the canonical URL key module should be available");
  assert.equal(keys.canonicalUrlKey(" HTTPS://EXAMPLE.COM:443/Read?Token=ABC#Top "), "https://example.com/Read?Token=ABC#Top");
  assert.equal(keys.canonicalUrlKey("javascript:alert(1)"), "");
  const upper = "https://example.com/Read?Token=ABC";
  const lower = "https://example.com/read?token=abc";
  assert.deepEqual(preferences.normalizePreferences({ readingList: [upper, lower] }).readingList, [upper, lower]);
  assert.deepEqual(keys.migrateReadingList([lower], [{ url: upper }]), [upper]);
  assert.deepEqual(keys.migrateReadingList([lower], [{ url: upper }, { url: lower }]), [lower]);
  assert.deepEqual(keys.migrateReadingList([upper], [{ url: upper }, { url: lower }]), [upper]);
  assert.deepEqual(keys.migrateReadingList([lower], [{ url: upper }, { url: "https://example.com/READ?TOKEN=ABC" }]), [lower]);
});

test("a failed refresh during a successful write does not disable subsequent synchronization", async (t) => {
  t.mock.timers.enable({ apis: ["setTimeout"] });
  let reads = 0;
  let writes = 0;
  let releaseWrite;
  const h = harness(async (method, payload) => {
    if (method === "GET") {
      if (++reads === 1) return { preferences: empty(), version: 0 };
      throw Object.assign(new Error("unavailable"), { status: 503 });
    }
    if (++writes === 1) await new Promise((resolve) => { releaseWrite = resolve; });
    return { preferences: payload.preferences, version: writes };
  });
  t.after(() => h.sync.stop());
  await h.sync.start();
  h.local = { readingList: ["https://first.test/"], savedFilterViews: [] };
  const write = h.sync.changed();
  await h.sync.start();
  releaseWrite();
  await write;
  h.local = { readingList: ["https://first.test/", "https://second.test/"], savedFilterViews: [] };
  await h.sync.changed();
  assert.equal(writes, 2);
  assert.deepEqual(h.cache.base.readingList, h.local.readingList);
});

test("stop and restart discard a previous session's pending initial read", async () => {
  let releaseOld;
  let reads = 0;
  const h = harness(async () => {
    if (++reads === 1) return new Promise((resolve) => { releaseOld = resolve; });
    return { preferences: { readingList: ["https://current.test/Read"], savedFilterViews: [] }, version: 2 };
  });
  const old = h.sync.start();
  h.sync.stop();
  await h.sync.start();
  releaseOld({ preferences: { readingList: ["https://old.test/private"], savedFilterViews: [] }, version: 9 });
  await old;
  assert.deepEqual(h.local.readingList, ["https://current.test/Read"]);
  assert.equal(h.cache.version, 2);
  h.sync.stop();
});

test("failed later refreshes retry the cloud read even when no local edits are pending", async (t) => {
  t.mock.timers.enable({ apis: ["setTimeout"] });
  let reads = 0;
  const h = harness(async (method) => {
    assert.equal(method, "GET");
    reads += 1;
    if (reads === 2) throw Object.assign(new Error("unavailable"), { status: 503 });
    return { preferences: reads === 1 ? empty() : { readingList: ["https://new-remote.test/Read"], savedFilterViews: [] }, version: reads === 1 ? 0 : 1 };
  });
  t.after(() => h.sync.stop());
  await h.sync.start();
  await h.sync.start();
  t.mock.timers.tick(1000);
  await new Promise(setImmediate);
  assert.equal(reads, 3);
  assert.deepEqual(h.local.readingList, ["https://new-remote.test/Read"]);
});

test("concurrent view renames merge by stable ID and preserve independently edited filters", () => {
  const original = view("stable", "云服务");
  const base = { ...empty(), savedFilterViews: [original] };
  const local = { ...empty(), savedFilterViews: [{ ...original, name: "我的云服务" }] };
  const remote = { ...empty(), savedFilterViews: [{ ...original, query: "Azure is:unread" }] };
  const merged = preferences.mergePreferences(base, local, remote);
  assert.equal(merged.savedFilterViews.length, 1);
  assert.equal(merged.savedFilterViews[0].id, "stable");
  assert.equal(merged.savedFilterViews[0].name, "我的云服务");
  assert.equal(merged.savedFilterViews[0].query, "Azure is:unread");
});

test("deleting a view on either device wins over a concurrent rename", () => {
  const original = view("stable", "原名称");
  const base = { ...empty(), savedFilterViews: [original] };
  const renamed = { ...empty(), savedFilterViews: [{ ...original, name: "新名称" }] };
  assert.deepEqual(preferences.mergePreferences(base, empty(), renamed), empty());
  assert.deepEqual(preferences.mergePreferences(base, renamed, empty()), empty());
});

test("independent views with the same name keep both IDs and conditions after synchronization", () => {
  const local = { ...empty(), savedFilterViews: [{ ...view("local", "待看"), query: "Azure" }] };
  const remote = { ...empty(), savedFilterViews: [{ ...view("remote", "待看"), query: "Linux" }] };
  const merged = preferences.mergePreferences(empty(), local, remote);
  assert.deepEqual(new Map(merged.savedFilterViews.map((entry) => [entry.id, entry.query])), new Map([["local", "Azure"], ["remote", "Linux"]]));
  assert.equal(preferences.normalizePreferences(merged).savedFilterViews.length, 2);
});

test("a view rename merges a concurrent filter update after a CAS conflict without duplicate IDs", async () => {
  const original = view("stable", "云服务");
  let server = { preferences: { ...empty(), savedFilterViews: [original] }, version: 1 };
  let writes = 0;
  const h = harness(async (method, payload) => {
    if (method === "GET") return structuredClone(server);
    if (++writes === 1) {
      server = { preferences: { ...empty(), savedFilterViews: [{ ...original, query: "Azure is:unread" }] }, version: 2 };
      throw Object.assign(new Error("conflict"), { status: 409 });
    }
    assert.equal(payload.version, 2);
    server = { preferences: payload.preferences, version: 3 };
    return structuredClone(server);
  });
  await h.sync.start();
  h.local = { ...empty(), savedFilterViews: [{ ...original, name: "我的云服务" }] };
  await h.sync.changed();
  assert.equal(writes, 2);
  assert.equal(server.preferences.savedFilterViews.length, 1);
  assert.equal(server.preferences.savedFilterViews[0].id, "stable");
  assert.equal(server.preferences.savedFilterViews[0].name, "我的云服务");
  assert.equal(server.preferences.savedFilterViews[0].query, "Azure is:unread");
  h.sync.stop();
});

test("a previous session's in-flight write cannot replace the new session's local preferences", async () => {
  let releaseOld;
  let reads = 0;
  let writes = 0;
  const h = harness(async (method, payload) => {
    if (method === "GET") return { preferences: reads++ ? { ...empty(), savedFilterViews: [view("current")] } : empty(), version: reads };
    if (++writes > 1) return { preferences: payload.preferences, version: 3 };
    return new Promise((resolve) => { releaseOld = () => resolve({ preferences: payload.preferences, version: 9 }); });
  });
  await h.sync.start();
  h.local = { ...empty(), savedFilterViews: [view("old-private")] };
  const oldWrite = h.sync.changed();
  h.sync.stop();
  await h.sync.start();
  releaseOld();
  await oldWrite;
  assert.deepEqual(new Set(h.local.savedFilterViews.map((entry) => entry.id)), new Set(["current", "old-private"]));
  assert.equal(h.cache.version, 3);
  h.sync.stop();
});
