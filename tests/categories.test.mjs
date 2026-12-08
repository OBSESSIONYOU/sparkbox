import assert from "node:assert/strict";
import test from "node:test";
import { createAdminSession, SESSION_COOKIE_NAME } from "../functions/_lib/admin-session.mjs";
import { saveLink, saveNote } from "../functions/_lib/db.mjs";
import { onRequestDelete, onRequestGet, onRequestPatch } from "../functions/api/categories.js";
import { createSqliteD1 } from "./helpers/d1-sqlite.mjs";

const origin = "https://site.test";

async function fixture(t) {
  const env = { ADMIN_TOKEN: "test-category-token", DB: createSqliteD1(t) };
  await saveLink(env, { id: "article", title: "文章", url: "https://example.test/1", category: "技术", visibility: "private" });
  await saveNote(env, { id: "note", title: "笔记", content: "正文", category: "技术", visibility: "public" });
  await saveLink(env, { id: "other", title: "其他文章", url: "https://example.test/2", category: "其他" });
  return env;
}

function records(env) {
  const { sqlite } = env.DB;
  return {
    links: sqlite.prepare("SELECT * FROM links ORDER BY id").all(),
    notes: sqlite.prepare("SELECT * FROM notes ORDER BY id").all()
  };
}

function changeCategory(env, input, options = {}) {
  const { headers = { Authorization: "Bearer test-category-token" }, method = "PATCH" } = options;
  const handle = method === "DELETE" ? onRequestDelete : onRequestPatch;
  return handle({
    env,
    request: new Request(origin + "/api/categories", {
      method,
      headers: { "Content-Type": "application/json", ...headers },
      body: JSON.stringify(input)
    })
  });
}

test("category changes preserve unrelated links and fields and move items to 未分类 on removal", async (t) => {
  const env = await fixture(t);
  const before = records(env);
  const changes = [
    { input: { name: "技术", newName: "  读书   摘录  " }, method: "PATCH", expectedCategory: "读书 摘录" },
    { input: { name: "读书 摘录" }, method: "DELETE", expectedCategory: "未分类" }
  ];
  for (const { input, method, expectedCategory } of changes) {
    const response = await changeCategory(env, input, { method });
    assert.equal(response.status, 200);
    assert.deepEqual(await response.json(), { links: 1, notes: 1 });
    const current = records(env);
    assert.deepEqual({ ...current.links[0] }, { ...before.links[0], category: expectedCategory });
    assert.deepEqual(current.links[1], before.links[1]);
    assert.deepEqual({ ...current.notes[0] }, { ...before.notes[0], category: expectedCategory });
  }
  const repeated = await changeCategory(env, { name: "读书 摘录" }, { method: "DELETE" });
  assert.equal(repeated.status, 200);
  assert.deepEqual(await repeated.json(), { links: 0, notes: 0 });
});

test("category changes enforce admin and same-origin session rules and reject invalid names", async (t) => {
  const env = await fixture(t);
  const before = records(env);
  const input = { name: "技术", newName: "归档" };
  assert.equal((await changeCategory(env, input, { headers: {} })).status, 401);
  assert.equal((await changeCategory(env, { name: "技术" }, { headers: {}, method: "DELETE" })).status, 401);
  const session = await createAdminSession(env.ADMIN_TOKEN, env);
  const cookie = { Cookie: `${SESSION_COOKIE_NAME}=${session.value}` };
  const crossSite = { headers: { ...cookie, Origin: "https://external.test" } };
  assert.equal((await changeCategory(env, input, crossSite)).status, 403);
  assert.equal((await changeCategory(env, { name: "技术" }, { ...crossSite, method: "DELETE" })).status, 403);
  for (const invalid of [null, { name: ["技术"], newName: "归档" }, { name: "未分类", newName: "归档" },
    { name: "技术", newName: "全部" }, { name: "技术", newName: " 技术 " },
    { name: "技术", newName: "未分类" }, { name: "技术", newName: "__new__" },
    { name: "技术", newName: "长".repeat(81) }]) {
    assert.equal((await changeCategory(env, invalid)).status, 400);
  }
  assert.equal((await changeCategory(env, { name: "未分类" }, { method: "DELETE" })).status, 400);
  assert.deepEqual(records(env), before);
  assert.equal((await changeCategory(env, input, { headers: { ...cookie, Origin: origin } })).status, 200);
});

test("renaming to a category already in either table keeps both tables unchanged", async (t) => {
  const env = await fixture(t);
  await saveNote(env, { id: "archive", title: "历史笔记", category: "历史" });
  const before = records(env);
  for (const newName of ["其他", "历史"]) {
    const response = await changeCategory(env, { name: "技术", newName });
    assert.equal(response.status, 409);
    assert.deepEqual(records(env), before);
  }
});

test("a failed note update rolls back the link category update", async (t) => {
  const env = await fixture(t);
  const before = records(env);
  env.DB.sqlite.exec(`CREATE TRIGGER reject_note_category BEFORE UPDATE OF category ON notes
    BEGIN SELECT RAISE(ABORT, 'synthetic note failure'); END`);
  const rename = await changeCategory(env, { name: "技术", newName: "归档" });
  assert.equal(rename.status, 500);
  assert.deepEqual(records(env), before);
  const remove = await changeCategory(env, { name: "技术" }, { method: "DELETE" });
  assert.equal(remove.status, 500);
  assert.deepEqual(records(env), before);
});

test("GET /api/categories returns distinct sorted categories and optional existingLink in one query", async (t) => {
  const env = await fixture(t);
  await saveNote(env, { id: "private-note", title: "私密笔记", content: "内容", category: "论文笔记", visibility: "private" });

  const unauth = await onRequestGet({
    env,
    request: new Request(origin + "/api/categories?url=https://example.test/1")
  });
  assert.equal(unauth.status, 401);

  const session = await createAdminSession(env.ADMIN_TOKEN, env);
  const cookie = { Cookie: `${SESSION_COOKIE_NAME}=${session.value}` };

  const matched = await onRequestGet({
    env,
    request: new Request(origin + "/api/categories?url=" + encodeURIComponent("https://EXAMPLE.test/1"), {
      headers: cookie
    })
  });
  assert.equal(matched.status, 200);
  const matchedBody = await matched.json();
  assert.deepEqual(matchedBody.categories, ["技术", "论文笔记", "其他", "未分类"].sort((a, b) => a.localeCompare(b, "zh-Hans-CN")));
  assert.deepEqual(matchedBody.existingLink, { id: "article", category: "技术" });

  const unmatched = await onRequestGet({
    env,
    request: new Request(origin + "/api/categories?url=" + encodeURIComponent("https://example.test/missing"), {
      headers: { Authorization: "Bearer test-category-token" }
    })
  });
  assert.equal(unmatched.status, 200);
  const unmatchedBody = await unmatched.json();
  assert.equal(unmatchedBody.existingLink, null);
});
