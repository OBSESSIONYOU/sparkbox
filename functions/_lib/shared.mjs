const MAX_TEXT_LENGTH = 600;
const MAX_NOTE_LENGTH = 20000;
const MAX_TAGS = 8;
const MAX_JSON_BODY_BYTES = 240_000;
export const DEFAULT_LIMIT = 100;
export const MAX_LIMIT = 500;
const VISIBILITY_PUBLIC = "public";
const VISIBILITY_PRIVATE = "private";
import { clearAdminSessionCookie, getSessionCookie, verifyAdminSession } from "./admin-session.mjs";
import { getAdminLockMessage, verifyRateLimitedAdminToken } from "./admin-rate-limit.mjs";

const requestTokenChecks = new WeakMap();
const requestSessionChecks = new WeakMap();

export function json(data, init = {}) {
  const headers = new Headers(init.headers || undefined);
  if (!headers.has("Cache-Control")) {
    headers.set("Cache-Control", "no-store");
  }
  headers.set("X-Content-Type-Options", "nosniff");

  return Response.json(data, {
    ...init,
    headers
  });
}

export function errorJson(message, status = 400, details = undefined) {
  return json({ error: message, details }, { status });
}

export function parsePagination(request, options = {}) {
  if (!request || !request.url) {
    return { limit: DEFAULT_LIMIT, offset: 0, cursor: null };
  }

  const url = new URL(request.url);
  const maxLimit = clampInteger(options.maxLimit, MAX_LIMIT, 1, MAX_LIMIT);
  const defaultLimit = clampInteger(options.defaultLimit, DEFAULT_LIMIT, 1, maxLimit);
  const cursorValue = String(url.searchParams.get("cursor") || "").trim();
  return {
    limit: clampInteger(url.searchParams.get("limit"), defaultLimit, 1, maxLimit),
    offset: clampInteger(url.searchParams.get("offset"), 0, 0, Number.MAX_SAFE_INTEGER),
    cursor: cursorValue ? decodeListCursor(cursorValue) : null
  };
}

export function paginatedPayload(key, page, pagination) {
  const result = Array.isArray(page) ? { items: page, hasMore: false } : page || {};
  const items = Array.isArray(result.items) ? result.items : [];
  const hasMore = Boolean(result.hasMore);
  const lastItem = items[items.length - 1];
  return {
    [key]: items,
    pagination: {
      limit: pagination.limit,
      offset: pagination.offset,
      returned: items.length,
      hasMore,
      nextOffset: hasMore && !pagination.cursor ? pagination.offset + items.length : null,
      nextCursor: hasMore && lastItem ? encodeListCursor(key, lastItem) : null
    }
  };
}

export function encodeListCursor(resource, item = {}) {
  const value = {
    v: 1,
    resource: String(resource || "")
  };
  if (value.resource === "links") {
    value.favorite = item.favorite ? 1 : 0;
    value.addedAt = String(item.addedAt || item.added_at || "");
  } else if (value.resource === "notes") {
    value.favorite = item.favorite ? 1 : 0;
    value.updatedAt = String(item.updatedAt || item.updated_at || "");
    value.addedAt = String(item.addedAt || item.added_at || "");
  } else {
    throwCursorError();
  }
  value.id = String(item.id || "");
  if (!value.id) {
    throwCursorError();
  }
  return encodeBase64Url(JSON.stringify(value));
}

export function decodeListCursor(value) {
  try {
    const cursor = JSON.parse(decodeBase64Url(String(value || "")));
    if (!cursor || cursor.v !== 1 || !["links", "notes"].includes(cursor.resource)) {
      throwCursorError();
    }
    if (!Number.isInteger(cursor.favorite) || ![0, 1].includes(cursor.favorite) || !String(cursor.id || "")) {
      throwCursorError();
    }
    if (cursor.resource === "links" && typeof cursor.addedAt !== "string") {
      throwCursorError();
    }
    if (
      cursor.resource === "notes" &&
      (typeof cursor.updatedAt !== "string" || typeof cursor.addedAt !== "string")
    ) {
      throwCursorError();
    }
    return cursor;
  } catch (error) {
    if (error && error.status === 400) {
      throw error;
    }
    throwCursorError();
  }
}

