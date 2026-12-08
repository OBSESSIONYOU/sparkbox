import test from "node:test";
import assert from "node:assert/strict";
import * as db from "../functions/_lib/db.mjs";
import { updateOrganizationBatch as organize } from "../functions/_lib/db.mjs";
import { onRequestPost as createLink } from "../functions/api/links.js";
import { onRequestPatch as organizeRoute } from "../functions/api/organize.js";
import { createAdminSession } from "../functions/_lib/admin-session.mjs";
import { createSqliteD1 } from "./helpers/d1-sqlite.mjs";

function adminRequest(path, body, headers = {}, method = "PATCH") {
  return new Request("https://site.test" + path, {
    method,
    headers: { "Content-Type": "application/json", Authorization: "Bearer test-token", ...headers },
    body: JSON.stringify(body)
  });
}

async function seedMixed(env) {
  await db.saveLink(env, {
    id: "link", title: "Original tool", url: "https://example.com/", category: "Tools",
    tags: ["keep", "remove"], note: "My original research", description: "Original description",
    useCase: "Writing", favorite: true, visibility: "private", addedAt: "2025-01-01T00:00:00Z",
    imageUrl: "https://example.com/image.png", faviconUrl: "https://example.com/favicon.ico"
  });
  await db.saveNote(env, {
    id: "note", title: "Original note", content: "Do not overwrite", category: "Notes",
    tags: ["remove", "other"], favorite: true, visibility: "private", useCase: "Research",
    addedAt: "2025-02-01T00:00:00Z", updatedAt: "2025-02-02T00:00:00Z"
  });
}

function snapshot(env, table, id) {
  return { ...env.DB.sqlite.prepare(`SELECT * FROM ${table} WHERE id = ?`).get(id) };
}

test("adding the same normalized URL rejects the create and preserves every saved field", async (t) => {
  const env = { DB: createSqliteD1(t) };
  await seedMixed(env);
  const original = snapshot(env, "links", "link");
  await assert.rejects(
    () => db.saveLink(env, { id: "replacement", url: "https://EXAMPLE.com", title: "New AI title", visibility: "public" }),
    (error) => error.status === 409 && error.existingId === "link"
  );
  assert.deepEqual(snapshot(env, "links", "link"), original);
  assert.equal(env.DB.sqlite.prepare("SELECT COUNT(*) AS count FROM links").get().count, 1);
});

test("POST /api/links reports the existing ID when create conflicts", async (t) => {
  const env = { ADMIN_TOKEN: "test-token", DB: createSqliteD1(t) };
  await seedMixed(env);
  const response = await createLink({
    env, request: adminRequest("/api/links", { url: "https://example.com/" }, {}, "POST")
  });
  assert.equal(response.status, 409);
  const body = await response.json();
  assert.equal(body.existingId, "link");
  assert.match(body.error, /already saved/i);
});

test("racing creates of the same URL save exactly one record", async (t) => {
  const env = { DB: createSqliteD1(t) };
  const results = await Promise.allSettled([
    db.saveLink(env, { id: "first", url: "https://race.example.com/", note: "First note" }),
    db.saveLink(env, { id: "second", url: "https://race.example.com/", note: "Second note" })
  ]);
  assert.equal(results.filter((result) => result.status === "fulfilled").length, 1);
  const rejected = results.find((result) => result.status === "rejected");
  assert.equal(rejected.reason.status, 409);
  assert.equal(rejected.reason.existingId, "first");
  assert.equal(env.DB.sqlite.prepare("SELECT COUNT(*) AS count FROM links").get().count, 1);
  assert.equal((await db.getLink(env, "first")).note, "First note");
});

test("creating a different URL with a saved ID also preserves the original", async (t) => {
  const env = { DB: createSqliteD1(t) };
  await seedMixed(env);
  const original = snapshot(env, "links", "link");
  await assert.rejects(() => db.saveLink(env, { id: "link", url: "https://different.example.com/" }), (error) => error.status === 409);
  assert.deepEqual(snapshot(env, "links", "link"), original);
});

