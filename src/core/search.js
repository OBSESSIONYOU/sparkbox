import { canonicalUrlKey } from "./url-key.js";

const queries = new Map();

function validDate(value) {
  if (!/^\d{4}-\d{2}-\d{2}$/.test(value)) return false;
  const date = new Date(value + "T00:00:00.000Z");
  return Number.isFinite(date.getTime()) && date.toISOString().slice(0, 10) === value;
}

export function compileSearch(value = "") {
  const query = String(value).trim().toLowerCase();
  if (queries.has(query)) return queries.get(query);
  const result = { terms: [], tags: [], types: [], sites: [], unread: false, favorite: false, before: "", after: "" };
  for (const token of query.match(/"[^"]+"|\S+/g) || []) {
    if (token.startsWith("#") && token.length > 1) result.tags.push(token.slice(1));
    else if (/^type:(note|link)$/.test(token)) result.types.push(token.slice(5));
    else if (token.startsWith("site:") && token.length > 5) result.sites.push(token.slice(5).replace(/^https?:\/\//, "").split("/")[0].replace(/\.$/, ""));
    else if (token === "is:unread") result.unread = true;
    else if (token === "is:favorite") result.favorite = true;
    else if (token.startsWith("before:") && validDate(token.slice(7))) result.before = result.before && result.before < token.slice(7) ? result.before : token.slice(7);
    else if (token.startsWith("after:") && validDate(token.slice(6))) result.after = result.after && result.after > token.slice(6) ? result.after : token.slice(6);
    else result.terms.push(token.replace(/^"|"$/g, ""));
  }
  if (queries.size >= 100) queries.delete(queries.keys().next().value);
  queries.set(query, result);
  return result;
}

export function matchesSearch(item, query, options = {}) {
  const tags = (item.tags || []).map((tag) => String(tag).toLowerCase());
  const type = item.type === "note" ? "note" : item.url && (!item.type || item.type === "link") ? "link" : item.type;
  if (query.types.length && !query.types.includes(type)) return false;
  if (!query.tags.every((tag) => tags.includes(tag))) return false;
  if (query.unread && (!item.url || !options.readingList?.has(canonicalUrlKey(item.url)))) return false;
  if (query.favorite && !item.favorite) return false;
  if (query.before || query.after) {
    const value = typeof item.addedAt === "string" ? item.addedAt : "";
    const day = value.slice(0, 10);
    if (!validDate(day) || !Number.isFinite(Date.parse(value)) || (query.before && day > query.before) || (query.after && day < query.after)) return false;
  }
  if (query.sites.length) {
    let host;
    try { host = new URL(item.url).hostname.toLowerCase().replace(/\.$/, ""); } catch { return false; }
    if (!query.sites.every((site) => host === site || host.endsWith("." + site))) return false;
  }
  const fields = options.fields || [item.title, item.url, item.category, item.useCase, item.description, item.note, item.content, tags.join(" ")];
  const text = fields.join(" ").toLowerCase();
  return query.terms.every((term) => text.includes(term));
}

export function searchScore(item, query) {
  const title = String(item.title || "").toLowerCase();
  const tags = (item.tags || []).map((tag) => String(tag).toLowerCase());
  return query.terms.reduce((score, term) => score + (title === term ? 20 : title.includes(term) ? 10 : 0) + (tags.includes(term) ? 12 : tags.some((tag) => tag.includes(term)) ? 6 : 0), 0);
}

export function getHighlightRanges(text, query) {
  const lower = String(text || "").toLowerCase();
  const ranges = [];
  for (const term of query.terms) {
    if (!term) continue;
    for (let index = lower.indexOf(term); index !== -1; index = lower.indexOf(term, index + term.length)) ranges.push([index, index + term.length]);
  }
  return ranges.sort((a, b) => a[0] - b[0]).reduce((merged, range) => {
    const last = merged[merged.length - 1];
    if (last && range[0] <= last[1]) last[1] = Math.max(last[1], range[1]);
    else merged.push(range);
    return merged;
  }, []);
}
