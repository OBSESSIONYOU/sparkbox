export const SESSION_COOKIE_NAME = "sparkbox_admin.v1";
export const ADMIN_SESSION_TTL_SECONDS = 30 * 24 * 60 * 60;
export const ADMIN_SESSION_TRANSIENT_TTL_SECONDS = 24 * 60 * 60;
const SESSION_FORMAT = "v1";

function getNow(now) {
  return Number.isFinite(Number(now)) ? Number(now) : Date.now();
}

function toBase64Url(bytes) {
  let binary = "";
  for (const byte of new Uint8Array(bytes)) {
    binary += String.fromCharCode(byte);
  }
  return btoa(binary).replace(/\+/g, "-").replace(/\//g, "_").replace(/=+$/g, "");
}

function fromBase64Url(value) {
  const normalized = String(value || "").replace(/-/g, "+").replace(/_/g, "/");
  const padded = normalized + "=".repeat((4 - (normalized.length % 4)) % 4);
  const binary = atob(padded);
  return Uint8Array.from(binary, (character) => character.charCodeAt(0));
}

async function sha256Bytes(bytes) {
  return new Uint8Array(await crypto.subtle.digest("SHA-256", bytes));
}

async function signMaterial(material, keyMaterial) {
  const key = await crypto.subtle.importKey(
    "raw",
    new TextEncoder().encode(String(keyMaterial || "")),
    { name: "HMAC", hash: "SHA-256" },
    false,
    ["sign"]
  );
  return new Uint8Array(await crypto.subtle.sign("HMAC", key, new TextEncoder().encode(material)));
}

function constantTimeEqual(left, right) {
  if (!left || !right || left.length !== right.length) {
    return false;
  }
  let difference = 0;
  for (let index = 0; index < left.length; index += 1) {
    difference |= left[index] ^ right[index];
  }
  return difference === 0;
}

function getSessionKey(env) {
  return String(env.SESSION_SECRET || env.ADMIN_TOKEN || "");
}

export async function verifyAdminToken(provided, expected) {
  if (!provided || !expected) {
    return false;
  }

  const [providedDigest, expectedDigest] = await Promise.all([
    sha256Bytes(new TextEncoder().encode(String(provided))),
    sha256Bytes(new TextEncoder().encode(String(expected)))
  ]);
  return constantTimeEqual(providedDigest, expectedDigest);
}

export async function createAdminSession(token, env, rememberDevice = false, now = Date.now()) {
  const issuedAt = getNow(now);
  const ttlSeconds = rememberDevice ? ADMIN_SESSION_TTL_SECONDS : ADMIN_SESSION_TRANSIENT_TTL_SECONDS;
  const expiresAt = issuedAt + ttlSeconds * 1000;
  const sessionId = toBase64Url(crypto.getRandomValues(new Uint8Array(16)));
  const material = [SESSION_FORMAT, sessionId, String(issuedAt), String(expiresAt)].join(".");
  const signature = toBase64Url(await signMaterial(material, getSessionKey(env)));
  const value = material + "." + signature;
  const attributes = [
    SESSION_COOKIE_NAME + "=" + value,
    "HttpOnly",
    "Secure",
    "SameSite=Lax",
    "Path=/"
  ];
  if (rememberDevice) {
    attributes.push("Max-Age=" + ADMIN_SESSION_TTL_SECONDS);
  }
  return { value, sid: sessionId, header: attributes.join("; "), expiresAt };
}

export async function verifyAdminSession(cookieValue, env, now = Date.now()) {
  const parts = String(cookieValue || "").split(".");
  if (parts.length !== 5 || parts[0] !== SESSION_FORMAT) {
    return null;
  }

  const sessionId = parts[1];
  const issuedAt = Number(parts[2]);
  const expiresAt = Number(parts[3]);
  if (
    !/^[A-Za-z0-9_-]{16,}$/.test(sessionId) ||
    !Number.isFinite(issuedAt) ||
    !Number.isFinite(expiresAt) ||
    issuedAt > expiresAt ||
    expiresAt <= getNow(now)
  ) {
    return null;
  }

  try {
    const expected = await signMaterial(parts.slice(0, 4).join("."), getSessionKey(env));
    const provided = fromBase64Url(parts[4]);
    return constantTimeEqual(expected, provided) ? { sid: sessionId, issuedAt, expiresAt } : null;
  } catch (error) {
    return null;
  }
}

export function getSessionCookie(request) {
  const header = request && request.headers ? request.headers.get("Cookie") || "" : "";
  const entry = header.split(";").map((part) => part.trim()).find((part) => part.startsWith(SESSION_COOKIE_NAME + "="));
  return entry ? entry.slice(SESSION_COOKIE_NAME.length + 1) : "";
}

export function clearAdminSessionCookie() {
  return SESSION_COOKIE_NAME + "=; HttpOnly; Secure; SameSite=Lax; Path=/; Max-Age=0";
}
