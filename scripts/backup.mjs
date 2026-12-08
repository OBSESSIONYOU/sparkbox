import { createCipheriv, createDecipheriv, createHash, pbkdf2, randomBytes, randomUUID } from "node:crypto";
import { execFile, execFileSync } from "node:child_process";
import { closeSync, existsSync, mkdirSync, mkdtempSync, openSync, readFileSync, realpathSync, rmSync, statSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { basename, dirname, isAbsolute, join, relative, resolve, sep } from "node:path";
import { fileURLToPath } from "node:url";
import { promisify } from "node:util";

const deriveKey = promisify(pbkdf2);
const PROJECT_ROOT = resolve(dirname(fileURLToPath(import.meta.url)), "..");
const FORMAT = "obsession-sparkbox-d1-backup-encrypted.v1";
const DEFAULT_DATABASE_NAME = "sparkbox-db";
const DATABASE_NAME_PATTERN = /^[A-Za-z0-9][A-Za-z0-9_-]{0,63}$/;
const ITERATIONS = 310000;
const MAX_SQL_BYTES = 64 * 1024 * 1024;
const PASSWORD_ERROR = "口令不正确或文件已损坏";

export function resolveWranglerConfig(projectRoot = PROJECT_ROOT) {
  for (const name of ["wrangler.local.jsonc", "wrangler.local.json", "wrangler.jsonc", "wrangler.json"]) {
    const file = join(projectRoot, name);
    if (existsSync(file)) return file;
  }
  return null;
}

export function resolveDatabaseName(projectRoot = PROJECT_ROOT) {
  const envName = String(process.env.SPARKBOX_D1_DATABASE || "").trim();
  if (envName && DATABASE_NAME_PATTERN.test(envName)) {
    return envName;
  }
  for (const name of ["wrangler.local.jsonc", "wrangler.local.json", "wrangler.jsonc", "wrangler.json"]) {
    const file = join(projectRoot, name);
    if (!existsSync(file)) continue;
    try {
      const source = readFileSync(file, "utf8");
      const match = source.match(/"database_name"\s*:\s*"([^"]+)"/);
      if (match && DATABASE_NAME_PATTERN.test(match[1])) return match[1];
    } catch { /* Fall back to the next config or default database name. */ }
  }
  return DEFAULT_DATABASE_NAME;
}

function passwordRequired(passphrase, creating = false) {
  if (typeof passphrase !== "string" || !passphrase || (creating && passphrase.length < 12)) {
    throw new Error(creating ? "备份口令至少需要 12 个字符。" : "需要备份口令。");
  }
}

function header(envelope) {
  return { format: envelope.format, database: envelope.database, encryptedAt: envelope.encryptedAt,
    kdf: envelope.kdf, cipher: envelope.cipher, iv: envelope.iv };
}

function decodeBase64(value, length) {
  if (typeof value !== "string" || !/^[A-Za-z0-9+/]*={0,2}$/.test(value)) throw new Error(PASSWORD_ERROR);
  const bytes = Buffer.from(value, "base64");
  if (bytes.toString("base64") !== value || (length !== undefined && bytes.length !== length)) throw new Error(PASSWORD_ERROR);
  return bytes;
}

function validateEnvelope(envelope) {
  if (!envelope || envelope.format !== FORMAT ||
      typeof envelope.database !== "string" || !DATABASE_NAME_PATTERN.test(envelope.database) ||
      envelope.cipher !== "AES-256-GCM" || envelope.kdf?.name !== "PBKDF2" ||
      envelope.kdf.hash !== "SHA-256" || envelope.kdf.iterations !== ITERATIONS ||
      typeof envelope.encryptedAt !== "string") throw new Error("需要有效的加密 D1 备份文件。");
  decodeBase64(envelope.kdf.salt, 16);
  decodeBase64(envelope.iv, 12);
  const data = decodeBase64(envelope.ciphertext);
  if (data.length < 17 || data.length > MAX_SQL_BYTES + 16) throw new Error("加密备份大小无效。");
  return data;
}

