import test from "node:test";
import assert from "node:assert/strict";
import {
  base32Decode,
  base32Encode,
  generateSecret,
  generateTotp,
  generateTotpUri,
  getTotpProgress,
  getTotpRemainingSeconds
} from "../functions/_lib/totp.mjs";
import { createSqliteD1 } from "./helpers/d1-sqlite.mjs";

// RFC 6238 附录 B 的标准测试密钥：ASCII "12345678901234567890"
const RFC_SECRET = "GEZDGNBVGY3TQOJQGEZDGNBVGY3TQOJQ";

test("base32 decode converts the RFC test secret to its ASCII bytes", () => {
  const bytes = base32Decode(RFC_SECRET);
  assert.equal(Buffer.from(bytes).toString("utf8"), "12345678901234567890");
});

test("base32 encode and decode round-trip arbitrary bytes", () => {
  const bytes = crypto.getRandomValues(new Uint8Array(32));
  const encoded = base32Encode(bytes);
  assert.deepEqual(new Uint8Array(base32Decode(encoded)), bytes);
});

test("generateTotp reproduces the RFC 6238 SHA-1 test vectors", async () => {
  // RFC 向量为 8 位验证码；同时校验 6 位取后六位。
  const cases = [
    { seconds: 59, eight: "94287082", six: "287082" },
    { seconds: 1111111109, eight: "07081804", six: "081804" },
    { seconds: 1111111111, eight: "14050471", six: "050471" },
    { seconds: 1234567890, eight: "89005924", six: "005924" },
    { seconds: 2000000000, eight: "69279037", six: "279037" },
    { seconds: 20000000000, eight: "65353130", six: "353130" }
  ];
  for (const item of cases) {
    const eight = await generateTotp(RFC_SECRET, { timestamp: item.seconds * 1000, digits: 8 });
    const six = await generateTotp(RFC_SECRET, { timestamp: item.seconds * 1000, digits: 6 });
    assert.equal(eight, item.eight, `8-digit code at T=${item.seconds}`);
    assert.equal(six, item.six, `6-digit code at T=${item.seconds}`);
  }
});

test("generateTotp supports SHA-256 and SHA-512 algorithm options", async () => {
  const code = await generateTotp(RFC_SECRET, {
    timestamp: 59000,
    digits: 8,
    algorithm: "SHA256"
  });
  assert.match(code, /^\d{8}$/);
  const code512 = await generateTotp(RFC_SECRET, {
    timestamp: 59000,
    digits: 8,
    algorithm: "SHA512"
  });
  assert.match(code512, /^\d{8}$/);
});

test("generateTotpUri produces an otpauth url with all parameters", () => {
  const uri = generateTotpUri("ABC234DEF", "user@example.com", "SparkBox", {
    digits: 8,
    period: 60,
    algorithm: "SHA256"
  });
  assert.match(uri, /^otpauth:\/\/totp\/SparkBox%3Auser%40example\.com\?/);
  assert.match(uri, /secret=ABC234DEF/);
  assert.match(uri, /issuer=SparkBox/);
  assert.match(uri, /digits=8/);
  assert.match(uri, /period=60/);
  assert.match(uri, /algorithm=SHA256/);
});

test("generateSecret returns un-padded base32 of the requested entropy", () => {
  const secret = generateSecret(20);
  assert.doesNotMatch(secret, /=/);
  assert.ok(secret.length >= 32);
  assert.doesNotThrow(() => base32Decode(secret));
});

test("period helpers expose remaining seconds and progress", () => {
  const timestamp = 90 * 1000;
  assert.equal(getTotpRemainingSeconds(30, timestamp), 30);
  assert.equal(getTotpProgress(30, timestamp), 0);
  assert.equal(getTotpProgress(30, 75 * 1000), 0.5);
});

function jsonRequest(url, body, headers = {}) {
  return new Request(url, {
    method: "POST",
    headers: Object.assign({ "Content-Type": "application/json" }, headers),
    body: JSON.stringify(body)
  });
}

function createTotpFakeDb() {
  const rows = new Map();
  const db = {
    prepare(sql) {
      return {
        values: [],
        bind(...values) {
          this.values = values;
          return this;
        },
        async all() {
          if (/FROM totp_secrets ORDER BY/i.test(sql)) {
            return { results: Array.from(rows.values()).sort((a, b) => a.label.localeCompare(b.label)) };
          }
          if (/FROM totp_secrets WHERE id = \?/i.test(sql)) {
            const row = rows.get(this.values[0]);
            return { results: row ? [row] : [] };
          }
          throw new Error("Unexpected all(): " + sql);
        },
        async first() {
          if (/FROM totp_secrets WHERE id = \?/i.test(sql)) {
            return rows.get(this.values[0]) || null;
          }
          throw new Error("Unexpected first(): " + sql);
        },
        async run() {
          if (/INSERT INTO totp_secrets/i.test(sql)) {
            const [id, label, issuer, secret, digits, period, algorithm, createdAt, updatedAt] = this.values;
            rows.set(id, {
              id, label, issuer, secret, digits, period, algorithm,
              created_at: createdAt, updated_at: updatedAt
            });
            return { meta: { changes: 1 } };
          }
          if (/DELETE FROM totp_secrets WHERE id = \?/i.test(sql)) {
            const deleted = rows.delete(this.values[0]);
            return { meta: { changes: deleted ? 1 : 0 } };
          }
          if (/UPDATE totp_secrets SET/i.test(sql)) {
            throw new Error("update path uses saveTotpSecret upsert in tests");
          }
          throw new Error("Unexpected run(): " + sql);
        }
      };
    }
  };
  return db;
}

