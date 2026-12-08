import {
  normalizeVisibility,
  rowToLink,
  rowToStandaloneNote,
  sanitizeLinkInput,
  sanitizeStandaloneNoteInput,
  normalizeName,
  normalizeTags,
  clampInteger,
  DEFAULT_LIMIT
} from "./shared.mjs";
import { base32Decode, base32Encode } from "./totp.mjs";
import { openTotpSecret, sealTotpSecret } from "./totp-crypto.mjs";

const SELECT_COLUMNS =
  "id, title, url, host, category, tags_json, description, note, use_case, image_url, favicon_url, added_at, favorite, visibility";
const NOTE_COLUMNS =
  "id, title, content, category, tags_json, use_case, visibility, favorite, added_at, updated_at";

function createListPaginationClause(pagination, resource) {
  const page = pagination || { limit: DEFAULT_LIMIT, offset: 0, cursor: null };
  const limit = Math.max(1, Math.trunc(Number(page.limit) || DEFAULT_LIMIT));
  const offset = Math.max(0, Math.trunc(Number(page.offset) || 0));
  const cursor = page.cursor;

  if (cursor) {
    if (cursor.resource !== resource) {
      const error = new Error("Invalid pagination cursor.");
      error.status = 400;
      throw error;
    }
    if (resource === "links") {
      return {
        whereSql:
          "(favorite < ? OR (favorite = ? AND (added_at < ? OR (added_at = ? AND id > ?))))",
        whereParams: [cursor.favorite, cursor.favorite, cursor.addedAt, cursor.addedAt, cursor.id],
        limit,
        limitSql: " LIMIT ?",
        limitParams: [limit + 1]
      };
    }
    return {
      whereSql:
        "(favorite < ? OR (favorite = ? AND (updated_at < ? OR (updated_at = ? AND (added_at < ? OR (added_at = ? AND id > ?))))))",
      whereParams: [
        cursor.favorite,
        cursor.favorite,
        cursor.updatedAt,
        cursor.updatedAt,
        cursor.addedAt,
        cursor.addedAt,
        cursor.id
      ],
      limit,
      limitSql: " LIMIT ?",
      limitParams: [limit + 1]
    };
  }

  return {
    whereSql: "",
    whereParams: [],
    limit,
    limitSql: " LIMIT ? OFFSET ?",
    limitParams: [limit + 1, offset]
  };
}

function combineWhere(baseWhere, cursorWhere) {
  if (!cursorWhere) {
    return baseWhere;
  }
  return baseWhere ? `${baseWhere} AND ${cursorWhere}` : `WHERE ${cursorWhere}`;
}

export async function listLinks(env, options = {}) {
  ensureDb(env);
  const baseWhere = options.includePrivate ? "" : "WHERE visibility = 'public'";
  const page = createListPaginationClause(options.pagination, "links");
  const where = combineWhere(baseWhere, page.whereSql);
  let statement = env.DB.prepare(
    `SELECT ${SELECT_COLUMNS} FROM links ${where} ORDER BY favorite DESC, added_at DESC, id ASC${page.limitSql}`
  );
  const params = page.whereParams.concat(page.limitParams);
  if (params.length) {
    statement = statement.bind(...params);
  }
  const result = await statement.all();

  const rows = result.results || [];
  return {
    items: rows.slice(0, page.limit).map(rowToLink),
    hasMore: rows.length > page.limit
  };
}

