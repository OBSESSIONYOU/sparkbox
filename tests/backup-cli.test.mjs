import test from "node:test";
import assert from "node:assert/strict";
import { execFileSync } from "node:child_process";
import { mkdtempSync, mkdirSync, writeFileSync, readFileSync, readdirSync, existsSync, rmSync } from "node:fs";
import { tmpdir } from "node:os";
import { join, resolve } from "node:path";
import { fileURLToPath } from "node:url";

const sql = "CREATE TABLE notes (content TEXT);\nINSERT INTO notes VALUES ('synthetic-private-note');\n";
const password = "synthetic backup passphrase";
const loadBackup = () => import("../scripts/backup.mjs");
const temporary = () => mkdtempSync(join(tmpdir(), "sparkbox-backup-test-"));
const git = (cwd, ...args) => execFileSync("git", args, { cwd, encoding: "utf8", stdio: ["pipe", "pipe", "pipe"] }).trim();

test("CLI verifies and restores a synthetic backup from an unrelated directory without logging private content", async () => {
  const { encryptSql } = await loadBackup();
  const directory = temporary();
  try {
    const input = join(directory, "synthetic.encrypted.json");
    writeFileSync(input, JSON.stringify(await encryptSql(sql, password)));
    const cli = fileURLToPath(new URL("../scripts/backup.mjs", import.meta.url));
    const run = (...args) => execFileSync(process.execPath, [cli, ...args], {
      cwd: directory, encoding: "utf8", stdio: ["ignore", "pipe", "pipe"],
      env: { ...process.env, SPARKBOX_BACKUP_PASSWORD: password }
    });
    assert.match(run("verify", "--input", input), /校验通过/);
    const restoredCheck = run("restore-check", "--input", input);
    assert.match(restoredCheck, /隔离恢复校验通过/);
    assert.match(restoredCheck, /"notes":1/);
    assert.doesNotMatch(restoredCheck, /synthetic-private-note|CREATE TABLE|synthetic backup passphrase/);
    const output = join(directory, "restored.sql");
    assert.doesNotMatch(run("decrypt", "--input", input, "--output", output), /synthetic-private-note|CREATE TABLE/);
    assert.equal(readFileSync(output, "utf8"), sql);
    const tampered = JSON.parse(readFileSync(input, "utf8"));
    const data = Buffer.from(tampered.ciphertext, "base64");
    data[1] ^= 1;
    tampered.ciphertext = data.toString("base64");
    writeFileSync(input, JSON.stringify(tampered));
    const failedOutput = join(directory, "must-not-exist.sql");
    assert.throws(() => run("decrypt", "--input", input, "--output", failedOutput), (error) => {
      assert.match(error.stderr, /口令不正确或文件已损坏/);
      assert.doesNotMatch(error.stderr + error.stdout, /synthetic-private-note|CREATE TABLE|synthetic backup passphrase/);
      return true;
    });
    assert.equal(existsSync(failedOutput), false);
  } finally { rmSync(directory, { recursive: true, force: true }); }
});

test("isolated restore checks SQL execution, foreign keys and blocks attached database files without quoting data", async () => {
  const { encryptSql, verifyBackupRestore } = await loadBackup();
  const directory = temporary();
  try {
    const input = join(directory, "restore-check.encrypted.json");
    writeFileSync(input, JSON.stringify(await encryptSql(sql, password)));
    const verified = await verifyBackupRestore({ input, passphrase: password });
    assert.deepEqual(verified.tables, { notes: 1 });
    assert.equal(verified.integrity, "ok");
    assert.equal(verified.foreignKeyViolations, 0);
    assert.match(verified.sqlSha256, /^[a-f0-9]{64}$/);
    const rejectsSafely = async (source) => {
      writeFileSync(input, JSON.stringify(await encryptSql(source, password)));
      await assert.rejects(() => verifyBackupRestore({ input, passphrase: password }), (error) => {
        assert.match(error.message, /隔离内存 SQLite 恢复校验失败/);
        assert.doesNotMatch(error.message, /synthetic-private-note|INSERT|CREATE|ATTACH/);
        return true;
      });
    };
    await rejectsSafely("CREATE TABLE notes (content TEXT); INSERT INTO absent VALUES ('synthetic-private-note');");
    await rejectsSafely("PRAGMA foreign_keys = OFF; CREATE TABLE parents (id INTEGER PRIMARY KEY); CREATE TABLE children (parent_id INTEGER REFERENCES parents(id)); INSERT INTO children VALUES (99);");
    const attached = join(directory, "must-not-exist.sqlite").replaceAll("\\", "/").replaceAll("'", "''");
    await rejectsSafely(`ATTACH DATABASE '${attached}' AS other; CREATE TABLE other.notes (content TEXT);`);
    assert.equal(existsSync(join(directory, "must-not-exist.sqlite")), false);
    await rejectsSafely(`CREATE TABLE notes (content TEXT); VACUUM INTO '${attached}';`);
    assert.equal(existsSync(join(directory, "must-not-exist.sqlite")), false);
    await rejectsSafely("PRAGMA temp_store_directory = 'synthetic-private-note'; CREATE TABLE notes (content TEXT);");
  } finally { rmSync(directory, { recursive: true, force: true }); }
});

