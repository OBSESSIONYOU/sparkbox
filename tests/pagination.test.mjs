import test from "node:test";
import assert from "node:assert/strict";

import { onRequestGet as getLinks } from "../functions/api/links.js";
import { onRequestGet as getNotes } from "../functions/api/notes.js";
import { createSqliteD1 } from "./helpers/d1-sqlite.mjs";

function makeLinkRow(id, favorite = 0) {
  return {
    id,
    title: id,
    url: `https://${id}.example.com/`,
    host: `${id}.example.com`,
    category: "工具",
    tags_json: "[]",
    description: "",
    note: "",
    image_url: "",
    favicon_url: "",
    added_at: "2026-09-01T00:00:00.000Z",
    favorite,
    visibility: "public"
  };
}

function makeNoteRow(id, favorite = 0) {
  return {
    id,
    title: id,
    content: `${id} content`,
    category: "笔记",
    tags_json: "[]",
    use_case: "",
    visibility: "public",
    favorite,
    added_at: "2026-09-01T00:00:00.000Z",
    updated_at: "2026-09-01T00:00:00.000Z"
  };
}

function createPaginationDb(rows = [], notes = []) {
  const db = { rows, notes };
  db.prepare = (sql) => {
    const statement = {
      values: [],
      bind(...values) {
        this.values = values;
        return this;
      },
      async all() {
        if (/FROM links/i.test(sql)) {
          return { results: pageRows(db.rows, this.values, sql, "links") };
        }
        if (/FROM notes/i.test(sql)) {
          return { results: pageRows(db.notes, this.values, sql, "notes") };
        }
        throw new Error(`Unexpected SQL: ${sql}`);
      }
    };
    return statement;
  };
  return db;
}

function pageRows(source, values, sql, resource) {
  const rows = source
    .filter((row) => !/visibility = 'public'/i.test(sql) || row.visibility === "public")
    .slice()
    .sort((left, right) => {
      const favorite = Number(right.favorite || 0) - Number(left.favorite || 0);
      if (favorite) return favorite;
      const rightDate = resource === "links" ? right.added_at : right.updated_at;
      const leftDate = resource === "links" ? left.added_at : left.updated_at;
      const date = String(rightDate || "").localeCompare(String(leftDate || ""));
      if (date) return date;
      if (resource === "notes") {
        const added = String(right.added_at || "").localeCompare(String(left.added_at || ""));
        if (added) return added;
      }
      return String(left.id).localeCompare(String(right.id));
    });

  let visible = rows;
  let limit;
  let offset = 0;
  if (resource === "links" && /favorite < \?/i.test(sql)) {
    const [favorite, , addedAt, , id] = values;
    visible = rows.filter((row) => {
      const rowFavorite = Number(row.favorite || 0);
      const rowAddedAt = String(row.added_at || "");
      if (rowFavorite !== Number(favorite)) return rowFavorite < Number(favorite);
      if (rowAddedAt !== String(addedAt || "")) return rowAddedAt < String(addedAt || "");
      return String(row.id) > String(id);
    });
    limit = values[values.length - 1];
  } else if (resource === "notes" && /favorite < \?/i.test(sql)) {
    const [favorite, , updatedAt, , addedAt, , id] = values;
    visible = rows.filter((row) => {
      const rowFavorite = Number(row.favorite || 0);
      const rowUpdatedAt = String(row.updated_at || "");
      const rowAddedAt = String(row.added_at || "");
      if (rowFavorite !== Number(favorite)) return rowFavorite < Number(favorite);
      if (rowUpdatedAt !== String(updatedAt || "")) return rowUpdatedAt < String(updatedAt || "");
      if (rowAddedAt !== String(addedAt || "")) return rowAddedAt < String(addedAt || "");
      return String(row.id) > String(id);
    });
    limit = values[values.length - 1];
  } else {
    limit = values[0];
    offset = values[1] || 0;
  }
  return visible.slice(offset, offset + Number(limit));
}

test("default pagination is 100 and exposes hasMore plus nextCursor", async () => {
  const response = await getLinks({
    request: new Request("https://site.test/api/links"),
    env: { DB: createPaginationDb(Array.from({ length: 120 }, (_, index) => makeLinkRow(`link-${String(index).padStart(3, "0")}`))) }
  });
  const body = await response.json();

  assert.equal(response.status, 200);
  assert.equal(body.links.length, 100);
  assert.equal(body.pagination.limit, 100);
  assert.equal(body.pagination.returned, 100);
  assert.equal(body.pagination.hasMore, true);
  assert.equal(typeof body.pagination.nextCursor, "string");
  assert.equal(body.pagination.nextOffset, 100);
});