test("explicit link editing remains supported after conflict-safe creation", async (t) => {
  const env = { DB: createSqliteD1(t) };
  await seedMixed(env);
  const edited = await db.updateLink(env, "link", {
    url: "https://example.com/", title: "Edited", tags: ["new"], note: "Edited note", visibility: "public"
  });
  assert.equal(edited.title, "Edited");
  assert.equal(edited.note, "Edited note");
  assert.deepEqual(edited.tags, ["new"]);
  assert.equal(edited.visibility, "public");
  assert.equal(edited.addedAt, "2025-01-01T00:00:00Z");
});

test("one organization request changes mixed categories and tags while preserving unrelated fields", async (t) => {
  const env = { DB: createSqliteD1(t) };
  await seedMixed(env);
  const originalLink = snapshot(env, "links", "link");
  const originalNote = snapshot(env, "notes", "note");
  const result = await organize(env, {
    items: [{ type: "link", id: "link" }, { type: "note", id: "note" }, { type: "link", id: "missing" }],
    category: "  New   category ", addTags: ["added", " keep "], removeTags: ["remove"]
  });
  assert.deepEqual(result, { requested: 3, updated: 2, category: "New category", addTags: ["added", "keep"], removeTags: ["remove"] });
  assert.deepEqual(snapshot(env, "links", "link"), { ...originalLink, category: "New category", tags_json: '["keep","added"]' });
  const updatedNote = snapshot(env, "notes", "note");
  assert.notEqual(updatedNote.updated_at, originalNote.updated_at);
  assert.deepEqual(updatedNote, { ...originalNote, category: "New category", tags_json: '["other","added","keep"]', updated_at: updatedNote.updated_at });
});

test("tag-only organization retains categories and treats SQL-looking names as data", async (t) => {
  const env = { DB: createSqliteD1(t) };
  await seedMixed(env);
  const tag = "'); DROP TABLE notes; --";
  await organize(env, { items: [{ type: "link", id: "link" }], addTags: [tag] });
  const link = await db.getLink(env, "link");
  assert.equal(link.category, "Tools");
  assert.deepEqual(link.tags, ["keep", "remove", tag]);
  assert.equal(env.DB.sqlite.prepare("SELECT COUNT(*) AS count FROM notes").get().count, 1);
});

test("category-only organization leaves stored tags intact", async (t) => {
  const env = { DB: createSqliteD1(t) };
  await seedMixed(env);
  const before = snapshot(env, "links", "link");
  await organize(env, { items: [{ type: "link", id: "link" }], category: "Moved" });
  assert.deepEqual(snapshot(env, "links", "link"), { ...before, category: "Moved" });
});

test("tag organization rejects overflow without dropping tags and adds after removal", async (t) => {
  const env = { DB: createSqliteD1(t) };
  const tags = Array.from({ length: 8 }, (_, index) => "tag" + index);
  await db.saveLink(env, { id: "full", url: "https://full.example.com/", tags });
  const items = [{ type: "link", id: "full" }];
  await assert.rejects(() => organize(env, { items, addTags: ["extra"] }), (error) => error.status === 400 && /8 tags/i.test(error.message));
  assert.deepEqual((await db.getLink(env, "full")).tags, tags);
  await organize(env, { items, removeTags: ["tag3"], addTags: ["extra"] });
  assert.deepEqual((await db.getLink(env, "full")).tags, [...tags.filter((tag) => tag !== "tag3"), "extra"]);
});

test("a full note tag list cancels every mixed organization update", async (t) => {
  const env = { DB: createSqliteD1(t) };
  await seedMixed(env);
  env.DB.sqlite.prepare("UPDATE notes SET tags_json = ? WHERE id = 'note'").run(JSON.stringify(Array.from({ length: 8 }, (_, index) => "tag" + index)));
  const originalLink = snapshot(env, "links", "link");
  const originalNote = snapshot(env, "notes", "note");
  await assert.rejects(() => organize(env, {
    items: [{ type: "link", id: "link" }, { type: "note", id: "note" }], category: "Moved", addTags: ["new"]
  }), (error) => error.status === 400 && /8 tags/i.test(error.message));
  assert.deepEqual(snapshot(env, "links", "link"), originalLink);
  assert.deepEqual(snapshot(env, "notes", "note"), originalNote);
});