export async function saveLink(env, input) {
  ensureDb(env);
  const link = sanitizeLinkInput(input);

  try {
    await env.DB.prepare(
      `
        INSERT INTO links (
          id, title, url, host, category, tags_json, description, note, use_case, image_url, favicon_url, added_at, favorite, visibility
        )
        VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)
      `
    )
      .bind(
        link.id,
        link.title,
        link.url,
        link.host,
        link.category,
        link.tagsJson,
        link.description,
        link.note,
        link.useCase,
        link.imageUrl,
        link.faviconUrl,
        link.addedAt,
        link.favorite,
        link.visibility
      )
      .run();
  } catch (error) {
    if (String(error && error.message).includes("UNIQUE constraint failed")) {
      const duplicate = await env.DB.prepare("SELECT id FROM links WHERE url = ?")
        .bind(link.url)
        .first();
      if (duplicate) {
        throwConflictError(duplicate.id);
      }
      const conflict = new Error("This link ID already exists. Edit the saved link instead.");
      conflict.status = 409;
      throw conflict;
    }
    throw error;
  }

  const row = await env.DB.prepare(`SELECT ${SELECT_COLUMNS} FROM links WHERE url = ?`)
    .bind(link.url)
    .first();
  return rowToLink(row);
}

export async function updateLink(env, id, input) {
  ensureDb(env);
  const linkId = String(id || "").trim();
  const existing = await env.DB.prepare(`SELECT ${SELECT_COLUMNS} FROM links WHERE id = ?`)
    .bind(linkId)
    .first();

  if (!existing) {
    return null;
  }

  const link = sanitizeLinkInput({
    ...input,
    id: linkId,
    addedAt: existing.added_at
  });
  const duplicate = await env.DB.prepare("SELECT id FROM links WHERE url = ? AND id <> ?")
    .bind(link.url, linkId)
    .first();

  if (duplicate) {
    throwConflictError();
  }

  try {
    await env.DB.prepare(
      `
        UPDATE links SET
          title = ?,
          url = ?,
          host = ?,
          category = ?,
          tags_json = ?,
          description = ?,
          note = ?,
          use_case = ?,
          image_url = ?,
          favicon_url = ?,
          favorite = ?,
          visibility = ?
        WHERE id = ?
      `
    )
      .bind(
        link.title,
        link.url,
        link.host,
        link.category,
        link.tagsJson,
        link.description,
        link.note,
        link.useCase,
        link.imageUrl,
        link.faviconUrl,
        link.favorite,
        link.visibility,
        linkId
      )
      .run();
  } catch (error) {
    if (String(error && error.message).includes("UNIQUE constraint failed")) {
      throwConflictError();
    }
    throw error;
  }

  const row = await env.DB.prepare(`SELECT ${SELECT_COLUMNS} FROM links WHERE id = ?`)
    .bind(linkId)
    .first();
  return rowToLink(row);
}

export async function deleteLink(env, id) {
  ensureDb(env);
  const result = await env.DB.prepare("DELETE FROM links WHERE id = ?").bind(String(id || "")).run();
  return result.meta && typeof result.meta.changes === "number" ? result.meta.changes : 0;
}

export async function getLink(env, id) {
  ensureDb(env);
  const row = await env.DB.prepare(`SELECT ${SELECT_COLUMNS} FROM links WHERE id = ?`)
    .bind(String(id || ""))
    .first();
  return row ? rowToLink(row) : null;
}

export async function listNotes(env, options = {}) {
  ensureDb(env);
  const baseWhere = options.includePrivate ? "" : "WHERE visibility = 'public'";
  const page = createListPaginationClause(options.pagination, "notes");
  const where = combineWhere(baseWhere, page.whereSql);
  let statement = env.DB.prepare(
    `SELECT ${NOTE_COLUMNS} FROM notes ${where} ORDER BY favorite DESC, updated_at DESC, added_at DESC, id ASC${page.limitSql}`
  );
  const params = page.whereParams.concat(page.limitParams);
  if (params.length) {
    statement = statement.bind(...params);
  }
  const result = await statement.all();

  const rows = result.results || [];
  return {
    items: rows.slice(0, page.limit).map(rowToStandaloneNote),
    hasMore: rows.length > page.limit
  };
}