test("TOTP API requires admin credentials", async () => {
  const { onRequestGet, onRequestPost } = await import("../functions/api/admin/totp.js");
  const env = { ADMIN_TOKEN: "secret", DB: createTotpFakeDb() };

  const deniedGet = await onRequestGet({
    request: new Request("https://site.test/api/admin/totp"),
    env
  });
  assert.equal(deniedGet.status, 401);

  const deniedPost = await onRequestPost({
    request: jsonRequest("https://site.test/api/admin/totp", { label: "GitHub", secret: "ABC234DEF" }),
    env
  });
  assert.equal(deniedPost.status, 401);
});

test("TOTP API creates, lists, and deletes secrets with admin token", async () => {
  const { onRequestGet, onRequestPost, onRequestDelete } = await import("../functions/api/admin/totp.js");
  const env = { ADMIN_TOKEN: "secret", DB: createTotpFakeDb() };
  const auth = { Authorization: "Bearer secret" };

  const created = await onRequestPost({
    request: jsonRequest(
      "https://site.test/api/admin/totp",
      { id: "gh", label: "GitHub", secret: "jbswy3dpehpk3pxp", digits: 8, period: 30 },
      auth
    ),
    env
  });
  const createdBody = await created.json();
  assert.equal(created.status, 201);
  assert.equal(createdBody.label, "GitHub");
  assert.equal(createdBody.secret, "JBSWY3DPEHPK3PXP", "secret is normalized to uppercase");
  assert.equal(createdBody.digits, 8);

  const list = await onRequestGet({ request: new Request("https://site.test/api/admin/totp", { headers: auth }), env });
  const listBody = await list.json();
  assert.equal(listBody.secrets.length, 1);
  assert.equal(listBody.secrets[0].id, "gh");

  const single = await onRequestGet({
    request: new Request("https://site.test/api/admin/totp?id=gh", { headers: auth }),
    env
  });
  assert.equal((await single.json()).id, "gh");

  const missing = await onRequestGet({
    request: new Request("https://site.test/api/admin/totp?id=nope", { headers: auth }),
    env
  });
  assert.equal(missing.status, 404);

  const removed = await onRequestDelete({
    request: new Request("https://site.test/api/admin/totp?id=gh", { method: "DELETE", headers: auth }),
    env
  });
  assert.equal((await removed.json()).success, true);

  const empty = await onRequestGet({ request: new Request("https://site.test/api/admin/totp", { headers: auth }), env });
  assert.equal((await empty.json()).secrets.length, 0);
});

test("TOTP secrets encrypt at rest with AES-256-GCM + row-ID AAD when TOTP_ENCRYPTION_KEY is configured and stay backward compatible", async (t) => {
  const { listTotpSecrets, getTotpSecret, saveTotpSecret, updateTotpSecret } = await import("../functions/_lib/db.mjs");
  const d1 = createSqliteD1(t);

  // 1. Legacy plaintext record saved before TOTP_ENCRYPTION_KEY existed
  const legacyEnv = { DB: d1 };
  await saveTotpSecret(legacyEnv, { id: "legacy", label: "Legacy", secret: "jbswy3dpehpk3pxp" });
  const rawLegacy = d1.sqlite.prepare("SELECT secret FROM totp_secrets WHERE id = 'legacy'").get().secret;
  assert.equal(rawLegacy, "JBSWY3DPEHPK3PXP");

  // 2. Enabling TOTP_ENCRYPTION_KEY encrypts new writes at rest while transparently reading legacy plaintext
  const encryptedEnv = { DB: d1, TOTP_ENCRYPTION_KEY: "unit-test-totp-master-key-2026" };
  const created = await saveTotpSecret(encryptedEnv, { id: "modern", label: "Modern", secret: RFC_SECRET });
  assert.equal(created.secret, RFC_SECRET);

  const rawModern = d1.sqlite.prepare("SELECT secret FROM totp_secrets WHERE id = 'modern'").get().secret;
  assert.match(rawModern, /^enc:v1:[A-Za-z0-9_-]+:[A-Za-z0-9_-]+$/);
  assert.equal(rawModern.includes(RFC_SECRET), false);

  const all = await listTotpSecrets(encryptedEnv);
  assert.deepEqual(
    all.map((item) => ({ id: item.id, secret: item.secret })),
    [
      { id: "legacy", secret: "JBSWY3DPEHPK3PXP" },
      { id: "modern", secret: RFC_SECRET }
    ]
  );

  // 3. Updating a legacy plaintext entry upgrades it to encrypted envelope in D1
  const upgraded = await updateTotpSecret(encryptedEnv, "legacy", { label: "Legacy Upgraded" });
  assert.equal(upgraded.secret, "JBSWY3DPEHPK3PXP");
  const rawUpgraded = d1.sqlite.prepare("SELECT secret FROM totp_secrets WHERE id = 'legacy'").get().secret;
  assert.match(rawUpgraded, /^enc:v1:/);

  // 4. Cross-row ciphertext swap fails AAD verification
  d1.sqlite.prepare("INSERT INTO totp_secrets (id, label, issuer, secret) VALUES ('swapped', 'Swapped', 'SparkBox', ?)").run(rawModern);
  await assert.rejects(() => getTotpSecret(encryptedEnv, "swapped"), /decrypt/i);
});
