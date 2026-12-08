import test from "node:test";
import assert from "node:assert/strict";
import { createSqliteD1 } from "./helpers/d1-sqlite.mjs";
import { onRequestPost as login } from "../functions/api/admin/session.js";
import { onRequestGet as links } from "../functions/api/links.js";
import { createAdminSession } from "../functions/_lib/admin-session.mjs";
import { requireAdmin, isAdminRequest } from "../functions/_lib/shared.mjs";
import { saveLink, saveNote, updateVisibilityBatch, saveTotpSecret, updateTotpSecret } from "../functions/_lib/db.mjs";

const IP = "198.51.100.42";
function tokenRequest(token, options = {}) {
  return new Request("https://site.test/api/links", {
    ...options,
    headers: { "CF-Connecting-IP": IP, Authorization: "Bearer " + token, ...options.headers }
  });
}
function loginRequest(token) {
  return new Request("https://site.test/api/admin/session", {
    method: "POST", headers: { "CF-Connecting-IP": IP, "Content-Type": "application/json" },
    body: JSON.stringify({ token })
  });
}

test("raw token attempts and login share the same source lock", async (t) => {
  const env = { ADMIN_TOKEN: "test-token", DB: createSqliteD1(t) };
  for (let index = 0; index < 5; index += 1) {
    assert.equal((await links({ request: tokenRequest("wrong"), env })).status, 401);
  }
  assert.equal((await login({ request: loginRequest("test-token"), env })).status, 429);
  assert.equal(await isAdminRequest(tokenRequest("test-token"), env), false);
});

test("login lock also blocks Bearer and X-Admin-Token attempts", async (t) => {
  const env = { ADMIN_TOKEN: "test-token", DB: createSqliteD1(t) };
  for (let index = 0; index < 5; index += 1) await login({ request: loginRequest("wrong"), env });
  assert.equal(await isAdminRequest(tokenRequest("test-token"), env), false);
  const request = new Request("https://site.test/api/links", {
    headers: { "CF-Connecting-IP": IP, "X-Admin-Token": "test-token" }
  });
  assert.equal((await requireAdmin(request, env)).status, 429);
});

test("empty login passwords count toward the same lock while anonymous reads do not", async (t) => {
  const env = { ADMIN_TOKEN: "test-token", DB: createSqliteD1(t) };
  for (let index = 0; index < 5; index += 1) {
    await isAdminRequest(new Request("https://site.test/api/links", { headers: { "CF-Connecting-IP": IP } }), env);
    await login({ request: loginRequest(""), env });
  }
  assert.equal(env.DB.sqlite.prepare("SELECT fail_count FROM login_attempts WHERE ip = ?").get(IP)?.fail_count, 5);
  assert.equal((await login({ request: loginRequest("test-token"), env })).status, 429);
});

test("the same request is charged once across repeated authentication checks", async (t) => {
  const env = { ADMIN_TOKEN: "test-token", DB: createSqliteD1(t) };
  const request = tokenRequest("wrong");
  await Promise.all([isAdminRequest(request, env), requireAdmin(request, env), isAdminRequest(request, env)]);
  assert.equal(env.DB.sqlite.prepare("SELECT fail_count FROM login_attempts WHERE ip = ?").get(IP)?.fail_count, 1);
});

test("concurrent token failures are counted atomically without losing increments", async (t) => {
  const env = { ADMIN_TOKEN: "test-token", DB: createSqliteD1(t) };
  await Promise.all(Array.from({ length: 5 }, () => isAdminRequest(tokenRequest("wrong"), env)));
  const row = env.DB.sqlite.prepare("SELECT * FROM login_attempts WHERE ip = ?").get(IP);
  assert.equal(row?.fail_count, 5);
  assert.ok(row.locked_until > Date.now());
});

test("valid cookies survive a locked source and an obsolete token header, retaining Origin protection", async (t) => {
  const env = { ADMIN_TOKEN: "test-token", DB: createSqliteD1(t) };
  const session = await createAdminSession(env.ADMIN_TOKEN, env);
  for (let index = 0; index < 5; index += 1) await login({ request: loginRequest("wrong"), env });
  const headers = { Cookie: "sparkbox_admin.v1=" + session.value, Origin: "https://site.test" };
  assert.equal(await isAdminRequest(tokenRequest("wrong", { headers }), env, { allowCookie: true }), true);
  assert.equal(await requireAdmin(tokenRequest("wrong", { method: "POST", headers }), env, { allowCookie: true }), null);
  const denied = await requireAdmin(tokenRequest("wrong", { method: "POST", headers: { ...headers, Origin: "https://evil.test" } }), env, { allowCookie: true });
  assert.equal(denied.status, 403);
  assert.equal(env.DB.sqlite.prepare("SELECT fail_count FROM login_attempts WHERE ip = ?").get(IP).fail_count, 5);
});

test("batch visibility changes roll back together if a later update fails", async (t) => {
  const env = { DB: createSqliteD1(t) };
  await saveLink(env, { id: "first", url: "https://example.com/", visibility: "public" });
  await saveNote(env, { id: "second", title: "Note", visibility: "public" });
  env.DB.sqlite.exec("CREATE TRIGGER reject_note BEFORE UPDATE ON notes BEGIN SELECT RAISE(ABORT, 'injected failure'); END");
  await assert.rejects(() => updateVisibilityBatch(env, [{ type: "link", id: "first" }, { type: "note", id: "second" }], "private"), /injected failure/);
  assert.equal(env.DB.sqlite.prepare("SELECT visibility FROM links WHERE id = 'first'").get().visibility, "public");
});

test("batch visibility retains counts for mixed and missing IDs", async (t) => {
  const env = { DB: createSqliteD1(t) };
  await saveLink(env, { id: "first", url: "https://example.com/", visibility: "public" });
  await saveNote(env, { id: "second", title: "Note", visibility: "public" });
  const result = await updateVisibilityBatch(env, [{ type: "link", id: "first" }, { type: "note", id: "second" }, { type: "link", id: "missing" }], "private");
  assert.deepEqual(result, { requested: 3, updated: 2, visibility: "private" });
});

test("TOTP rejects invalid Base32 before saving or updating existing seeds", async (t) => {
  const env = { DB: createSqliteD1(t) };
  const saved = await saveTotpSecret(env, { id: "test", label: "Test", secret: "jbsw y3dp ehpk3pxp" });
  assert.equal(saved.secret, "JBSWY3DPEHPK3PXP");
  for (const secret of ["INVALID*0", "1", "A", "AB=C", "ABC=======", "ABC234DEF", "MZ======", "MY=", "MY=====", "MY======="]) {
    await assert.rejects(() => saveTotpSecret(env, { id: "bad", label: "Bad", secret }), (error) => error.status === 400);
    await assert.rejects(() => updateTotpSecret(env, "test", { label: "Test", secret }), (error) => error.status === 400);
  }
  assert.equal(env.DB.sqlite.prepare("SELECT secret FROM totp_secrets WHERE id = 'test'").get().secret, saved.secret);
  const padded = await updateTotpSecret(env, "test", { label: "Test", secret: "my======" });
  assert.equal(padded.secret, "MY======");
});