export async function saveNote(env, input) {
  ensureDb(env);
  const note = sanitizeStandaloneNoteInput(input);

  await env.DB.prepare(
    `
      INSERT INTO notes (
        id, title, content, category, tags_json, use_case, visibility, favorite, added_at, updated_at
      )
      VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?)
    `
  )
    .bind(
      note.id,
      note.title,
      note.content,
      note.category,
      note.tagsJson,
      note.useCase,
      note.visibility,
      note.favorite,
      note.addedAt,
      note.updatedAt
    )
    .run();

  const row = await env.DB.prepare(`SELECT ${NOTE_COLUMNS} FROM notes WHERE id = ?`)
    .bind(note.id)
    .first();
  return rowToStandaloneNote(row);
}

export async function updateNote(env, id, input) {
  ensureDb(env);
  const noteId = String(id || "").trim();
  const existing = await env.DB.prepare(`SELECT ${NOTE_COLUMNS} FROM notes WHERE id = ?`)
    .bind(noteId)
    .first();

  if (!existing) {
    return null;
  }

  const note = sanitizeStandaloneNoteInput({
    ...input,
    id: noteId,
    addedAt: existing.added_at,
    updatedAt: new Date().toISOString()
  });

  await env.DB.prepare(
    `
      UPDATE notes SET
        title = ?,
        content = ?,
        category = ?,
        tags_json = ?,
        use_case = ?,
        visibility = ?,
        favorite = ?,
        updated_at = ?
      WHERE id = ?
    `
  )
    .bind(
      note.title,
      note.content,
      note.category,
      note.tagsJson,
      note.useCase,
      note.visibility,
      note.favorite,
      note.updatedAt,
      noteId
    )
    .run();

  const row = await env.DB.prepare(`SELECT ${NOTE_COLUMNS} FROM notes WHERE id = ?`)
    .bind(noteId)
    .first();
  return rowToStandaloneNote(row);
}

export async function deleteNote(env, id) {
  ensureDb(env);
  const result = await env.DB.prepare("DELETE FROM notes WHERE id = ?").bind(String(id || "")).run();
  return result.meta && typeof result.meta.changes === "number" ? result.meta.changes : 0;
}

export async function updateVisibilityBatch(env, items, visibility) {
  ensureDb(env);
  const nextVisibility = normalizeVisibility(visibility);
  const cleanItems = normalizeVisibilityItems(items);
  const statements = [];
  const linkIds = cleanItems.filter((item) => item.type === "link").map((item) => item.id);
  const noteIds = cleanItems.filter((item) => item.type === "note").map((item) => item.id);
  if (linkIds.length) {
    statements.push(env.DB.prepare("UPDATE links SET visibility = ? WHERE id IN (SELECT value FROM json_each(?))")
      .bind(nextVisibility, JSON.stringify(linkIds)));
  }
  if (noteIds.length) {
    statements.push(env.DB.prepare("UPDATE notes SET visibility = ?, updated_at = ? WHERE id IN (SELECT value FROM json_each(?))")
      .bind(nextVisibility, new Date().toISOString(), JSON.stringify(noteIds)));
  }
  // D1 executes the whole batch transactionally; two statements also avoid per-item query limits.
  const results = await env.DB.batch(statements);
  const updated = results.reduce((total, result) => total + (Number(result.meta?.changes) || 0), 0);

  return {
    requested: cleanItems.length,
    updated,
    visibility: nextVisibility
  };
}