test("cursor pagination has no duplicate or missing links", async () => {
  const rows = Array.from({ length: 120 }, (_, index) => makeLinkRow(`link-${String(index).padStart(3, "0")}`));
  const env = { DB: createPaginationDb(rows) };
  const first = await getLinks({ request: new Request("https://site.test/api/links"), env });
  const firstBody = await first.json();
  const second = await getLinks({
    request: new Request(
      `https://site.test/api/links?limit=100&cursor=${encodeURIComponent(firstBody.pagination.nextCursor)}`
    ),
    env
  });
  const secondBody = await second.json();
  const ids = firstBody.links.concat(secondBody.links).map((item) => item.id);

  assert.equal(secondBody.pagination.hasMore, false);
  assert.equal(secondBody.pagination.nextCursor, null);
  assert.equal(new Set(ids).size, rows.length);
  assert.deepEqual(ids, rows.map((row) => row.id));
});

test("limit is capped at 500 and offset remains compatible", async () => {
  const rows = Array.from({ length: 501 }, (_, index) => makeLinkRow(`link-${String(index).padStart(3, "0")}`));
  const capped = await getLinks({
    request: new Request("https://site.test/api/links?limit=999"),
    env: { DB: createPaginationDb(rows) }
  });
  const cappedBody = await capped.json();
  assert.equal(cappedBody.links.length, 500);
  assert.equal(cappedBody.pagination.limit, 500);
  assert.equal(cappedBody.pagination.hasMore, true);

  const offset = await getLinks({
    request: new Request("https://site.test/api/links?limit=2&offset=1"),
    env: { DB: createPaginationDb(rows) }
  });
  const offsetBody = await offset.json();
  assert.deepEqual(offsetBody.links.map((item) => item.id), ["link-001", "link-002"]);
  assert.equal(offsetBody.pagination.offset, 1);
  assert.equal(offsetBody.pagination.nextOffset, 3);
  assert.equal(typeof offsetBody.pagination.nextCursor, "string");
});

test("notes use updated_at, added_at, and id for cursor ordering", async () => {
  const rows = [makeNoteRow("note-1"), makeNoteRow("note-2"), makeNoteRow("note-3")];
  rows[1].updated_at = "2026-09-02T00:00:00.000Z";
  const env = { DB: createPaginationDb([], rows) };
  const first = await getNotes({
    request: new Request("https://site.test/api/notes?limit=2"),
    env
  });
  const firstBody = await first.json();
  const second = await getNotes({
    request: new Request(
      `https://site.test/api/notes?limit=2&cursor=${encodeURIComponent(firstBody.pagination.nextCursor)}`
    ),
    env
  });
  const secondBody = await second.json();

  assert.deepEqual(firstBody.notes.map((note) => note.id), ["note-2", "note-1"]);
  assert.deepEqual(secondBody.notes.map((note) => note.id), ["note-3"]);
  assert.equal(secondBody.pagination.hasMore, false);
});

test("SQLite query plans for public and admin link/note pagination satisfy ORDER BY via index without temp B-tree", (t) => {
  const d1 = createSqliteD1(t);
  const queries = [
    {
      name: "public links",
      sql: "SELECT id, title FROM links WHERE visibility = 'public' ORDER BY favorite DESC, added_at DESC, id ASC LIMIT 101"
    },
    {
      name: "admin links",
      sql: "SELECT id, title FROM links ORDER BY favorite DESC, added_at DESC, id ASC LIMIT 101"
    },
    {
      name: "public notes",
      sql: "SELECT id, title FROM notes WHERE visibility = 'public' ORDER BY favorite DESC, updated_at DESC, added_at DESC, id ASC LIMIT 101"
    },
    {
      name: "admin notes",
      sql: "SELECT id, title FROM notes ORDER BY favorite DESC, updated_at DESC, added_at DESC, id ASC LIMIT 101"
    }
  ];

  for (const { name, sql } of queries) {
    const details = d1.sqlite
      .prepare(`EXPLAIN QUERY PLAN ${sql}`)
      .all()
      .map((row) => String(row.detail || ""))
      .join(" | ");
    assert.match(details, /USING INDEX/i, `${name} should use an index: ${details}`);
    assert.doesNotMatch(details, /TEMP B-TREE/i, `${name} must not sort via temp B-tree: ${details}`);
  }
});