export async function encryptSql(sql, passphrase, databaseName = DEFAULT_DATABASE_NAME) {
  passwordRequired(passphrase, true);
  if (typeof databaseName !== "string" || !DATABASE_NAME_PATTERN.test(databaseName)) {
    throw new Error("无效的 D1 数据库名称。");
  }
  const bytes = Buffer.from(sql, "utf8");
  if (!bytes.length || bytes.length > MAX_SQL_BYTES) throw new Error("SQL 备份为空或超过 64 MiB。");
  const envelope = {
    format: FORMAT, database: databaseName, encryptedAt: new Date().toISOString(),
    kdf: { name: "PBKDF2", hash: "SHA-256", iterations: ITERATIONS, salt: randomBytes(16).toString("base64") },
    cipher: "AES-256-GCM", iv: randomBytes(12).toString("base64")
  };
  const key = await deriveKey(passphrase, Buffer.from(envelope.kdf.salt, "base64"), ITERATIONS, 32, "sha256");
  try {
    const cipher = createCipheriv("aes-256-gcm", key, Buffer.from(envelope.iv, "base64"));
    cipher.setAAD(Buffer.from(JSON.stringify(header(envelope))));
    envelope.ciphertext = Buffer.concat([cipher.update(bytes), cipher.final(), cipher.getAuthTag()]).toString("base64");
    return envelope;
  } finally { key.fill(0); bytes.fill(0); }
}

export async function decryptSql(envelope, passphrase) {
  passwordRequired(passphrase);
  let key;
  try {
    const data = validateEnvelope(envelope);
    key = await deriveKey(passphrase, Buffer.from(envelope.kdf.salt, "base64"), ITERATIONS, 32, "sha256");
    const decipher = createDecipheriv("aes-256-gcm", key, Buffer.from(envelope.iv, "base64"));
    decipher.setAAD(Buffer.from(JSON.stringify(header(envelope))));
    decipher.setAuthTag(data.subarray(-16));
    return Buffer.concat([decipher.update(data.subarray(0, -16)), decipher.final()]).toString("utf8");
  } catch { throw new Error(PASSWORD_ERROR); }
  finally { key?.fill(0); }
}

function childEnvironment(extra = {}) {
  const environment = { ...process.env, ...extra };
  delete environment.SPARKBOX_BACKUP_PASSWORD;
  return environment;
}

async function runExport(output, projectRoot, databaseName = resolveDatabaseName(projectRoot)) {
  const args = ["--yes", "wrangler@4", "d1", "export", databaseName, "--remote", "-y", "--output", output];
  const configFile = resolveWranglerConfig(projectRoot);
  if (configFile && basename(configFile).startsWith("wrangler.local.")) {
    args.push("--config", configFile);
  }
  let command = "npx";
  if (process.platform === "win32") {
    const candidates = [process.env.npm_execpath && join(dirname(process.env.npm_execpath), "npx-cli.js"),
      join(dirname(process.execPath), "node_modules", "npm", "bin", "npx-cli.js")].filter(Boolean);
    if (!candidates.some(existsSync)) {
      try {
        const launcher = execFileSync("where.exe", ["npx.cmd"], { encoding: "utf8", windowsHide: true }).split(/\r?\n/).find(Boolean);
        if (launcher) candidates.push(join(dirname(launcher), "node_modules", "npm", "bin", "npx-cli.js"));
      } catch { /* The error below explains the required runtime. */ }
    }
    const cli = candidates.find(existsSync);
    if (!cli) throw new Error("找不到 npm/npx，请先安装 Node.js 与 npm。");
    command = process.execPath;
    args.unshift(cli);
  }
  await new Promise((done, reject) => {
    execFile(command, args, { cwd: projectRoot, env: childEnvironment(), windowsHide: true, timeout: 180000, maxBuffer: 1024 * 1024 }, (error) => {
      if (error) reject(new Error("D1 导出失败，请检查 Wrangler 登录、令牌权限和网络；临时 SQL 将被清理。"));
      else done();
    });
  });
}

function writeExclusive(file, data) {
  let descriptor;
  try { descriptor = openSync(file, "wx", 0o600); writeFileSync(descriptor, data); }
  catch (error) {
    if (descriptor !== undefined) { closeSync(descriptor); descriptor = undefined; rmSync(file, { force: true }); }
    throw error;
  } finally { if (descriptor !== undefined) closeSync(descriptor); }
}

export async function exportEncryptedBackup({ projectRoot = PROJECT_ROOT, passphrase, exportSql, databaseName } = {}) {
  passwordRequired(passphrase, true);
  const resolvedDatabase = databaseName || resolveDatabaseName(projectRoot);
  const temporaryRoot = mkdtempSync(join(tmpdir(), "sparkbox-d1-"));
  const cleanup = () => rmSync(temporaryRoot, { recursive: true, force: true });
  process.once("exit", cleanup);
  try {
    if (isInsideProject(realpathSync(projectRoot), realpathSync(temporaryRoot))) {
      throw new Error("系统临时目录位于项目目录内，请先修正 TEMP/TMP 环境设置。");
    }
    const output = join(temporaryRoot, "database.sql");
    await (exportSql ? exportSql(output, resolvedDatabase) : runExport(output, projectRoot, resolvedDatabase));
    if (!statSync(output).size || statSync(output).size > MAX_SQL_BYTES) throw new Error("SQL 备份为空或超过 64 MiB。");
    const envelope = await encryptSql(readFileSync(output, "utf8"), passphrase, resolvedDatabase);
    const backupDirectory = join(projectRoot, "backups");
    mkdirSync(backupDirectory, { recursive: true });
    const name = `d1-${new Date().toISOString().replaceAll(":", "-")}-${randomUUID().slice(0, 8)}.encrypted.json`;
    const destination = join(backupDirectory, name);
    writeExclusive(destination, JSON.stringify(envelope, null, 2) + "\n");
    return destination;
  } finally { process.removeListener("exit", cleanup); cleanup(); }
}

