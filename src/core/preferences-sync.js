import { canonicalUrlKey } from "./url-key.js";

const MAX_READING_LIST_ITEMS = 5000;
const MAX_SAVED_FILTER_VIEWS = 20;
const MAX_JSON_BODY_BYTES = 240_000;

export function normalizePreferences(value = {}) {
  value = value && typeof value === "object" ? value : {};
  const readingList = [...new Set((Array.isArray(value.readingList) ? value.readingList : []).flatMap((url) => {
    if (typeof url !== "string" || url.length > 4000) return [];
    const key = canonicalUrlKey(url);
    return key ? [key] : [];
  }))];
  const views = new Map();
  const ids = new Set();
  const text = (value, limit) => String(value || "").slice(0, limit).trim();
  for (const view of Array.isArray(value.savedFilterViews) ? value.savedFilterViews : []) {
    if (!view || !view.id || !view.name) continue;
    const id = text(view.id, 80);
    const name = text(view.name, 40);
    if (!id || !name || ids.has(id)) continue;
    ids.add(id);
    const sort = ["favorite", "newest", "opens", "title", "category"].includes(view.sort) ? view.sort : "favorite";
    const visibilityFilter = ["all", "public", "private"].includes(view.visibilityFilter) ? view.visibilityFilter : "all";
    const savedAt = typeof view.savedAt === "string" && Number.isFinite(Date.parse(view.savedAt)) ? text(view.savedAt, 40) : "";
    views.set(id, { id, name, query: text(view.query, 600), category: text(view.category, 80), tag: text(view.tag, 80), sort, useCase: text(view.useCase, 40), visibilityFilter, savedAt });
  }
  return { readingList, savedFilterViews: [...views.values()] };
}

function same(left, right) { return JSON.stringify(left) === JSON.stringify(right); }

function assertSyncCapacity(preferences, version) {
  let message = "";
  let status = 400;
  if (preferences.readingList.length > MAX_READING_LIST_ITEMS) {
    message = "稍后读超过云端同步上限（" + MAX_READING_LIST_ITEMS + " 个网址）";
  } else if (preferences.savedFilterViews.length > MAX_SAVED_FILTER_VIEWS) {
    message = "常用视图超过云端同步上限（" + MAX_SAVED_FILTER_VIEWS + " 个）";
  } else if (new TextEncoder().encode(JSON.stringify({ version, preferences })).length > MAX_JSON_BODY_BYTES) {
    message = "稍后读和常用视图超过云端同步容量（" + MAX_JSON_BODY_BYTES + " 字节）";
    status = 413;
  }
  if (message) throw Object.assign(new Error(message + "；完整内容已保存在本机，请删减后重试。"), { status, capacity: true });
}

function snapshot(response) {
  if (!response || !Number.isInteger(response.version) || response.version < 0 || !response.preferences || !Array.isArray(response.preferences.readingList) || !Array.isArray(response.preferences.savedFilterViews)) {
    throw new Error("云端偏好返回格式不正确");
  }
  return normalizePreferences(response.preferences);
}

export function mergePreferences(base, local, remote) {
  base = normalizePreferences(base);
  local = normalizePreferences(local);
  remote = normalizePreferences(remote);
  const reading = new Set(remote.readingList);
  for (const url of base.readingList) if (!local.readingList.includes(url)) reading.delete(url);
  for (const url of local.readingList) if (!base.readingList.includes(url)) reading.add(url);
  const views = new Map(remote.savedFilterViews.map((view) => [view.id, view]));
  const oldViews = new Map(base.savedFilterViews.map((view) => [view.id, view]));
  const localIds = new Set(local.savedFilterViews.map((view) => view.id));
  for (const id of oldViews.keys()) if (!localIds.has(id)) views.delete(id);
  for (const view of local.savedFilterViews) {
    const previous = oldViews.get(view.id);
    if (!previous) { views.set(view.id, view); continue; }
    // Deletion on either device wins; a stale rename must not recreate a view.
    if (!views.has(view.id)) continue;
    const merged = { ...views.get(view.id) };
    // Keep independent remote edits, e.g. a new query alongside a local rename.
    for (const key of Object.keys(view)) if (view[key] !== previous[key]) merged[key] = view[key];
    views.set(view.id, merged);
  }
  return normalizePreferences({ readingList: [...reading], savedFilterViews: [...views.values()] });
}