test("organization rolls back earlier link changes if a later note update fails", async (t) => {
  const env = { DB: createSqliteD1(t) };
  await seedMixed(env);
  const originalLink = snapshot(env, "links", "link");
  const originalNote = snapshot(env, "notes", "note");
  env.DB.sqlite.exec("CREATE TRIGGER reject_organization BEFORE UPDATE ON notes BEGIN SELECT RAISE(ABORT, 'injected organization failure'); END");
  await assert.rejects(() => organize(env, {
    items: [{ type: "link", id: "link" }, { type: "note", id: "note" }], category: "Moved", addTags: ["new"], removeTags: ["keep"]
  }), /injected organization failure/);
  assert.deepEqual(snapshot(env, "links", "link"), originalLink);
  assert.deepEqual(snapshot(env, "notes", "note"), originalNote);
});

test("organization rejects invalid, repeated, empty, or oversized requests before any write", async (t) => {
  const env = { DB: createSqliteD1(t) };
  await seedMixed(env);
  const original = snapshot(env, "links", "link");
  const items = [{ type: "link", id: "link" }];
  for (const input of [
    null, {}, { items, category: " " }, { items }, { items, addTags: [] },
    { items: [], category: "Moved" }, { items: [{ type: "file", id: "link" }], category: "Moved" },
    { items: [{ type: "link", id: {} }], category: "Moved" },
    { items: [...items, ...items], category: "Moved" }, { items, addTags: "new" },
    { items, addTags: ["valid", null] }, { items, addTags: Array.from({ length: 9 }, (_, index) => String(index)) },
    { items: Array.from({ length: 501 }, (_, index) => ({ type: "link", id: String(index) })), category: "Moved" }
  ]) {
    await assert.rejects(() => organize(env, input), (error) => error.status === 400);
  }
  assert.deepEqual(snapshot(env, "links", "link"), original);
});

test("organization accepts the 500-item limit using mixed existing and missing IDs", async (t) => {
  const env = { DB: createSqliteD1(t) };
  await seedMixed(env);
  const items = Array.from({ length: 499 }, (_, index) => ({ type: "link", id: index === 0 ? "link" : String(index) }));
  items.push({ type: "note", id: "note" });
  const result = await organize(env, { items, category: "Moved" });
  assert.equal(result.requested, 500);
  assert.equal(result.updated, 2);
});

test("PATCH /api/organize requires admin authentication and same-origin cookie writes", async (t) => {
  const env = { ADMIN_TOKEN: "test-token", DB: createSqliteD1(t) };
  await seedMixed(env);
  const body = { items: [{ type: "link", id: "link" }], category: "Moved" };
  const anonymous = await organizeRoute({ env, request: adminRequest("/api/organize", body, { Authorization: "" }) });
  assert.equal(anonymous.status, 401);
  const session = await createAdminSession(env.ADMIN_TOKEN, env);
  const cookie = { Authorization: "", Cookie: "sparkbox_admin.v1=" + session.value };
  for (const origin of [undefined, "https://evil.test"]) {
    const headers = { ...cookie, ...(origin ? { Origin: origin } : {}) };
    const response = await organizeRoute({ env, request: adminRequest("/api/organize", body, headers) });
    assert.equal(response.status, 403);
    assert.equal((await db.getLink(env, "link")).category, "Tools");
  }
  const response = await organizeRoute({ env, request: adminRequest("/api/organize", body, { ...cookie, Origin: "https://site.test" }) });
  assert.equal(response.status, 200);
  assert.equal((await response.json()).updated, 1);
});

test("PATCH /api/organize supports Bearer callers and returns validation errors", async (t) => {
  const env = { ADMIN_TOKEN: "test-token", DB: createSqliteD1(t) };
  await seedMixed(env);
  const success = await organizeRoute({ env, request: adminRequest("/api/organize", { items: [{ type: "note", id: "note" }], removeTags: ["remove"] }) });
  assert.equal(success.status, 200);
  const invalid = await organizeRoute({ env, request: adminRequest("/api/organize", { items: [], category: "Moved" }) });
  assert.equal(invalid.status, 400);
  const malformed = await organizeRoute({ env, request: new Request("https://site.test/api/organize", {
    method: "PATCH", headers: { Authorization: "Bearer test-token" }, body: "{"
  }) });
  assert.equal(malformed.status, 400);
});