function loadEnvelope(input) {
  if (statSync(input).size > MAX_SQL_BYTES * 1.5) throw new Error("加密备份文件过大。");
  let envelope;
  try { envelope = JSON.parse(readFileSync(input, "utf8")); }
  catch { throw new Error("无法读取有效的加密备份文件。"); }
  validateEnvelope(envelope);
  return envelope;
}

export async function verifyBackupRestore({ input, passphrase }) {
  const sql = await decryptSql(loadEnvelope(input), passphrase);
  const { DatabaseSync, constants } = await import("node:sqlite");
  const database = new DatabaseSync(":memory:");
  try {
    database.exec("PRAGMA temp_store = MEMORY");
    // An isolated check must never attach or create a database file from SQL.
    database.setAuthorizer((action, name) => {
      if ([constants.SQLITE_ATTACH, constants.SQLITE_DETACH].includes(action) ||
          (action === constants.SQLITE_PRAGMA && ["temp_store", "temp_store_directory", "data_store_directory", "writable_schema", "journal_mode"].includes(name?.toLowerCase()))) {
        return constants.SQLITE_DENY;
      }
      return constants.SQLITE_OK;
    });
    database.exec(sql);
    const integrity = database.prepare("PRAGMA integrity_check").all();
    if (integrity.length !== 1 || integrity[0].integrity_check !== "ok") throw new Error();
    if (database.prepare("PRAGMA foreign_key_check").all().length) throw new Error();
    const tables = database.prepare("SELECT name FROM sqlite_master WHERE type = 'table' AND name NOT LIKE 'sqlite_%' ORDER BY name").all();
    if (!tables.length) throw new Error();
    const counts = Object.fromEntries(tables.map(({ name }) => [name, database.prepare(`SELECT COUNT(*) AS count FROM "${name.replaceAll('"', '""')}"`).get().count]));
    return { restoredTo: "isolated in-memory SQLite", integrity: "ok", foreignKeyViolations: 0,
      sqlSha256: createHash("sha256").update(sql).digest("hex"), tables: counts };
  } catch {
    // SQLite errors can quote private SQL or data. Only emit a fixed message.
    throw new Error("备份的隔离内存 SQLite 恢复校验失败，未写出明文数据库。");
  } finally { database.close(); }
}

function isInsideProject(root, destination) {
  const within = relative(root, destination);
  return !within || (within !== ".." && !within.startsWith(`..${sep}`) && !isAbsolute(within));
}

export async function decryptBackupFile({ input, output, passphrase, projectRoot = PROJECT_ROOT }) {
  const root = realpathSync(projectRoot);
  const destination = join(realpathSync(dirname(resolve(output))), basename(output));
  if (isInsideProject(root, destination)) throw new Error("请把解密 SQL 保存到项目目录外，例如系统临时目录。");
  const sql = await decryptSql(loadEnvelope(input), passphrase);
  writeExclusive(destination, sql);
  return destination;
}

export async function commitEncryptedBackup({ projectRoot = PROJECT_ROOT, backupFile, remote = process.env.SPARKBOX_BACKUP_REMOTE || "origin", branch = "d1-backups" }) {
  if (!basename(backupFile).endsWith(".encrypted.json")) throw new Error("Git 只接收加密备份，禁止提交 SQL。");
  loadEnvelope(backupFile);
  const git = (args, input, extra = {}) => {
    try {
      return execFileSync("git", args, { cwd: projectRoot, env: childEnvironment(extra), input,
        encoding: "utf8", windowsHide: true, timeout: 60000, stdio: ["pipe", "pipe", "pipe"] }).trim();
    } catch { throw new Error("Git 备份操作失败，请检查远程权限、网络或是否有并发推送；本地加密备份仍保留。"); }
  };
  const reference = `refs/heads/${branch}`;
  git(["check-ref-format", reference]);
  const previous = git(["ls-remote", "--heads", remote, reference]).split(/\s+/)[0];
  if (previous) git(["fetch", "--no-write-fetch-head", "--no-tags", remote, reference]);
  const blob = git(["hash-object", "-w", "--stdin"], readFileSync(backupFile));
  const tree = git(["mktree"], `100644 blob ${blob}\t${basename(backupFile)}\n`);
  const args = ["commit-tree", tree];
  if (previous) args.push("-p", previous);
  args.push("-m", `chore: encrypted D1 backup ${new Date().toISOString()}`);
  const identity = { GIT_AUTHOR_NAME: "SparkBox Backup", GIT_AUTHOR_EMAIL: "backup@example.invalid",
    GIT_COMMITTER_NAME: "SparkBox Backup", GIT_COMMITTER_EMAIL: "backup@example.invalid" };
  const commit = git(args, undefined, identity);
  // Plumbing leaves HEAD, the worktree and index untouched. Non-forced push rejects races.
  git(["push", "--quiet", remote, `${commit}:${reference}`]);
  return commit;
}

