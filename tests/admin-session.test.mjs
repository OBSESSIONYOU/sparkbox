import test from "node:test";
import assert from "node:assert/strict";
import {
  ADMIN_SESSION_TTL_SECONDS,
  ADMIN_SESSION_TRANSIENT_TTL_SECONDS,
  createAdminSession,
  verifyAdminSession,
  verifyAdminToken
} from "../functions/_lib/admin-session.mjs";

const FIXED_NOW = Date.parse("2026-08-23T08:00:00.000Z");

test("each admin session carries a unique random id", async () => {
  const env = { ADMIN_TOKEN: "secret" };
  const first = await createAdminSession(env.ADMIN_TOKEN, env, false, FIXED_NOW);
  const second = await createAdminSession(env.ADMIN_TOKEN, env, false, FIXED_NOW);

  assert.notEqual(first.value, second.value);
  assert.notEqual(first.sid, second.sid);
  assert.ok(await verifyAdminSession(first.value, env, FIXED_NOW + 1000));
  assert.ok(await verifyAdminSession(second.value, env, FIXED_NOW + 1000));
});

test("remembered sessions last 30 days while transient sessions last one day", async () => {
  const env = { ADMIN_TOKEN: "secret" };

  const remembered = await createAdminSession(env.ADMIN_TOKEN, env, true, FIXED_NOW);
  assert.equal(remembered.expiresAt, FIXED_NOW + ADMIN_SESSION_TTL_SECONDS * 1000);
  assert.match(remembered.header, new RegExp("Max-Age=" + ADMIN_SESSION_TTL_SECONDS));
  assert.equal(
    Boolean(await verifyAdminSession(remembered.value, env, FIXED_NOW + (ADMIN_SESSION_TTL_SECONDS - 60) * 1000)),
    true
  );

  const transient = await createAdminSession(env.ADMIN_TOKEN, env, false, FIXED_NOW);
  assert.equal(transient.expiresAt, FIXED_NOW + ADMIN_SESSION_TRANSIENT_TTL_SECONDS * 1000);
  assert.doesNotMatch(transient.header, /Max-Age/);
  assert.equal(
    Boolean(await verifyAdminSession(transient.value, env, FIXED_NOW + (ADMIN_SESSION_TRANSIENT_TTL_SECONDS - 60) * 1000)),
    true
  );
  assert.equal(
    Boolean(await verifyAdminSession(transient.value, env, FIXED_NOW + (ADMIN_SESSION_TRANSIENT_TTL_SECONDS + 60) * 1000)),
    false
  );
});

test("expired or tampered sessions are rejected", async () => {
  const env = { ADMIN_TOKEN: "secret" };
  const session = await createAdminSession(env.ADMIN_TOKEN, env, true, FIXED_NOW);
  const parts = session.value.split(".");

  assert.equal(await verifyAdminSession(session.value, env, session.expiresAt + 1), null);
  const extendedExpiry = [parts[0], parts[1], parts[2], String(session.expiresAt + 86400000), parts[4]].join(".");
  assert.equal(await verifyAdminSession(extendedExpiry, env, FIXED_NOW), null);
  assert.equal(await verifyAdminSession("v1.abc.123", env, FIXED_NOW), null);
  assert.equal(await verifyAdminSession("", env, FIXED_NOW), null);
});

test("SESSION_SECRET signs sessions independently from the admin token", async () => {
  const env = { ADMIN_TOKEN: "secret", SESSION_SECRET: "session-key" };
  const session = await createAdminSession(env.ADMIN_TOKEN, env, true, FIXED_NOW);

  assert.ok(await verifyAdminSession(session.value, env, FIXED_NOW + 1000));
  assert.ok(await verifyAdminSession(session.value, { ADMIN_TOKEN: "rotated", SESSION_SECRET: "session-key" }, FIXED_NOW + 1000));
  assert.equal(await verifyAdminSession(session.value, { ADMIN_TOKEN: "secret", SESSION_SECRET: "rotated" }, FIXED_NOW + 1000), null);
  assert.equal(await verifyAdminSession(session.value, { ADMIN_TOKEN: "secret" }, FIXED_NOW + 1000), null);
});

test("verifyAdminToken accepts only the exact admin token", async () => {
  assert.equal(await verifyAdminToken("secret", "secret"), true);
  assert.equal(await verifyAdminToken("secre", "secret"), false);
  assert.equal(await verifyAdminToken("secrets", "secret"), false);
  assert.equal(await verifyAdminToken("", "secret"), false);
  assert.equal(await verifyAdminToken("secret", ""), false);
});
