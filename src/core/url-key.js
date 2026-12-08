export function canonicalUrlKey(value) {
  if (typeof value !== "string") return "";
  try {
    const url = new URL(value.trim());
    return url.protocol === "http:" || url.protocol === "https:" ? url.href : "";
  } catch { return ""; }
}

// Old reading lists folded the whole URL to lowercase. Repair an alias only
// when the complete item collection identifies one possible case-sensitive URL.
export function migrateReadingList(values, items = []) {
  const aliases = new Map();
  for (const item of items) {
    const key = canonicalUrlKey(typeof item === "string" ? item : item?.url);
    if (!key) continue;
    const alias = key.toLowerCase();
    if (!aliases.has(alias)) aliases.set(alias, new Set());
    aliases.get(alias).add(key);
  }
  return [...new Set((Array.isArray(values) ? values : []).flatMap((value) => {
    const key = canonicalUrlKey(value);
    if (!key) return [];
    const matches = aliases.get(key);
    return [key === key.toLowerCase() && matches?.size === 1 ? matches.values().next().value : key];
  }))];
}