export async function updateOrganizationBatch(env, input) {
  ensureDb(env);
  if (!input || typeof input !== "object" || Array.isArray(input)) {
    throwOrganizationError("Organization request must be an object.");
  }
  if (!Array.isArray(input.items) || input.items.length > 500) {
    throwOrganizationError("Choose between 1 and 500 items.");
  }
  if (input.items.some((item) => !item || typeof item.id !== "string")) {
    throwOrganizationError("Batch items must include string link or note ids.");
  }
  const items = normalizeVisibilityItems(input.items);
  const hasCategory = Object.hasOwn(input, "category");
  const category = hasCategory && typeof input.category === "string" ? normalizeName(input.category) : "";
  if (hasCategory && !category) {
    throwOrganizationError("Category must be a non-empty string.");
  }
  const addTags = normalizeOrganizationTags(input.addTags);
  const removeTags = normalizeOrganizationTags(input.removeTags);
  if (!hasCategory && !addTags.length && !removeTags.length) {
    throwOrganizationError("Choose a category or at least one tag to add or remove.");
  }

  const statements = [];
  for (const [type, table] of [["link", "links"], ["note", "notes"]]) {
    const ids = items.filter((item) => item.type === type).map((item) => item.id);
    if (!ids.length) continue;
    const assignments = [];
    const params = [];
    if (hasCategory) {
      assignments.push("category = ?");
      params.push(category);
    }
    if (addTags.length || removeTags.length) {
      // Transform each current row inside the transaction, preserving concurrent tag edits.
      // Existing tags keep their order. The NOT NULL constraint aborts the whole batch on overflow.
      assignments.push(`tags_json = (
        SELECT CASE WHEN COUNT(*) > 8 THEN NULL ELSE json_group_array(tag) END FROM (
          SELECT tag FROM (
            SELECT value AS tag, CAST(key AS INTEGER) AS position
            FROM json_each(${table}.tags_json)
            WHERE value NOT IN (SELECT value FROM json_each(?))
            UNION ALL
            SELECT value AS tag, 1000 + CAST(key AS INTEGER) AS position FROM json_each(?)
          ) GROUP BY tag ORDER BY MIN(position)
        )
      )`);
      params.push(JSON.stringify(removeTags), JSON.stringify(addTags));
    }
    if (type === "note") {
      assignments.push("updated_at = ?");
      params.push(new Date().toISOString());
    }
    params.push(JSON.stringify(ids));
    statements.push(env.DB.prepare(
      `UPDATE ${table} SET ${assignments.join(", ")} WHERE id IN (SELECT value FROM json_each(?))`
    ).bind(...params));
  }
  let results;
  try {
    results = await env.DB.batch(statements);
  } catch (error) {
    if (/NOT NULL constraint failed: (?:links|notes)\.tags_json/.test(String(error && error.message))) {
      throwOrganizationError("Each item can have at most 8 tags. Remove tags before adding more; no items were changed.");
    }
    throw error;
  }
  const updated = results.reduce((total, result) => total + (Number(result.meta?.changes) || 0), 0);
  return { requested: items.length, updated, ...(hasCategory ? { category } : {}), addTags, removeTags };
}

export async function getDailyCache(env, dateKey) {
  ensureDb(env);
  const result = await env.DB.prepare(
    "SELECT source, payload_json, updated_at FROM daily_cache WHERE date_key = ?"
  )
    .bind(String(dateKey || ""))
    .all();

  return (result.results || []).map(rowToDailyCache);
}

export async function getLatestDailyCache(env, source) {
  ensureDb(env);
  const row = await env.DB.prepare(
    "SELECT source, payload_json, updated_at, date_key FROM daily_cache WHERE source = ? ORDER BY date_key DESC LIMIT 1"
  )
    .bind(String(source || ""))
    .first();

  return row ? rowToDailyCache(row) : null;
}

export async function saveDailyCache(env, dateKey, source, payload) {
  ensureDb(env);
  const cleanDateKey = String(dateKey || "").trim();
  const cleanSource = String(source || "").trim();
  const updatedAt = new Date().toISOString();
  const payloadJson = JSON.stringify(payload || {});

  await env.DB.prepare(
    `
      INSERT INTO daily_cache (id, date_key, source, payload_json, updated_at)
      VALUES (?, ?, ?, ?, ?)
      ON CONFLICT(date_key, source) DO UPDATE SET
        payload_json = excluded.payload_json,
        updated_at = excluded.updated_at
    `
  )
    .bind(`${cleanDateKey}:${cleanSource}`, cleanDateKey, cleanSource, payloadJson, updatedAt)
    .run();

  return {
    dateKey: cleanDateKey,
    source: cleanSource,
    payload,
    updatedAt
  };
}

