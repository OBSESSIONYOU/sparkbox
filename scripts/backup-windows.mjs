import { createHash } from "node:crypto";
import { execFileSync } from "node:child_process";
import { appendFileSync, mkdirSync, readFileSync, writeFileSync } from "node:fs";
import { dirname, join, resolve } from "node:path";
import { fileURLToPath } from "node:url";
import { exportEncryptedBackup, verifyBackupRestore } from "./backup.mjs";

const projectRoot = resolve(dirname(fileURLToPath(import.meta.url)), "..");
const statusDirectory = join(projectRoot, "backups", "task-status");

async function main() {
  if (process.platform !== "win32") throw new Error("Windows 用户计划备份需要 Windows DPAPI。");
  const args = process.argv.slice(2);
  if (args.length !== 2 || args[0] !== "--key-file") throw new Error("用法：backup-windows.mjs --key-file DPAPI文件");
  const keyFile = resolve(args[1]);
  mkdirSync(statusDirectory, { recursive: true });
  const startedAt = new Date().toISOString();
  let stage = "unlock", passphrase;
  try {
    const unlock = "$ErrorActionPreference = 'Stop'; Add-Type -AssemblyName System.Security; $protected = [IO.File]::ReadAllBytes($env:SPARKBOX_BACKUP_KEY_FILE); $bytes = [Security.Cryptography.ProtectedData]::Unprotect($protected, $null, [Security.Cryptography.DataProtectionScope]::CurrentUser); try { [Console]::Write([Text.Encoding]::UTF8.GetString($bytes)); } finally { [Array]::Clear($bytes, 0, $bytes.Length); }";
    const environment = { ...process.env, SPARKBOX_BACKUP_KEY_FILE: keyFile };
    delete environment.SPARKBOX_BACKUP_PASSWORD;
    passphrase = execFileSync("powershell.exe", ["-NoProfile", "-NonInteractive", "-Command", unlock], {
      encoding: "utf8", env: environment, windowsHide: true, timeout: 30000, maxBuffer: 4096,
      stdio: ["ignore", "pipe", "pipe"]
    });
    stage = "export";
    const backup = await exportEncryptedBackup({ projectRoot, passphrase });
    stage = "restore";
    const restored = await verifyBackupRestore({ input: backup, passphrase });
    const result = { startedAt, completedAt: new Date().toISOString(), success: true, backup,
      archiveSha256: createHash("sha256").update(readFileSync(backup)).digest("hex"), ...restored };
    stage = "receipt";
    writeFileSync(join(statusDirectory, "latest-success.json"), JSON.stringify(result, null, 2) + "\n");
    appendFileSync(join(statusDirectory, "runs.jsonl"), JSON.stringify(result) + "\n");
    console.log(JSON.stringify(result));
  } catch {
    const result = { startedAt, completedAt: new Date().toISOString(), success: false, stage,
      error: "计划备份失败；检查当前用户的 DPAPI、Wrangler 登录、网络、Node 版本和磁盘空间。" };
    appendFileSync(join(statusDirectory, "runs.jsonl"), JSON.stringify(result) + "\n");
    console.error(JSON.stringify(result));
    process.exitCode = 1;
  } finally { passphrase = undefined; }
}

main().catch(() => { console.error("[backup] 无法启动 Windows 计划备份，检查参数与日志目录权限。"); process.exitCode = 1; });
