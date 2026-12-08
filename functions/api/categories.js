import { errorJson, json, normalizeName, normalizeUrl, readJson, requireAdmin } from "../_lib/shared.mjs";

const UNCATEGORIZED = "未分类";
const RESERVED = new Set(["全部", "__new__"]);

export async function onRequestGet({ request, env }) {
  const adminError = await requireAdmin(request, env, { allowCookie: true });
  if (adminError) return adminError;

  const rawUrl = new URL(request.url).searchParams.get("url") || "";
  let lookupUrl = "";
  if (rawUrl.trim()) {
    try {
      lookupUrl = normalizeUrl(rawUrl);
    } catch {
      lookupUrl = "";
    }
  }

  try {
    const statements = [
      env.DB.prepare(
        "SELECT category FROM links WHERE category <> '' UNION SELECT category FROM notes WHERE category <> ''"
      )
    ];
    if (lookupUrl) {
      statements.push(env.DB.prepare("SELECT id, category FROM links WHERE url = ? LIMIT 1").bind(lookupUrl));
    }
    const [categoryRows, existingRows] = await env.DB.batch(statements);
    const categories = new Set([UNCATEGORIZED]);
    for (const row of categoryRows?.results || []) {
      const cleaned = categoryName(row?.category);
      if (cleaned) categories.add(cleaned);
    }
    const match = existingRows?.results?.[0];
    return json({
      categories: [...categories].sort((a, b) => a.localeCompare(b, "zh-Hans-CN")),
      existingLink: match ? { id: match.id, category: match.category || UNCATEGORIZED } : null
    });
  } catch {
    return errorJson("未能读取分类列表，请重试。", 500);
  }
}

export function onRequestPatch(context) {
  return changeCategory(context, true);
}

export function onRequestDelete(context) {
  return changeCategory(context, false);
}

async function changeCategory({ request, env }, rename) {
  const adminError = await requireAdmin(request, env, { allowCookie: true });
  if (adminError) return adminError;

  let input;
  try {
    input = await readJson(request);
  } catch (error) {
    return errorJson(error.message || "Invalid JSON.", error.status || 400);
  }

  const name = categoryName(input?.name);
  const destination = rename ? categoryName(input?.newName) : UNCATEGORIZED;
  if (!name || !destination || name === UNCATEGORIZED || (rename && destination === UNCATEGORIZED) || name === destination) {
    return errorJson("请选择有效的新旧分类名称。", 400);
  }

  try {
    const db = env.DB;
    const move = (table, from, to) => db.prepare(`UPDATE ${table} SET category = ? WHERE category = ?`).bind(to, from);
    if (!rename) {
      const [links, notes] = await db.batch([move("links", name, destination), move("notes", name, destination)]);
      return json(counts(links, notes));
    }

    const destinationExists = "EXISTS (SELECT 1 FROM links WHERE category = ?) OR EXISTS (SELECT 1 FROM notes WHERE category = ?)";
    const stage = (table, marker) => db.prepare(`UPDATE ${table} SET category = ? WHERE category = ? AND NOT (${destinationExists})`)
      .bind(marker, name, destination, destination);
    // Both guarded writes check the same destination within one transaction. Publish the name after both checks.
    const marker = crypto.randomUUID();
    const [conflict, links, notes] = await db.batch([
      db.prepare(`SELECT 1 AS present WHERE ${destinationExists}`).bind(destination, destination),
      stage("links", marker),
      stage("notes", marker),
      move("links", marker, destination),
      move("notes", marker, destination)
    ]);
    if (conflict.results?.length) return errorJson("这个分类名称已经存在。", 409);
    return json(counts(links, notes));
  } catch {
    return errorJson("未能更新分类，请重试。", 500);
  }
}

function categoryName(value) {
  if (typeof value !== "string" || value.length > 80) return "";
  const normalized = normalizeName(value);
  return RESERVED.has(normalized) ? "" : normalized;
}

function counts(links, notes) {
  return { links: links.meta.changes, notes: notes.meta.changes };
}