test("SQL backups encrypt, authenticate and restore without exposing SQL in the envelope", async () => {
  const { encryptSql, decryptSql, resolveDatabaseName } = await loadBackup();
  assert.equal(resolveDatabaseName(), "sparkbox-db");
  const envelope = await encryptSql(sql, password);
  assert.equal(envelope.format, "obsession-sparkbox-d1-backup-encrypted.v1");
  assert.equal(envelope.database, "sparkbox-db");
  assert.equal(envelope.kdf.iterations, 310000);
  assert.doesNotMatch(JSON.stringify(envelope), /synthetic-private-note|CREATE TABLE/);
  assert.equal(await decryptSql(envelope, password), sql);
  await assert.rejects(() => decryptSql(envelope, "incorrect passphrase"), /口令不正确或文件已损坏/);
  await assert.rejects(() => decryptSql({ ...envelope, database: "tampered-db" }, password), /口令不正确或文件已损坏/);
  await assert.rejects(() => decryptSql({ ...envelope, encryptedAt: "changed timestamp" }, password), /口令不正确或文件已损坏/);
  const tampered = structuredClone(envelope);
  const bytes = Buffer.from(tampered.ciphertext, "base64");
  bytes[0] ^= 1;
  tampered.ciphertext = bytes.toString("base64");
  await assert.rejects(() => decryptSql(tampered, password), /口令不正确或文件已损坏/);
});

test("export keeps transient SQL outside the project and cleans it on success and failure", async () => {
  const { exportEncryptedBackup, decryptSql, resolveDatabaseName } = await loadBackup();
  const root = temporary();
  let transient;
  let exportedDatabase;
  try {
    writeFileSync(join(root, "wrangler.jsonc"), '{ "d1_databases": [{ "database_name": "custom-sparkbox-db" }] }\n');
    assert.equal(resolveDatabaseName(root), "custom-sparkbox-db");
    writeFileSync(join(root, "wrangler.local.jsonc"), '{ "d1_databases": [{ "database_name": "local-prod-db" }] }\n');
    assert.equal(resolveDatabaseName(root), "local-prod-db");
    const previousEnv = process.env.SPARKBOX_D1_DATABASE;
    try {
      process.env.SPARKBOX_D1_DATABASE = "env-override-db";
      assert.equal(resolveDatabaseName(root), "env-override-db");
    } finally {
      if (previousEnv === undefined) delete process.env.SPARKBOX_D1_DATABASE;
      else process.env.SPARKBOX_D1_DATABASE = previousEnv;
    }
    rmSync(join(root, "wrangler.local.jsonc"));
    assert.equal(resolveDatabaseName(root), "custom-sparkbox-db");
    const backup = await exportEncryptedBackup({
      projectRoot: root,
      passphrase: password,
      exportSql: async (file, databaseName) => {
        transient = file;
        exportedDatabase = databaseName;
        assert.equal(resolve(file).startsWith(resolve(root)), false);
        writeFileSync(file, sql);
      }
    });
    assert.equal(exportedDatabase, "custom-sparkbox-db");
    assert.equal(existsSync(transient), false);
    const savedEnvelope = JSON.parse(readFileSync(backup, "utf8"));
    assert.equal(savedEnvelope.database, "custom-sparkbox-db");
    assert.equal(await decryptSql(savedEnvelope, password), sql);
    assert.ok(readdirSync(join(root, "backups")).every((name) => name.endsWith(".encrypted.json")));
    await assert.rejects(() => exportEncryptedBackup({
      projectRoot: root,
      passphrase: password,
      exportSql: async (file) => {
        transient = file;
        writeFileSync(file, sql);
        throw new Error("synthetic export failure");
      }
    }), /synthetic export failure/);
    assert.equal(existsSync(transient), false);
  } finally {
    rmSync(root, { recursive: true, force: true });
  }
});

