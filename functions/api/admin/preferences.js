import { errorJson, json, normalizeUrl, readJson, requireAdmin } from "../../_lib/shared.mjs";

const SELECT_PREFERENCES = "SELECT reading_list_json, saved_filter_views_json, version, updated_at FROM admin_preferences WHERE id = 1";
const VIEW_SORTS = new Set(["favorite", "newest", "opens", "title", "category"]);

export async function onRequestGet({ request, env }) {
  const authError = await requireAdmin(request, env, { allowCookie: true });
  if (authError) return authError;
  try {
    return json(await readPreferences(env));
  } catch {
    return errorJson("Cloud preferences are unavailable. Check database migrations.", 503);
  }
}

export async function onRequestPatch({ request, env }) {
  const authError = await requireAdmin(request, env, { allowCookie: true });
  if (authError) return authError;
  // Also reject an explicitly foreign Origin on token-authenticated browser writes.
  const origin = request.headers.get("Origin");
  if (origin && origin !== new URL(request.url).origin) {
    return errorJson("Cross-origin admin writes are not allowed.", 403);
  }
  try {
    const input = await readJson(request);
    if (!Number.isSafeInteger(input?.version) || input.version < 0) invalid("A non-negative preference version is required.");
    const patch = sanitizePatch(input.preferences);
    const row = await env.DB.prepare(`
      UPDATE admin_preferences SET
        reading_list_json = COALESCE(?, reading_list_json),
        saved_filter_views_json = COALESCE(?, saved_filter_views_json),
        version = version + 1, updated_at = ?
      WHERE id = 1 AND version = ?
      RETURNING reading_list_json, saved_filter_views_json, version, updated_at
    `).bind(patch.readingList, patch.savedFilterViews, new Date().toISOString(), input.version).first();
    if (!row) {
      return json({ error: "Preferences changed on another device. Reload and merge before retrying.", ...await readPreferences(env) }, { status: 409 });
    }
    return json(toPayload(row));
  } catch (error) {
    if (error?.status === 400 || error?.status === 413) return errorJson(error.message, error.status);
    if (error?.message === "Request body must be valid JSON.") return errorJson(error.message, 400);
    return errorJson("Cloud preferences are unavailable. Check database migrations.", 503);
  }
}

async function readPreferences(env) {
  return toPayload(await env.DB.prepare(SELECT_PREFERENCES).first());
}

function toPayload(row) {
  return {
    preferences: {
      readingList: row ? JSON.parse(row.reading_list_json) : [],
      savedFilterViews: row ? JSON.parse(row.saved_filter_views_json) : []
    },
    version: row?.version || 0,
    updatedAt: row?.updated_at || null
  };
}

function sanitizePatch(value) {
  if (!value || typeof value !== "object" || Array.isArray(value)) invalid("Preferences must be an object.");
  const keys = Object.keys(value);
  if (!keys.length || keys.some((key) => !["readingList", "savedFilterViews"].includes(key))) invalid("Choose readingList or savedFilterViews to update.");
  return {
    readingList: Object.hasOwn(value, "readingList") ? JSON.stringify(normalizeReadingList(value.readingList)) : null,
    savedFilterViews: Object.hasOwn(value, "savedFilterViews") ? JSON.stringify(normalizeViews(value.savedFilterViews)) : null
  };
}

function normalizeReadingList(value) {
  if (!Array.isArray(value) || value.length > 5000) invalid("Reading list must contain at most 5000 URLs.");
  return [...new Set(value.map((entry) => {
    if (typeof entry !== "string" || entry.length > 4000) invalid("Reading list URLs must be strings under 4000 characters.");
    try {
      return normalizeUrl(entry);
    } catch {
      invalid("Reading list URLs must use http or https.");
    }
  }))];
}

function normalizeViews(value) {
  if (!Array.isArray(value) || value.length > 20) invalid("Save at most 20 filter views.");
  const ids = new Set();
  return value.map((view) => {
    if (!view || typeof view !== "object" || Array.isArray(view)) invalid("Each filter view must be an object.");
    const id = text(view.id, 80);
    const name = text(view.name, 40);
    if (!id || !name || ids.has(id)) invalid("Filter views need unique IDs and non-empty names.");
    ids.add(id);
    const sort = text(view.sort || "favorite", 20);
    const visibilityFilter = text(view.visibilityFilter || "all", 10);
    if (!VIEW_SORTS.has(sort) || !["all", "public", "private"].includes(visibilityFilter)) invalid("Invalid filter view options.");
    const savedAt = text(view.savedAt || "", 40);
    if (savedAt && !Number.isFinite(Date.parse(savedAt))) invalid("Invalid filter view date.");
    return { id, name, query: text(view.query || "", 600), category: text(view.category || "", 80), tag: text(view.tag || "", 80), sort, useCase: text(view.useCase || "", 40), visibilityFilter, savedAt };
  });
}

function text(value, maxLength) {
  if (typeof value !== "string" || value.length > maxLength) invalid("Invalid filter view text.");
  return value.trim();
}

function invalid(message) {
  const error = new Error(message);
  error.status = 400;
  throw error;
}