export function createPreferencesSync({ request, isAdmin, readLocal, applyLocal, loadCache, saveCache, onError = () => {}, onStatus = () => {} }) {
  let active = false;
  let loaded = false;
  let generation = 0;
  let base = normalizePreferences();
  let version = 0;
  let confirmedVersion = -1;
  let loading = null;
  let writing = null;
  let retryTimer = null;
  let retryAttempts = 0;
  const retryDelays = [1000, 3000, 10000];
  const valid = (run) => active && isAdmin() && run === generation;
  const local = () => normalizePreferences(readLocal());
  const persist = () => saveCache({ base, local: local(), version });
  const clearRetry = () => {
    if (retryTimer !== null) clearTimeout(retryTimer);
    retryTimer = null;
  };
  const resetRetries = () => { clearRetry(); retryAttempts = 0; };
  const failed = (error, retryRead = false) => {
    onStatus("pending");
    onError(error);
    const status = Number(error?.status);
    if (!active || !isAdmin() || retryTimer !== null || retryAttempts >= retryDelays.length || (status >= 400 && status < 500 && ![408, 429].includes(status))) return;
    const run = generation;
    retryTimer = setTimeout(() => {
      retryTimer = null;
      if (valid(run)) void (retryRead || !loaded ? load() : flush());
    }, retryDelays[retryAttempts++]);
    retryTimer?.unref?.();
  };

  async function flush() {
    if (!active || !isAdmin() || !loaded) return;
    if (writing) return writing;
    const run = generation;
    writing = (async () => {
      let conflicts = 0;
      while (valid(run) && !same(local(), base)) {
        const sent = local();
        onStatus("syncing");
        try {
          assertSyncCapacity(sent, version);
          const response = await request("PATCH", { version, preferences: sent });
          if (!valid(run)) return;
          const remote = snapshot(response);
          if (response.version < confirmedVersion) continue;
          const merged = mergePreferences(sent, local(), remote);
          base = remote;
          version = response.version;
          confirmedVersion = version;
          applyLocal(merged);
          persist();
        } catch (error) {
          if (!valid(run)) return;
          if (error.status !== 409 || conflicts++ >= 2) { failed(error); return; }
          try {
            const response = await request("GET");
            if (!valid(run)) return;
            const remote = snapshot(response);
            if (response.version < confirmedVersion) continue;
            const merged = mergePreferences(base, local(), remote);
            base = remote;
            version = response.version;
            confirmedVersion = version;
            applyLocal(merged);
            persist();
          } catch (readError) { if (valid(run)) failed(readError, true); return; }
        }
      }
      if (valid(run)) { resetRetries(); onStatus("ready"); }
    })().finally(() => { if (run === generation) writing = null; });
    return writing;
  }

  async function load() {
    if (!isAdmin()) return;
    if (loading) return loading;
    if (!active) {
      active = true;
      generation += 1;
      const cache = loadCache() || {};
      base = normalizePreferences(cache.base);
      version = Number(cache.version) || 0;
      confirmedVersion = -1;
      applyLocal(normalizePreferences(cache.local));
    }
    const run = generation;
    onStatus("syncing");
    loading = (async () => {
      try {
        const response = await request("GET");
        if (!valid(run)) return;
        const remote = snapshot(response);
        if (response.version < confirmedVersion) {
          loaded = true;
          await flush();
          return;
        }
        const merged = mergePreferences(base, local(), remote);
        base = remote;
        version = response.version;
        confirmedVersion = version;
        loaded = true;
        applyLocal(merged);
        persist();
        await flush();
      } catch (error) { if (valid(run)) { persist(); failed(error, true); } }
    })().finally(() => { if (run === generation) loading = null; });
    return loading;
  }

  function start() {
    resetRetries();
    return load();
  }

  function retry() {
    return start();
  }

  return {
    start,
    retry,
    flush,
    changed() {
      if (!active || !isAdmin()) return Promise.resolve();
      persist();
      return loaded ? flush() : Promise.resolve();
    },
    stop() { generation += 1; active = false; loaded = false; loading = null; writing = null; resetRetries(); },
    get active() { return active; }
  };
}
