import test from "node:test";
import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import { fileURLToPath } from "node:url";
import { dirname, resolve } from "node:path";
import {
  decryptBackupPayload,
  encryptBackupPayload,
  ENCRYPTED_BACKUP_FORMAT
} from "../src/features/backup-crypto.js";
import { readApplicationSource } from "./helpers/application-source.mjs";

const root = resolve(dirname(fileURLToPath(import.meta.url)), "..");

test("encrypted backup round-trips with PBKDF2 and AES-GCM", async () => {
  const payload = {
    format: "obsession-sparkbox-backup.v1",
    links: [{ title: "2FA", secret: "JBSWY3DPEHPK3PXP" }],
    notes: []
  };
  const encrypted = await encryptBackupPayload(payload, "correct horse battery staple");

  assert.equal(encrypted.format, ENCRYPTED_BACKUP_FORMAT);
  assert.equal(encrypted.kdf.name, "PBKDF2");
  assert.equal(encrypted.kdf.hash, "SHA-256");
  assert.ok(encrypted.kdf.iterations >= 310000);
  assert.equal(atob(encrypted.kdf.salt).length, 16);
  assert.equal(atob(encrypted.iv).length, 12);
  assert.doesNotMatch(JSON.stringify(encrypted), /JBSWY3DPEHPK3PXP/);
  assert.deepEqual(
    await decryptBackupPayload(encrypted, "correct horse battery staple"),
    payload
  );
});

test("wrong backup password hides internal decrypt errors", async () => {
  const encrypted = await encryptBackupPayload({ secret: "JBSWY3DPEHPK3PXP" }, "right-password");

  await assert.rejects(
    () => decryptBackupPayload(encrypted, "wrong-password"),
    (error) => error.message === "口令不正确或文件已损坏"
  );
});

test("legacy plaintext backups remain on the import path", () => {
  const app = readApplicationSource();
  assert.match(app, /parsed\.format === BACKUP_FORMAT \|\| isBackupImportPayload\(parsed\)/);
  assert.match(app, /function isEncryptedBackupPayload\(parsed\)/);
});
