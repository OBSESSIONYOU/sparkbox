import { verifyAdminToken } from "./admin-session.mjs";

const MAX_FAILED_ATTEMPTS = 5;
const LOCK_WINDOW_MS = 10 * 60 * 1000;

function getClientIp(request) {
  return request?.headers?.get("CF-Connecting-IP") || "";
}

async function getLoginLock(env, ip, now) {
  if (!env?.DB || !ip) return null;
  try {
    const row = await env.DB.prepare("SELECT locked_until FROM login_attempts WHERE ip = ?").bind(ip).first();
    return Number(row?.locked_until) > now ? Number(row.locked_until) : null;
  } catch {
    // Keep existing deployments usable before migration 0009 is applied.
    return null;
  }
}

async function recordLoginFailure(env, ip, now) {
  if (!env?.DB || !ip) return;
  try {
    // One atomic UPSERT: simultaneous failures cannot overwrite each other's count.
    await env.DB.prepare(`
      INSERT INTO login_attempts (ip, fail_count, last_failed_at, locked_until)
      VALUES (?, 1, ?, 0)
      ON CONFLICT(ip) DO UPDATE SET
        fail_count = CASE WHEN excluded.last_failed_at - login_attempts.last_failed_at <= ?
          THEN login_attempts.fail_count + 1 ELSE 1 END,
        locked_until = CASE WHEN excluded.last_failed_at - login_attempts.last_failed_at <= ?
          AND login_attempts.fail_count + 1 >= ? THEN excluded.last_failed_at + ? ELSE 0 END,
        last_failed_at = excluded.last_failed_at
    `).bind(ip, now, LOCK_WINDOW_MS, LOCK_WINDOW_MS, MAX_FAILED_ATTEMPTS, LOCK_WINDOW_MS).run();
  } catch {
    // Match the existing login endpoint's fallback when D1 is unavailable.
  }
}

async function clearLoginFailures(env, ip) {
  if (!env?.DB || !ip) return;
  try {
    await env.DB.prepare("DELETE FROM login_attempts WHERE ip = ?").bind(ip).run();
  } catch {
    // A storage outage must not prevent a valid credential from authenticating.
  }
}

export async function verifyRateLimitedAdminToken(request, env, providedToken) {
  if (!env?.ADMIN_TOKEN) return { authenticated: false, lockedUntil: null };
  const now = Date.now();
  const ip = getClientIp(request);
  const lockedUntil = await getLoginLock(env, ip, now);
  if (lockedUntil) return { authenticated: false, lockedUntil };
  const authenticated = await verifyAdminToken(String(providedToken), String(env.ADMIN_TOKEN));
  if (authenticated) {
    await clearLoginFailures(env, ip);
  } else {
    await recordLoginFailure(env, ip, now);
  }
  return { authenticated, lockedUntil: null };
}

export function getAdminLockMessage(lockedUntil) {
  const minutes = Math.max(1, Math.ceil((lockedUntil - Date.now()) / 60_000));
  return "失败次数过多，请约 " + minutes + " 分钟后再试。";
}