export async function pruneDailyCache(env, beforeDateKey) {
  ensureDb(env);
  const result = await env.DB.prepare("DELETE FROM daily_cache WHERE date_key < ?")
    .bind(String(beforeDateKey || ""))
    .run();
  return result.meta && typeof result.meta.changes === "number" ? result.meta.changes : 0;
}

const TOTP_COLUMNS =
  "id, label, issuer, secret, digits, period, algorithm, created_at, updated_at";

export async function listTotpSecrets(env) {
  ensureDb(env);
  const result = await env.DB.prepare(
    `SELECT ${TOTP_COLUMNS} FROM totp_secrets ORDER BY label ASC`
  ).all();
  return Promise.all((result.results || []).map((row) => rowToTotpSecret(env, row)));
}

export async function getTotpSecret(env, id) {
  ensureDb(env);
  const row = await env.DB.prepare(`SELECT ${TOTP_COLUMNS} FROM totp_secrets WHERE id = ?`)
    .bind(String(id || ""))
    .first();
  return row ? rowToTotpSecret(env, row) : null;
}

export async function saveTotpSecret(env, input) {
  ensureDb(env);
  const id = normalizeName(input.id) || crypto.randomUUID();
  const label = normalizeName(input.label);
  const issuer = normalizeName(input.issuer, "SparkBox");
  const secret = normalizeTotpSecret(input.secret);
  const digits = clampInteger(input.digits, 6, 6, 8);
  const period = clampInteger(input.period, 30, 15, 60);
  const algorithm = normalizeAlgorithm(input.algorithm);
  const now = new Date().toISOString();

  if (!label) {
    const error = new Error("Label is required.");
    error.status = 400;
    throw error;
  }
  if (!secret) {
    const error = new Error("Secret is required.");
    error.status = 400;
    throw error;
  }

  const storedSecret = await sealTotpSecret(env, id, secret);

  await env.DB.prepare(
    `
    INSERT INTO totp_secrets (id, label, issuer, secret, digits, period, algorithm, created_at, updated_at)
    VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?)
    ON CONFLICT(id) DO UPDATE SET
      label = excluded.label,
      issuer = excluded.issuer,
      secret = excluded.secret,
      digits = excluded.digits,
      period = excluded.period,
      algorithm = excluded.algorithm,
      updated_at = excluded.updated_at
  `
  )
    .bind(id, label, issuer, storedSecret, digits, period, algorithm, now, now)
    .run();

  const row = await env.DB.prepare(`SELECT ${TOTP_COLUMNS} FROM totp_secrets WHERE id = ?`)
    .bind(id)
    .first();
  return rowToTotpSecret(env, row);
}

export async function updateTotpSecret(env, id, input) {
  ensureDb(env);
  const secretId = String(id || "").trim();
  const existing = await env.DB.prepare(`SELECT ${TOTP_COLUMNS} FROM totp_secrets WHERE id = ?`)
    .bind(secretId)
    .first();

  if (!existing) {
    return null;
  }

  const label = normalizeName(input.label);
  const issuer = normalizeName(input.issuer, "SparkBox");
  const currentPlainSecret =
    input.secret === undefined ? await openTotpSecret(env, secretId, existing.secret) : input.secret;
  const secret = normalizeTotpSecret(currentPlainSecret);
  const digits = input.digits !== undefined ? clampInteger(input.digits, 6, 6, 8) : existing.digits;
  const period = input.period !== undefined ? clampInteger(input.period, 30, 15, 60) : existing.period;
  const algorithm = input.algorithm !== undefined ? normalizeAlgorithm(input.algorithm) : existing.algorithm;
  const now = new Date().toISOString();

  if (!label) {
    const error = new Error("Label is required.");
    error.status = 400;
    throw error;
  }
  if (!secret) {
    const error = new Error("Secret is required.");
    error.status = 400;
    throw error;
  }

  const storedSecret = await sealTotpSecret(env, secretId, secret);

  await env.DB.prepare(
    `
    UPDATE totp_secrets SET
      label = ?,
      issuer = ?,
      secret = ?,
      digits = ?,
      period = ?,
      algorithm = ?,
      updated_at = ?
    WHERE id = ?
  `
  )
    .bind(label, issuer, storedSecret, digits, period, algorithm, now, secretId)
    .run();

  const row = await env.DB.prepare(`SELECT ${TOTP_COLUMNS} FROM totp_secrets WHERE id = ?`)
    .bind(secretId)
    .first();
  return rowToTotpSecret(env, row);
}