async function hiddenInput(label) {
  if (!process.stdin.isTTY || !process.stdout.isTTY || !process.stdin.setRawMode) {
    throw new Error("无人值守备份需要 SPARKBOX_BACKUP_PASSWORD 环境变量；不要把口令写进命令参数。");
  }
  process.stderr.write(label);
  return new Promise((done, reject) => {
    let value = "";
    const finish = (error) => {
      process.stdin.setRawMode(false); process.stdin.pause(); process.stdin.removeListener("data", onData);
      process.stderr.write("\n");
      if (error) reject(error); else done(value);
    };
    const onData = (chunk) => {
      for (const character of chunk.toString("utf8")) {
        if (character === "\r" || character === "\n") { finish(); return; }
        if (character === "\u0003") { finish(new Error("已取消备份。")); return; }
        if (character === "\u007f" || character === "\b") value = value.slice(0, -1);
        else if (character >= " ") value += character;
      }
    };
    process.stdin.setRawMode(true); process.stdin.resume(); process.stdin.on("data", onData);
  });
}

async function getPassphrase(creating) {
  if (process.env.SPARKBOX_BACKUP_PASSWORD) return process.env.SPARKBOX_BACKUP_PASSWORD;
  const passphrase = await hiddenInput("备份口令（不回显）：");
  if (creating && passphrase !== await hiddenInput("再次输入口令（不回显）：")) throw new Error("两次口令不同，未导出数据库。");
  return passphrase;
}

async function main() {
  const args = process.argv.slice(2);
  const action = args.shift() || "export";
  if (!["export", "push", "decrypt", "verify", "restore-check"].includes(action)) throw new Error("用法：backup.mjs [export|push|decrypt|verify|restore-check] [--input 文件] [--output 项目外SQL路径]");
  const options = {};
  while (args.length) {
    const key = args.shift();
    if (!["--input", "--output"].includes(key) || !args.length || options[key]) throw new Error("只支持 --input/--output；口令必须通过环境变量或安全交互输入。");
    options[key] = args.shift();
  }
  if (["decrypt", "verify", "restore-check"].includes(action) && !options["--input"]) throw new Error("需要 --input 加密备份文件。");
  if (action === "decrypt" && !options["--output"]) throw new Error("解密需要 --output 项目目录外的 SQL 路径。");
  const passphrase = await getPassphrase(action === "export" || action === "push");
  if (action === "decrypt") {
    const output = await decryptBackupFile({ input: options["--input"], output: options["--output"], passphrase });
    console.log(`[backup] 已解密到 ${output}；恢复前确认目标库，完成后删除此明文文件。`);
  } else if (action === "verify") {
    await decryptSql(loadEnvelope(options["--input"]), passphrase);
    console.log("[backup] 口令与备份完整性校验通过，未写出明文 SQL。");
  } else if (action === "restore-check") {
    const restored = await verifyBackupRestore({ input: options["--input"], passphrase });
    console.log(`[backup] 隔离恢复校验通过：${JSON.stringify(restored)}`);
  } else {
    if (options["--input"] || options["--output"]) throw new Error("export/push 不接收输入或输出路径参数。");
    const backupFile = await exportEncryptedBackup({ passphrase });
    console.log(`[backup] 已生成加密备份：${backupFile}`);
    if (action === "push") {
      await commitEncryptedBackup({ backupFile });
      console.log("[backup] 加密备份已推送到 d1-backups，工作区与当前分支保持原状。");
    }
  }
}

if (process.argv[1] && resolve(process.argv[1]) === fileURLToPath(import.meta.url)) {
  main().catch((error) => { console.error(`[backup] ${error.message}`); process.exitCode = 1; });
}