function encodeBase64Url(value) {
  const bytes = new TextEncoder().encode(String(value));
  let binary = "";
  for (const byte of bytes) {
    binary += String.fromCharCode(byte);
  }
  return btoa(binary).replace(/\+/g, "-").replace(/\//g, "_").replace(/=+$/g, "");
}

function decodeBase64Url(value) {
  const normalized = String(value || "").replace(/-/g, "+").replace(/_/g, "/");
  const padded = normalized + "=".repeat((4 - (normalized.length % 4)) % 4);
  const binary = atob(padded);
  const bytes = Uint8Array.from(binary, (character) => character.charCodeAt(0));
  return new TextDecoder().decode(bytes);
}

function throwCursorError() {
  const error = new Error("Invalid pagination cursor.");
  error.status = 400;
  throw error;
}

export function normalizeUrl(value) {
  let parsed;
  try {
    parsed = new URL(String(value || "").trim());
  } catch (error) {
    throw new Error("Please enter a valid URL.");
  }

  if (parsed.protocol !== "http:" && parsed.protocol !== "https:") {
    throw new Error("Only http and https URLs are supported.");
  }

  parsed.hostname = parsed.hostname.toLowerCase();
  return parsed.href;
}

const BLOCKED_SPECIAL_HOSTS = new Set([
  "localhost",
  "metadata",
  "instance-data"
]);

export function assertPublicHttpUrl(value) {
  const normalizedUrl = normalizeUrl(value);
  const hostname = new URL(normalizedUrl).hostname
    .toLowerCase()
    .replace(/^\[(.*)\]$/, "$1")
    .replace(/\.+$/, "");

  if (
    !hostname ||
    BLOCKED_SPECIAL_HOSTS.has(hostname) ||
    hostname.endsWith(".localhost") ||
    hostname.endsWith(".local") ||
    hostname.endsWith(".internal") ||
    hostname.includes(":") ||
    isBlockedIpv4(hostname)
  ) {
    throwPrivateAddressError();
  }

  return normalizedUrl;
}

export async function cancelResponseBody(response) {
  if (response && response.body && typeof response.body.cancel === "function") {
    await response.body.cancel().catch(() => {});
  }
}

export async function mapWithConcurrency(items, concurrency, mapper) {
  const list = Array.isArray(items) ? items : [];
  if (!list.length) {
    return [];
  }
  const limit = Math.max(1, Math.min(list.length, Math.trunc(Number(concurrency)) || 5));
  const results = new Array(list.length);
  let nextIndex = 0;

  async function worker() {
    while (nextIndex < list.length) {
      const current = nextIndex;
      nextIndex += 1;
      results[current] = await mapper(list[current], current);
    }
  }

  await Promise.all(Array.from({ length: limit }, () => worker()));
  return results;
}

function isBlockedIpv4(hostname) {
  if (!/^\d{1,3}(?:\.\d{1,3}){3}$/.test(hostname)) {
    return false;
  }

  const parts = hostname.split(".").map(Number);
  if (parts.some((part) => !Number.isInteger(part) || part < 0 || part > 255)) {
    return false;
  }

  const [first, second] = parts;
  return (
    first === 0 ||
    first === 10 ||
    first === 127 ||
    (first === 169 && second === 254) ||
    (first === 172 && second >= 16 && second <= 31) ||
    (first === 192 && second === 168) ||
    (first === 100 && second >= 64 && second <= 127) ||
    (first === 100 && second === 100 && parts[2] === 100 && parts[3] === 200) ||
    (first === 168 && second === 63 && parts[2] === 129 && parts[3] === 16) ||
    (first === 192 && second === 0) ||
    (first === 198 && (second === 18 || second === 19 || second === 51)) ||
    (first === 203 && second === 0 && parts[2] === 113) ||
    first >= 224
  );
}

function throwPrivateAddressError() {
  const error = new Error("Refusing to fetch a private or loopback address.");
  error.status = 400;
  throw error;
}

export function getHost(url) {
  return new URL(url).hostname.replace(/^www\./, "");
}

export function normalizeName(value, fallback = "") {
  return String(value || fallback).trim().replace(/\s+/g, " ").slice(0, 80);
}

export function normalizeDescription(value) {
  return String(value || "").trim().replace(/\s+/g, " ").slice(0, MAX_TEXT_LENGTH);
}

export function normalizeUseCase(value) {
  return normalizeName(value).slice(0, 40);
}

export function normalizeNote(value) {
  return String(value || "")
    .replace(/\r\n?/g, "\n")
    .trim()
    .slice(0, MAX_NOTE_LENGTH);
}

export function normalizeTags(value) {
  const raw = Array.isArray(value) ? value : String(value || "").split(",");
  return Array.from(
    new Set(
      raw
        .map((tag) => normalizeName(tag))
        .filter(Boolean)
        .slice(0, MAX_TAGS)
    )
  );
}

export function normalizeVisibility(value) {
  return value === VISIBILITY_PUBLIC ? VISIBILITY_PUBLIC : VISIBILITY_PRIVATE;
}

export function optionalUrl(value) {
  const text = String(value || "").trim();
  if (!text) {
    return "";
  }

  try {
    return normalizeUrl(text);
  } catch (error) {
    return "";
  }
}

export function sanitizeLinkInput(input = {}) {
  const url = normalizeUrl(input.url);
  const title = normalizeName(input.title, getHost(url));
  const tags = normalizeTags(input.tags);
  const addedAt =
    typeof input.addedAt === "string" && input.addedAt
      ? input.addedAt
      : new Date().toISOString();

  return {
    id: normalizeName(input.id) || crypto.randomUUID(),
    title,
    url,
    host: getHost(url),
    category: normalizeName(input.category, "未分类"),
    tags,
    tagsJson: JSON.stringify(tags),
    description: normalizeDescription(input.description),
    note: normalizeNote(input.note),
    useCase: normalizeUseCase(input.useCase || input.use_case),
    imageUrl: optionalUrl(input.imageUrl),
    faviconUrl: optionalUrl(input.faviconUrl),
    addedAt,
    favorite: input.favorite ? 1 : 0,
    visibility: normalizeVisibility(input.visibility)
  };
}

export function sanitizeStandaloneNoteInput(input = {}) {
  const tags = normalizeTags(input.tags);
  const addedAt =
    typeof input.addedAt === "string" && input.addedAt
      ? input.addedAt
      : new Date().toISOString();
  const updatedAt =
    typeof input.updatedAt === "string" && input.updatedAt
      ? input.updatedAt
      : new Date().toISOString();

  return {
    id: normalizeName(input.id) || crypto.randomUUID(),
    title: normalizeName(input.title, "未命名笔记"),
    content: normalizeNote(input.content),
    category: normalizeName(input.category, "未分类"),
    useCase: normalizeUseCase(input.useCase || input.use_case),
    tags,
    tagsJson: JSON.stringify(tags),
    visibility: normalizeVisibility(input.visibility),
    favorite: input.favorite ? 1 : 0,
    addedAt,
    updatedAt
  };
}

export function rowToLink(row) {
  let tags = [];
  try {
    tags = Array.isArray(row.tags_json) ? row.tags_json : JSON.parse(row.tags_json || "[]");
  } catch (error) {
    tags = [];
  }

  return {
    id: row.id,
    title: row.title,
    url: row.url,
    host: row.host,
    category: row.category,
    tags: normalizeTags(tags),
    description: row.description || "",
    note: row.note || "",
    useCase: row.use_case || "",
    imageUrl: row.image_url || "",
    faviconUrl: row.favicon_url || "",
    addedAt: row.added_at,
    favorite: Boolean(row.favorite),
    visibility: normalizeVisibility(row.visibility),
    source: "remote"
  };
}

export function rowToStandaloneNote(row) {
  let tags = [];
  try {
    tags = Array.isArray(row.tags_json) ? row.tags_json : JSON.parse(row.tags_json || "[]");
  } catch (error) {
    tags = [];
  }

  return {
    id: row.id,
    type: "note",
    title: row.title,
    content: row.content || "",
    category: row.category,
    useCase: row.use_case || "",
    tags: normalizeTags(tags),
    visibility: normalizeVisibility(row.visibility),
    favorite: Boolean(row.favorite),
    addedAt: row.added_at,
    updatedAt: row.updated_at,
    source: "remote"
  };
}

export async function readJson(request) {
  const contentLength = Number(request && request.headers ? request.headers.get("content-length") || 0 : 0);
  if (contentLength > MAX_JSON_BODY_BYTES) {
    throwBodyTooLarge();
  }

  try {
    const text = await request.text();
    if (new TextEncoder().encode(text).length > MAX_JSON_BODY_BYTES) {
      throwBodyTooLarge();
    }
    return text ? JSON.parse(text) : {};
  } catch (error) {
    if (error && /too large/i.test(error.message || "")) {
      throw error;
    }
    throw new Error("Request body must be valid JSON.");
  }
}

function throwBodyTooLarge() {
  const error = new Error("Request body is too large.");
  error.status = 413;
  throw error;
}

export function clampInteger(value, fallback, min, max) {
  const parsed = Number.parseInt(String(value ?? ""), 10);
  if (!Number.isFinite(parsed)) {
    return fallback;
  }
  return Math.min(max, Math.max(min, parsed));
}

export function unauthorizedAdminResponse(request, message = "Admin token is missing or invalid.", status = 401) {
  const response = errorJson(message, status);
  if (getSessionCookie(request)) {
    response.headers.append("Set-Cookie", clearAdminSessionCookie());
  }
  return response;
}

export async function requireAdmin(request, env, options = {}) {
  if (!env.ADMIN_TOKEN) {
    return errorJson("Admin token is not configured.", 500);
  }

  const session = options.allowCookie && await checkRequestAdminSession(request, env);
  if (session) {
    if (["POST", "PUT", "PATCH", "DELETE"].includes(request.method)) {
      const origin = request.headers.get("Origin");
      if (!origin || origin !== new URL(request.url).origin) {
        return errorJson("Cross-origin admin writes are not allowed.", 403);
      }
    }
    return null;
  }

  const result = await checkRequestAdminToken(request, env);
  if (!result.authenticated) {
    return result.lockedUntil
      ? errorJson(getAdminLockMessage(result.lockedUntil), 429)
      : unauthorizedAdminResponse(request);
  }

  return null;
}

export async function isAdminRequest(request, env, options = {}) {
  if (options.allowCookie && await checkRequestAdminSession(request, env)) {
    return true;
  }
  return (await checkRequestAdminToken(request, env)).authenticated;
}

export function hasAdminToken(request) {
  return Boolean(getAdminToken(request) || getSessionCookie(request));
}

function getAdminToken(request) {
  if (!request || !request.headers) {
    return "";
  }

  const auth = request.headers.get("Authorization") || "";
  const bearer = auth.startsWith("Bearer ") ? auth.slice(7).trim() : "";
  const header = request.headers.get("X-Admin-Token") || "";
  return bearer || header;
}

function checkRequestAdminSession(request, env) {
  if (!request) return Promise.resolve(null);
  const cookieValue = getSessionCookie(request);
  if (!cookieValue) return Promise.resolve(null);
  const cached = requestSessionChecks.get(request);
  if (cached && cached.env === env && cached.cookieValue === cookieValue) return cached.result;
  const result = verifyAdminSession(cookieValue, env);
  requestSessionChecks.set(request, { env, cookieValue, result });
  return result;
}

function checkRequestAdminToken(request, env) {
  if (!request) return Promise.resolve({ authenticated: false, lockedUntil: null });
  const providedToken = getAdminToken(request);
  if (!providedToken) return Promise.resolve({ authenticated: false, lockedUntil: null });
  const cached = requestTokenChecks.get(request);
  if (cached && cached.env === env) return cached.result;
  const result = verifyRateLimitedAdminToken(request, env, providedToken);
  requestTokenChecks.set(request, { env, result });
  return result;
}

export function requireConfiguredAdmin(env) {
  if (!env.ADMIN_TOKEN) {
    return errorJson("Admin token is not configured.", 500);
  }

  return null;
}