export async function deleteTotpSecret(env, id) {
  ensureDb(env);
  const result = await env.DB.prepare("DELETE FROM totp_secrets WHERE id = ?")
    .bind(String(id || ""))
    .run();
  return result.meta && typeof result.meta.changes === "number" ? result.meta.changes : 0;
}

async function rowToTotpSecret(env, row) {
  return {
    id: row.id,
    label: row.label,
    issuer: row.issuer,
    secret: await openTotpSecret(env, row.id, row.secret),
    digits: row.digits,
    period: row.period,
    algorithm: row.algorithm,
    createdAt: row.created_at,
    updatedAt: row.updated_at
  };
}

function normalizeAlgorithm(value) {
  const normalized = String(value || "SHA1").trim().toUpperCase();
  if (["SHA1", "SHA256", "SHA512"].includes(normalized)) {
    return normalized;
  }
  return "SHA1";
}

function normalizeTotpSecret(value) {
  const secret = String(value || "").trim().toUpperCase().replace(/\s+/g, "");
  let valid = secret.length <= 1024 && /^[A-Z2-7]{2,}={0,6}$/.test(secret);
  if (valid) {
    // Round-trip also validates byte boundaries, unused trailing bits and optional RFC 4648 padding.
    const encoded = base32Encode(base32Decode(secret));
    valid = secret.includes("=") ? encoded === secret : encoded.replace(/=+$/, "") === secret;
  }
  if (!valid) {
    const error = new Error("Secret must be a valid Base32 value.");
    error.status = 400;
    throw error;
  }
  return secret;
}

function ensureDb(env) {
  if (!env.DB) {
    throw new Error("D1 database binding DB is not configured.");
  }
}

function rowToDailyCache(row) {
  let payload = {};
  try {
    payload = JSON.parse(row.payload_json || "{}");
  } catch (error) {
    payload = {};
  }

  return {
    dateKey: row.date_key || "",
    source: row.source,
    payload,
    updatedAt: row.updated_at
  };
}

function normalizeVisibilityItems(items) {
  if (!Array.isArray(items) || !items.length) {
    const error = new Error("Please choose at least one item.");
    error.status = 400;
    throw error;
  }

  const seen = new Set();
  return items.map((item) => {
    const type = item && item.type === "note" ? "note" : item && item.type === "link" ? "link" : "";
    const id = String((item && item.id) || "").trim();
    const key = `${type}:${id}`;
    if (!type || !id || seen.has(key)) {
      const error = new Error("Batch items must include unique link or note ids.");
      error.status = 400;
      throw error;
    }
    seen.add(key);
    return { type, id };
  });
}

function normalizeOrganizationTags(value) {
  if (value === undefined) return [];
  if (!Array.isArray(value) || value.length > 8 || value.some((tag) => typeof tag !== "string")) {
    throwOrganizationError("Tags must be an array of at most 8 strings.");
  }
  return normalizeTags(value);
}

function throwOrganizationError(message) {
  const error = new Error(message);
  error.status = 400;
  throw error;
}

function throwConflictError(existingId) {
  const error = new Error("This URL is already saved on another link.");
  error.status = 409;
  if (existingId) error.existingId = existingId;
  throw error;
}