test("restore refuses plaintext inside the project and never writes failed authentication output", async () => {
  const { encryptSql, decryptBackupFile } = await loadBackup();
  const root = temporary();
  const outside = temporary();
  try {
    const input = join(root, "backup.encrypted.json");
    writeFileSync(input, JSON.stringify(await encryptSql(sql, password)));
    const inside = join(root, "restore.sql");
    await assert.rejects(() => decryptBackupFile({ input, output: inside, passphrase: password, projectRoot: root }), /项目目录/);
    assert.equal(existsSync(inside), false);
    mkdirSync(join(root, "..saved"));
    const disguisedInside = join(root, "..saved", "restore.sql");
    await assert.rejects(() => decryptBackupFile({ input, output: disguisedInside, passphrase: password, projectRoot: root }), /项目目录/);
    assert.equal(existsSync(disguisedInside), false);
    const output = join(outside, "restore.sql");
    await assert.rejects(() => decryptBackupFile({ input, output, passphrase: "wrong passphrase", projectRoot: root }), /口令不正确或文件已损坏/);
    assert.equal(existsSync(output), false);
    await decryptBackupFile({ input, output, passphrase: password, projectRoot: root });
    assert.equal(readFileSync(output, "utf8"), sql);
    await assert.rejects(() => decryptBackupFile({ input, output, passphrase: password, projectRoot: root }), /EEXIST/);
  } finally {
    rmSync(root, { recursive: true, force: true });
    rmSync(outside, { recursive: true, force: true });
  }
});

test("malformed encrypted input errors do not quote SQL or private file contents", async () => {
  const { decryptBackupFile } = await loadBackup();
  const root = temporary();
  const directory = temporary();
  try {
    const input = join(directory, "malformed.encrypted.json");
    writeFileSync(input, sql);
    await assert.rejects(() => decryptBackupFile({ input, output: join(directory, "output.sql"), passphrase: password, projectRoot: root }), (error) => {
      assert.doesNotMatch(error.message, /CREATE TABLE|synthetic-private-note/);
      assert.match(error.message, /加密备份/);
      return true;
    });
    assert.equal(existsSync(join(directory, "output.sql")), false);
  } finally {
    rmSync(root, { recursive: true, force: true });
    rmSync(directory, { recursive: true, force: true });
  }
});

test("Git backup preserves the current branch and staged user changes while retaining remote history", async () => {
  const { encryptSql, commitEncryptedBackup } = await loadBackup();
  const sandbox = temporary();
  const root = join(sandbox, "work");
  const remote = join(sandbox, "remote.git");
  mkdirSync(root);
  try {
    git(sandbox, "init", "--bare", remote);
    git(root, "init", "-b", "main");
    git(root, "config", "user.name", "Backup Test");
    git(root, "config", "user.email", "backup-test@example.invalid");
    git(root, "remote", "add", "origin", remote);
    writeFileSync(join(root, "user.txt"), "original\n");
    git(root, "add", "user.txt");
    git(root, "commit", "-m", "initial");
    writeFileSync(join(root, "user.txt"), "staged-user-change\n");
    git(root, "add", "user.txt");
    writeFileSync(join(root, "user.txt"), "unstaged-user-change\n");
    const before = git(root, "status", "--porcelain=v1");
    const beforeIndex = git(root, "show", ":user.txt");
    const backup = join(sandbox, "d1-test.encrypted.json");
    writeFileSync(backup, JSON.stringify(await encryptSql(sql, password)));
    const first = await commitEncryptedBackup({ projectRoot: root, backupFile: backup });
    const second = await commitEncryptedBackup({ projectRoot: root, backupFile: backup });
    assert.equal(git(root, "branch", "--show-current"), "main");
    assert.equal(git(root, "status", "--porcelain=v1"), before);
    assert.equal(git(root, "show", ":user.txt"), beforeIndex);
    assert.equal(git(root, "rev-parse", `${second}^`), first);
    assert.match(git(root, "ls-tree", "--name-only", second), /\.encrypted\.json$/);
    assert.doesNotMatch(git(root, "show", `${second}:d1-test.encrypted.json`), /synthetic-private-note|CREATE TABLE/);
    const plaintext = join(sandbox, "plain.sql");
    writeFileSync(plaintext, sql);
    await assert.rejects(() => commitEncryptedBackup({ projectRoot: root, backupFile: plaintext }), /加密/);
  } finally {
    rmSync(sandbox, { recursive: true, force: true });
  }
});
