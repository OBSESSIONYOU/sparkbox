import test from "node:test";
import assert from "node:assert/strict";
import { createSqliteD1 } from "./helpers/d1-sqlite.mjs";

import { onRequestPost as onAnalyzePost } from "../functions/api/analyze.js";
import { onRequestPost as onImageImportPost } from "../functions/api/image-import.js";
import { onRequestGet, onRequestPost } from "../functions/api/links.js";
import { onRequestDelete, onRequestPut } from "../functions/api/links/[id].js";
import { onRequestGet as onNotesGet, onRequestPost as onNotesPost } from "../functions/api/notes.js";
import { onRequestDelete as onNoteDelete, onRequestPut as onNotePut } from "../functions/api/notes/[id].js";
import { onRequestPatch as onVisibilityPatch } from "../functions/api/visibility.js";
import {
  onRequestDelete as onAdminSessionDelete,
  onRequestGet as onAdminSessionGet,
  onRequestPost as onAdminSessionPost
} from "../functions/api/admin/session.js";
import { onRequestPost as onCheckLinksPost } from "../functions/api/check-links.js";

test("GET /api/links returns public D1 links with notes", async () => {
  const env = {
    DB: createFakeDb([
      {
        id: "one",
        title: "Tool",
        url: "https://example.com/",
        host: "example.com",
        category: "AI 工具",
        tags_json: "[\"搜索\"]",
        description: "desc",
        note: "public note",
        image_url: "",
        favicon_url: "https://example.com/favicon.ico",
        added_at: "2026-07-03T00:00:00.000Z",
        favorite: 0,
        visibility: "public"
      },
      {
        id: "private",
        title: "Private Tool",
        url: "https://private.example.com/",
        host: "private.example.com",
        category: "AI 工具",
        tags_json: "[\"私有\"]",
        description: "private desc",
        note: "private note",
        image_url: "",
        favicon_url: "",
        added_at: "2026-07-03T00:00:00.000Z",
        favorite: 0,
        visibility: "private"
      }
    ])
  };

  const response = await onRequestGet({ env });
  const body = await response.json();

  assert.equal(response.status, 200);
  assert.equal(body.links.length, 1);
  assert.equal(body.links[0].id, "one");
  assert.equal(body.links[0].source, "remote");
  assert.equal(body.links[0].visibility, "public");
  assert.equal(body.links[0].note, "public note");
  assert.deepEqual(body.links[0].tags, ["搜索"]);
  assert.deepEqual(body.pagination, {
    limit: 100,
    offset: 0,
    returned: 1,
    hasMore: false,
    nextOffset: null,
    nextCursor: null
  });
});

test("admin session signs a 30-day cookie and reports its status", async () => {
  const env = { ADMIN_TOKEN: "secret" };
  const login = await onAdminSessionPost({
    request: jsonRequest(
      "https://site.test/api/admin/session",
      { token: "secret", rememberDevice: true },
      { Origin: "https://site.test" }
    ),
    env
  });
  const cookie = login.headers.get("set-cookie");
  const body = await login.json();

  assert.equal(login.status, 200);
  assert.equal(body.authenticated, true);
  assert.match(cookie, /sparkbox_admin\.v1=/);
  assert.match(cookie, /HttpOnly/);
  assert.match(cookie, /SameSite=Lax/);
  assert.match(cookie, /Max-Age=2592000/);

  const status = await onAdminSessionGet({
    request: new Request("https://site.test/api/admin/session", {
      headers: { Cookie: cookie.split(";")[0] }
    }),
    env
  });
  assert.deepEqual(await status.json(), { authenticated: true, expiresAt: body.expiresAt });
});

test("admin session rejects wrong and tampered cookies and clears on logout", async () => {
  const env = { ADMIN_TOKEN: "secret" };
  const wrong = await onAdminSessionPost({
    request: jsonRequest("https://site.test/api/admin/session", { token: "wrong" }),
    env
  });
  assert.equal(wrong.status, 401);

  const login = await onAdminSessionPost({
    request: jsonRequest("https://site.test/api/admin/session", { token: "secret", rememberDevice: false }),
    env
  });
  const cookie = login.headers.get("set-cookie");
  // 签名末位 base64 字符含填充比特，替换后可能解码出相同字节；
  // 改签名首字符必然改变解码结果，保证篡改真实生效。
  const valueParts = cookie.split(";")[0].split(".");
  valueParts[4] = (valueParts[4][0] === "A" ? "B" : "A") + valueParts[4].slice(1);
  const tampered = valueParts.join(".");
  const status = await onAdminSessionGet({
    request: new Request("https://site.test/api/admin/session", {
      headers: { Cookie: tampered.split(";")[0] }
    }),
    env
  });
  assert.deepEqual(await status.json(), { authenticated: false, expiresAt: null });
  assert.match(status.headers.get("set-cookie") || "", /Max-Age=0/);

  const staleLinks = await onRequestGet({
    request: new Request("https://site.test/api/links", {
      headers: { Cookie: tampered.split(";")[0] }
    }),
    env: { ADMIN_TOKEN: "secret", DB: createFakeDb([makeLinkRow("pub")]) }
  });
  assert.equal(staleLinks.status, 401);
  assert.match(staleLinks.headers.get("set-cookie") || "", /Max-Age=0/);

  const staleNotes = await onNotesGet({
    request: new Request("https://site.test/api/notes", {
      headers: { Cookie: tampered.split(";")[0] }
    }),
    env: { ADMIN_TOKEN: "secret", DB: createFakeDb([], [makeNoteRow("pub-note")]) }
  });
  assert.equal(staleNotes.status, 401);
  assert.match(staleNotes.headers.get("set-cookie") || "", /Max-Age=0/);

  const logout = await onAdminSessionDelete({
    request: new Request("https://site.test/api/admin/session", { method: "DELETE" }),
    env
  });
  assert.equal((await logout.json()).authenticated, false);
  assert.match(logout.headers.get("set-cookie"), /Max-Age=0/);
});

test("cookie-authorized writes require same-origin Origin while Bearer remains compatible", async () => {
  const env = { ADMIN_TOKEN: "secret", DB: createFakeDb() };
  const login = await onAdminSessionPost({
    request: jsonRequest(
      "https://site.test/api/admin/session",
      { token: "secret", rememberDevice: true },
      { Origin: "https://site.test" }
    ),
    env
  });
  const cookie = login.headers.get("set-cookie").split(";")[0];
  const crossOrigin = await onRequestPost({
    request: jsonRequest(
      "https://site.test/api/links",
      { title: "Blocked", url: "https://blocked.example.com/" },
      { Cookie: cookie, Origin: "https://evil.test" }
    ),
    env
  });
  assert.equal(crossOrigin.status, 403);

  const bearer = await onRequestPost({
    request: jsonRequest(
      "https://site.test/api/links",
      { title: "Allowed", url: "https://allowed.example.com/" },
      { Authorization: "Bearer secret" }
    ),
    env
  });
  assert.equal(bearer.status, 201);
});

test("GET /api/links supports optional pagination", async () => {
  const env = {
    DB: createFakeDb([
      makeLinkRow("one"),
      makeLinkRow("private", "private"),
      makeLinkRow("two"),
      makeLinkRow("three"),
      makeLinkRow("four")
    ])
  };

  const response = await onRequestGet({
    request: new Request("https://site.test/api/links?limit=2&offset=1"),
    env
  });
  const body = await response.json();

  assert.equal(response.status, 200);
  assert.deepEqual(body.links.map((link) => link.id), ["two", "three"]);
  assert.equal(body.pagination.limit, 2);
  assert.equal(body.pagination.offset, 1);
  assert.equal(body.pagination.returned, 2);
  assert.equal(body.pagination.hasMore, true);
  assert.equal(body.pagination.nextOffset, 3);
  assert.equal(typeof body.pagination.nextCursor, "string");
});

test("GET /api/links returns private links and notes when admin token is valid", async () => {
  const env = {
    ADMIN_TOKEN: "secret",
    DB: createFakeDb([
      {
        id: "public",
        title: "Public Tool",
        url: "https://public.example.com/",
        host: "public.example.com",
        category: "AI 工具",
        tags_json: "[]",
        description: "",
        note: "public note",
        image_url: "",
        favicon_url: "",
        added_at: "2026-07-03T00:00:00.000Z",
        favorite: 0,
        visibility: "public"
      },
      {
        id: "private",
        title: "Private Tool",
        url: "https://private.example.com/",
        host: "private.example.com",
        category: "AI 工具",
        tags_json: "[]",
        description: "",
        note: "private note",
        image_url: "",
        favicon_url: "",
        added_at: "2026-07-03T00:00:00.000Z",
        favorite: 0,
        visibility: "private"
      }
    ])
  };

  const response = await onRequestGet({
    request: new Request("https://site.test/api/links", {
      headers: { Authorization: "Bearer secret" }
    }),
    env
  });
  const body = await response.json();

  assert.equal(response.status, 200);
  assert.deepEqual(
    body.links.map((link) => [link.id, link.note]),
    [
      ["public", "public note"],
      ["private", "private note"]
    ]
  );
});

test("GET /api/links rejects an invalid admin token", async () => {
  const response = await onRequestGet({
    request: new Request("https://site.test/api/links", {
      headers: { Authorization: "Bearer wrong" }
    }),
    env: { ADMIN_TOKEN: "secret", DB: createFakeDb() }
  });
  const body = await response.json();

  assert.equal(response.status, 401);
  assert.equal(body.error, "Admin token is missing or invalid.");
});

test("POST /api/links requires an admin token", async () => {
  const response = await onRequestPost({
    request: jsonRequest("https://site.test/api/links", {
      title: "Tool",
      url: "https://example.com/"
    }),
    env: { ADMIN_TOKEN: "secret", DB: createFakeDb() }
  });

  assert.equal(response.status, 401);
});

test("POST /api/analyze requires an admin token", async () => {
  const response = await onAnalyzePost({
    request: jsonRequest("https://site.test/api/analyze", {
      url: "https://example.com/"
    }),
    env: { ADMIN_TOKEN: "secret" }
  });

  assert.equal(response.status, 401);
});

test("POST /api/image-import requires an admin token", async () => {
  const form = new FormData();
  form.set("image", new Blob(["fake"], { type: "image/png" }), "shot.png");

  const response = await onImageImportPost({
    request: new Request("https://site.test/api/image-import", {
      method: "POST",
      body: form
    }),
    env: { ADMIN_TOKEN: "secret" }
  });

  assert.equal(response.status, 401);
});

test("POST /api/image-import rejects non-image uploads", async () => {
  const form = new FormData();
  form.set("image", new Blob(["not image"], { type: "text/plain" }), "note.txt");

  const response = await onImageImportPost({
    request: new Request("https://site.test/api/image-import", {
      method: "POST",
      headers: { Authorization: "Bearer secret" },
      body: form
    }),
    env: { ADMIN_TOKEN: "secret", OPENAI_API_KEY: "secret" }
  });
  const body = await response.json();

  assert.equal(response.status, 400);
  assert.match(body.error, /image/i);
});

test("POST /api/image-import returns normalized candidates from OpenAI vision", async () => {
  const form = new FormData();
  form.set("image", new Blob([new Uint8Array([1, 2, 3])], { type: "image/png" }), "shot.png");

  const calls = [];
  const originalFetch = globalThis.fetch;
  globalThis.fetch = async (url, options = {}) => {
    calls.push(String(url));
    const requestBody = JSON.parse(options.body);
    assert.equal(requestBody.model, "vision-model");

    return Response.json({
      output_text: JSON.stringify({
        candidates: [
          {
            title: "OpenAI Docs",
            url: "platform.openai.com/docs",
            category: "AI 工具",
            tags: ["OpenAI", "文档"],
            useCase: "开发",
            description: "OpenAI 官方开发文档。",
            confidence: 0.91,
            sourceText: "platform.openai.com/docs"
          },
          {
            title: "GitHub",
            url: "https://github.com/",
            category: "开发",
            tags: ["代码"],
            useCase: "开发",
            description: "代码托管平台。",
            confidence: 0.88,
            sourceText: "github.com"
          }
        ],
        rejected: [{ text: "Only Name", reason: "missing_url" }]
      })
    });
  };

  try {
    const response = await onImageImportPost({
      request: new Request("https://site.test/api/image-import", {
        method: "POST",
        headers: { Authorization: "Bearer secret" },
        body: form
      }),
      env: {
        ADMIN_TOKEN: "secret",
        OPENAI_API_KEY: "secret",
        OPENAI_MODEL: "vision-model"
      }
    });
    const body = await response.json();

    assert.equal(response.status, 200);
    assert.equal(calls[0], "https://api.openai.com/v1/responses");
    assert.equal(body.candidates.length, 2);
    assert.equal(body.candidates[0].url, "https://platform.openai.com/docs");
    assert.equal(body.candidates[1].url, "https://github.com/");
    assert.equal(body.rejected[0].reason, "missing_url");
  } finally {
    globalThis.fetch = originalFetch;
  }
});

test("POST /api/image-import enriches candidate metadata in parallel", async () => {
  const form = new FormData();
  form.set("image", new Blob([new Uint8Array([1, 2, 3])], { type: "image/png" }), "shot.png");

  let activeMetadataRequests = 0;
  let maxMetadataConcurrency = 0;
  const releaseMetadata = [];
  const originalFetch = globalThis.fetch;
  globalThis.fetch = async (url, options = {}) => {
    const target = String(url);
    if (target.includes("/v1/responses")) {
      return Response.json({
        output_text: JSON.stringify({
          candidates: [
            {
              title: "One",
              url: "https://one.example.com/",
              category: "工具",
              tags: [],
              description: "one",
              confidence: 0.9,
              sourceText: "one.example.com"
            },
            {
              title: "Two",
              url: "https://two.example.com/",
              category: "工具",
              tags: [],
              description: "two",
              confidence: 0.8,
              sourceText: "two.example.com"
            }
          ],
          rejected: []
        })
      });
    }

    activeMetadataRequests += 1;
    maxMetadataConcurrency = Math.max(maxMetadataConcurrency, activeMetadataRequests);
    await new Promise((resolve) => {
      let settled = false;
      const release = () => {
        if (settled) {
          return;
        }
        settled = true;
        resolve();
      };
      releaseMetadata.push(release);
      if (releaseMetadata.length === 2) {
        releaseMetadata.splice(0).forEach((release) => release());
      }
      setTimeout(release, 20);
    });
    activeMetadataRequests -= 1;
    return new Response("<title>Meta</title>", {
      headers: { "content-type": "text/html; charset=utf-8" }
    });
  };

  try {
    const response = await onImageImportPost({
      request: new Request("https://site.test/api/image-import", {
        method: "POST",
        headers: { Authorization: "Bearer secret" },
        body: form
      }),
      env: {
        ADMIN_TOKEN: "secret",
        OPENAI_API_KEY: "secret",
        OPENAI_MODEL: "vision-model"
      }
    });
    const body = await response.json();

    assert.equal(response.status, 200);
    assert.equal(body.candidates.length, 2);
    assert.equal(maxMetadataConcurrency, 2);
  } finally {
    globalThis.fetch = originalFetch;
  }
});

test("PUT /api/links/:id requires an admin token", async () => {
  const response = await onRequestPut({
    request: jsonRequest("https://site.test/api/links/one", {
      title: "Tool",
      url: "https://example.com/"
    }),
    env: { ADMIN_TOKEN: "secret", DB: createFakeDb() },
    params: { id: "one" }
  });

  assert.equal(response.status, 401);
});

test("POST and DELETE /api/links use D1 without an R2 binding", async () => {
  const db = createFakeDb();
  const env = { ADMIN_TOKEN: "secret", DB: db };
  const headers = { Authorization: "Bearer secret" };

  const saveResponse = await onRequestPost({
    request: jsonRequest(
      "https://site.test/api/links",
      {
        title: "Saved Tool",
        url: "https://example.com/",
        category: "写作",
        tags: ["AI", "文档"],
        description: "Useful",
        note: "Saved markdown note",
        favorite: true,
        visibility: "private"
      },
      headers
    ),
    env
  });
  const saveBody = await saveResponse.json();

  assert.equal(saveResponse.status, 201);
  assert.equal(saveBody.link.title, "Saved Tool");
  assert.equal(saveBody.link.note, "Saved markdown note");
  assert.equal(saveBody.link.visibility, "private");
  assert.equal(db.rows.length, 1);

  const deleteResponse = await onRequestDelete({
    request: new Request("https://site.test/api/links/" + saveBody.link.id, { headers }),
    env,
    params: { id: saveBody.link.id }
  });
  const deleteBody = await deleteResponse.json();

  assert.equal(deleteResponse.status, 200);
  assert.equal(deleteBody.deleted, true);
  assert.equal(db.rows.length, 0);
});

test("POST /api/links rejects duplicate URLs without overwriting the original note", async (t) => {
  const db = createSqliteD1(t);
  const env = { ADMIN_TOKEN: "secret", DB: db };
  const headers = { Authorization: "Bearer secret" };

  const created = await onRequestPost({
    request: jsonRequest(
      "https://site.test/api/links",
      {
        title: "First",
        url: "https://example.com/",
        category: "搜索",
        tags: ["旧"],
        note: "old note"
      },
      headers
    ),
    env
  });
  assert.equal(created.status, 201);
  const original = { ...db.sqlite.prepare("SELECT * FROM links").get() };

  const response = await onRequestPost({
    request: jsonRequest(
      "https://site.test/api/links",
      {
        title: "Updated",
        url: "https://example.com/",
        category: "写作",
        tags: ["新"],
        note: "new note",
        visibility: "private"
      },
      headers
    ),
    env
  });
  const body = await response.json();

  assert.equal(response.status, 409);
  assert.equal(body.existingId, original.id);
  assert.equal(db.sqlite.prepare("SELECT COUNT(*) AS count FROM links").get().count, 1);
  assert.deepEqual({ ...db.sqlite.prepare("SELECT * FROM links").get() }, original);
});

test("POST /api/links keeps same-host Azure hash links separate", async () => {
  const db = createFakeDb();
  const env = { ADMIN_TOKEN: "secret", DB: db };
  const headers = { Authorization: "Bearer secret" };

  await onRequestPost({
    request: jsonRequest(
      "https://site.test/api/links",
      {
        id: "azure-home",
        title: "Azure Portal",
        url: "https://portal.azure.com/#home",
        category: "服务器",
        tags: ["azure"],
        visibility: "private"
      },
      headers
    ),
    env
  });
  const response = await onRequestPost({
    request: jsonRequest(
      "https://site.test/api/links",
      {
        id: "azure-cost",
        title: "Azure Cost",
        url: "https://portal.azure.com/#view/Microsoft_Azure_CostManagement/Menu/~/overview",
        category: "服务器",
        tags: ["azure"],
        visibility: "private"
      },
      headers
    ),
    env
  });
  const body = await response.json();

  assert.equal(response.status, 201);
  assert.equal(db.rows.length, 2);
  assert.equal(body.link.id, "azure-cost");
  assert.equal(body.link.url, "https://portal.azure.com/#view/Microsoft_Azure_CostManagement/Menu/~/overview");
  assert.deepEqual(
    db.rows.map((row) => row.url).sort(),
    [
      "https://portal.azure.com/#home",
      "https://portal.azure.com/#view/Microsoft_Azure_CostManagement/Menu/~/overview"
    ].sort()
  );
});

test("PUT /api/links/:id updates an existing remote link URL in place", async () => {
  const db = createFakeDb([
    {
      id: "one",
      title: "Old",
      url: "https://old.example.com/",
      host: "old.example.com",
      category: "旧分类",
      tags_json: "[\"旧\"]",
      description: "old desc",
      note: "old note",
      image_url: "",
      favicon_url: "",
      added_at: "2026-07-03T00:00:00.000Z",
      favorite: 0,
      visibility: "public"
    }
  ]);
  const headers = { Authorization: "Bearer secret" };

  const response = await onRequestPut({
    request: jsonRequest(
      "https://site.test/api/links/one",
      {
        title: "Updated",
        url: "https://new.example.com/path",
        category: "新分类",
        tags: ["新"],
        description: "new desc",
        note: "new note",
        favorite: true,
        visibility: "private"
      },
      headers
    ),
    env: { ADMIN_TOKEN: "secret", DB: db },
    params: { id: "one" }
  });
  const body = await response.json();

  assert.equal(response.status, 200);
  assert.equal(db.rows.length, 1);
  assert.equal(body.link.id, "one");
  assert.equal(body.link.url, "https://new.example.com/path");
  assert.equal(body.link.host, "new.example.com");
  assert.equal(body.link.note, "new note");
  assert.equal(body.link.category, "新分类");
  assert.deepEqual(body.link.tags, ["新"]);
  assert.equal(body.link.visibility, "private");
  assert.equal(db.rows[0].added_at, "2026-07-03T00:00:00.000Z");
});

test("PUT /api/links/:id allows same host with different Azure hash routes", async () => {
  const db = createFakeDb([
    {
      id: "azure-home",
      title: "Azure Portal",
      url: "https://portal.azure.com/#home",
      host: "portal.azure.com",
      category: "服务器",
      tags_json: "[\"azure\"]",
      description: "",
      note: "",
      image_url: "",
      favicon_url: "",
      added_at: "2026-07-03T00:00:00.000Z",
      favorite: 0,
      visibility: "private"
    },
    {
      id: "azure-balance",
      title: "Azure Balance",
      url: "https://portal.azure.com/#view/Microsoft_Azure_Billing/SubscriptionsBlade",
      host: "portal.azure.com",
      category: "服务器",
      tags_json: "[\"azure\"]",
      description: "",
      note: "",
      image_url: "",
      favicon_url: "",
      added_at: "2026-07-03T00:00:01.000Z",
      favorite: 0,
      visibility: "private"
    }
  ]);

  const response = await onRequestPut({
    request: jsonRequest(
      "https://site.test/api/links/azure-home",
      {
        title: "Azure Home Updated",
        url: "https://portal.azure.com/#view/HubsExtension/BrowseResource/resourceType/Microsoft.Resources%2Fsubscriptions",
        category: "服务器",
        tags: ["azure"],
        visibility: "private"
      },
      { Authorization: "Bearer secret" }
    ),
    env: { ADMIN_TOKEN: "secret", DB: db },
    params: { id: "azure-home" }
  });
  const body = await response.json();

  assert.equal(response.status, 200);
  assert.equal(db.rows.length, 2);
  assert.equal(body.link.id, "azure-home");
  assert.equal(
    body.link.url,
    "https://portal.azure.com/#view/HubsExtension/BrowseResource/resourceType/Microsoft.Resources%2Fsubscriptions"
  );
  assert.equal(
    db.rows.find((row) => row.id === "azure-balance").url,
    "https://portal.azure.com/#view/Microsoft_Azure_Billing/SubscriptionsBlade"
  );
});

test("PUT /api/links/:id rejects a URL used by another link", async () => {
  const db = createFakeDb([
    {
      id: "one",
      title: "One",
      url: "https://one.example.com/",
      host: "one.example.com",
      category: "工具",
      tags_json: "[]",
      description: "",
      note: "",
      image_url: "",
      favicon_url: "",
      added_at: "2026-07-03T00:00:00.000Z",
      favorite: 0,
      visibility: "public"
    },
    {
      id: "two",
      title: "Two",
      url: "https://two.example.com/",
      host: "two.example.com",
      category: "工具",
      tags_json: "[]",
      description: "",
      note: "",
      image_url: "",
      favicon_url: "",
      added_at: "2026-07-03T00:00:00.000Z",
      favorite: 0,
      visibility: "public"
    }
  ]);

  const response = await onRequestPut({
    request: jsonRequest(
      "https://site.test/api/links/one",
      {
        title: "One",
        url: "https://two.example.com/",
        category: "工具",
        tags: []
      },
      { Authorization: "Bearer secret" }
    ),
    env: { ADMIN_TOKEN: "secret", DB: db },
    params: { id: "one" }
  });
  const body = await response.json();

  assert.equal(response.status, 409);
  assert.match(body.error, /already saved/);
  assert.equal(db.rows.find((row) => row.id === "one").url, "https://one.example.com/");
});

test("GET /api/notes returns only public notes without admin token", async () => {
  const env = {
    DB: createFakeDb([], [
      {
        id: "public-note",
        title: "Public note",
        content: "visible",
        category: "笔记",
        tags_json: "[\"公开\"]",
        visibility: "public",
        favorite: 0,
        added_at: "2026-07-04T00:00:00.000Z",
        updated_at: "2026-07-04T00:00:00.000Z"
      },
      {
        id: "private-note",
        title: "Private note",
        content: "hidden",
        category: "笔记",
        tags_json: "[\"私有\"]",
        visibility: "private",
        favorite: 0,
        added_at: "2026-07-04T00:00:00.000Z",
        updated_at: "2026-07-04T00:00:00.000Z"
      }
    ])
  };

  const response = await onNotesGet({ env });
  const body = await response.json();

  assert.equal(response.status, 200);
  assert.deepEqual(
    body.notes.map((note) => [note.id, note.content]),
    [["public-note", "visible"]]
  );
  assert.deepEqual(body.pagination, {
    limit: 100,
    offset: 0,
    returned: 1,
    hasMore: false,
    nextOffset: null,
    nextCursor: null
  });
});

test("GET /api/notes supports optional pagination", async () => {
  const env = {
    DB: createFakeDb([], [
      makeNoteRow("one"),
      makeNoteRow("private", "private"),
      makeNoteRow("two"),
      makeNoteRow("three"),
      makeNoteRow("four")
    ])
  };

  const response = await onNotesGet({
    request: new Request("https://site.test/api/notes?limit=2&offset=1"),
    env
  });
  const body = await response.json();

  assert.equal(response.status, 200);
  assert.deepEqual(body.notes.map((note) => note.id), ["two", "three"]);
  assert.equal(body.pagination.limit, 2);
  assert.equal(body.pagination.offset, 1);
  assert.equal(body.pagination.returned, 2);
  assert.equal(body.pagination.hasMore, true);
  assert.equal(body.pagination.nextOffset, 3);
  assert.equal(typeof body.pagination.nextCursor, "string");
});

test("GET /api/notes returns private notes with admin token", async () => {
  const env = {
    ADMIN_TOKEN: "secret",
    DB: createFakeDb([], [
      {
        id: "public-note",
        title: "Public note",
        content: "visible",
        category: "笔记",
        tags_json: "[]",
        visibility: "public",
        favorite: 0,
        added_at: "2026-07-04T00:00:00.000Z",
        updated_at: "2026-07-04T00:00:00.000Z"
      },
      {
        id: "private-note",
        title: "Private note",
        content: "hidden",
        category: "笔记",
        tags_json: "[]",
        visibility: "private",
        favorite: 0,
        added_at: "2026-07-04T00:00:00.000Z",
        updated_at: "2026-07-04T00:00:00.000Z"
      }
    ])
  };

  const response = await onNotesGet({
    request: new Request("https://site.test/api/notes", {
      headers: { Authorization: "Bearer secret" }
    }),
    env
  });
  const body = await response.json();

  assert.equal(response.status, 200);
  assert.deepEqual(body.notes.map((note) => note.id), ["public-note", "private-note"]);
});

test("POST, PUT, and DELETE /api/notes require and use admin token", async () => {
  const db = createFakeDb();
  const env = { ADMIN_TOKEN: "secret", DB: db };
  const headers = { Authorization: "Bearer secret" };

  const unauthorized = await onNotesPost({
    request: jsonRequest("https://site.test/api/notes", {
      title: "Nope",
      content: "hidden"
    }),
    env
  });
  assert.equal(unauthorized.status, 401);

  const createdResponse = await onNotesPost({
    request: jsonRequest(
      "https://site.test/api/notes",
      {
        title: "Draft note",
        content: "markdown body",
        category: "提示词",
        tags: ["写作"],
        visibility: "private",
        favorite: true
      },
      headers
    ),
    env
  });
  const created = await createdResponse.json();
  assert.equal(createdResponse.status, 201);
  assert.equal(created.note.type, "note");
  assert.equal(created.note.content, "markdown body");
  assert.equal(db.notes.length, 1);

  const updatedResponse = await onNotePut({
    request: jsonRequest(
      "https://site.test/api/notes/" + created.note.id,
      {
        title: "Updated note",
        content: "new body",
        category: "资料",
        tags: ["新"],
        visibility: "public"
      },
      headers
    ),
    env,
    params: { id: created.note.id }
  });
  const updated = await updatedResponse.json();
  assert.equal(updatedResponse.status, 200);
  assert.equal(updated.note.title, "Updated note");
  assert.equal(updated.note.visibility, "public");

  const deletedResponse = await onNoteDelete({
    request: new Request("https://site.test/api/notes/" + created.note.id, { headers }),
    env,
    params: { id: created.note.id }
  });
  const deleted = await deletedResponse.json();
  assert.equal(deletedResponse.status, 200);
  assert.equal(deleted.deleted, true);
  assert.equal(db.notes.length, 0);
});

test("PATCH /api/visibility updates links and notes in one batch", async () => {
  const db = createFakeDb(
    [
      {
        id: "link-1",
        title: "Link",
        url: "https://example.com/",
        host: "example.com",
        category: "工具",
        tags_json: "[]",
        description: "",
        note: "",
        image_url: "",
        favicon_url: "",
        added_at: "2026-07-04T00:00:00.000Z",
        favorite: 0,
        visibility: "private"
      }
    ],
    [
      {
        id: "note-1",
        title: "Note",
        content: "body",
        category: "笔记",
        tags_json: "[]",
        visibility: "private",
        favorite: 0,
        added_at: "2026-07-04T00:00:00.000Z",
        updated_at: "2026-07-04T00:00:00.000Z"
      }
    ]
  );
  const env = { ADMIN_TOKEN: "secret", DB: db };

  const unauthorized = await onVisibilityPatch({
    request: jsonRequest("https://site.test/api/visibility", {
      items: [{ type: "link", id: "link-1" }],
      visibility: "public"
    }),
    env
  });
  assert.equal(unauthorized.status, 401);

  const response = await onVisibilityPatch({
    request: jsonRequest(
      "https://site.test/api/visibility",
      {
        items: [
          { type: "link", id: "link-1" },
          { type: "note", id: "note-1" }
        ],
        visibility: "public"
      },
      { Authorization: "Bearer secret" }
    ),
    env
  });
  const body = await response.json();

  assert.equal(response.status, 200);
  assert.equal(body.updated, 2);
  assert.equal(db.rows[0].visibility, "public");
  assert.equal(db.notes[0].visibility, "public");
});

test("PATCH /api/visibility rejects invalid visibility or items", async () => {
  const env = { ADMIN_TOKEN: "secret", DB: createFakeDb() };
  const headers = { Authorization: "Bearer secret" };

  const badVisibility = await onVisibilityPatch({
    request: jsonRequest(
      "https://site.test/api/visibility",
      {
        items: [{ type: "link", id: "link-1" }],
        visibility: "team"
      },
      headers
    ),
    env
  });
  const badVisibilityBody = await badVisibility.json();
  assert.equal(badVisibility.status, 400);
  assert.match(badVisibilityBody.error, /Visibility/);

  const badItems = await onVisibilityPatch({
    request: jsonRequest(
      "https://site.test/api/visibility",
      {
        items: [{ type: "file", id: "x" }],
        visibility: "public"
      },
      headers
    ),
    env
  });
  const badItemsBody = await badItems.json();
  assert.equal(badItems.status, 400);
  assert.match(badItemsBody.error, /Batch items/);
});

function jsonRequest(url, body, headers = {}) {
  return new Request(url, {
    method: "POST",
    headers: {
      "Content-Type": "application/json",
      ...headers
    },
    body: JSON.stringify(body)
  });
}

function createFakeDb(initialRows = [], initialNotes = []) {
  const db = {
    rows: initialRows.slice(),
    notes: initialNotes.slice(),
    prepare(sql) {
      return createStatement(db, sql);
    },
    async batch(statements) {
      const previousRows = structuredClone(db.rows);
      const previousNotes = structuredClone(db.notes);
      try {
        const results = [];
        for (const statement of statements) results.push(await statement.run());
        return results;
      } catch (error) {
        db.rows = previousRows;
        db.notes = previousNotes;
        throw error;
      }
    }
  };
  return db;
}

function makeLinkRow(id, visibility = "public") {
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
    added_at: "2026-07-03T00:00:00.000Z",
    favorite: 0,
    visibility
  };
}

function makeNoteRow(id, visibility = "public") {
  return {
    id,
    title: id,
    content: `${id} content`,
    category: "笔记",
    tags_json: "[]",
    visibility,
    favorite: 0,
    added_at: "2026-07-04T00:00:00.000Z",
    updated_at: "2026-07-04T00:00:00.000Z"
  };
}

function createStatement(db, sql) {
  const statement = {
    values: [],
    bind(...values) {
      this.values = values;
      return this;
    },
    async all() {
      if (/FROM notes/i.test(sql)) {
        const rows = /visibility = 'public'/i.test(sql)
          ? db.notes.filter((row) => (row.visibility || "public") === "public")
          : db.notes.slice();
        return { results: applyPaginationWindow(this, rows, sql) };
      }

      if (!/FROM links/i.test(sql)) {
        throw new Error("Unexpected SQL: " + sql);
      }
      const rows = /visibility = 'public'/i.test(sql)
        ? db.rows.filter((row) => (row.visibility || "public") === "public")
        : db.rows.slice();
      return { results: applyPaginationWindow(this, rows, sql) };
    },
    async first() {
      if (/FROM notes/i.test(sql)) {
        const id = this.values[0];
        return db.notes.find((row) => row.id === id) || null;
      }

      if (/WHERE url = \? AND id <> \?/i.test(sql)) {
        const [url, id] = this.values;
        return db.rows.find((row) => row.url === url && row.id !== id) || null;
      }

      if (/WHERE id = \?/i.test(sql)) {
        const id = this.values[0];
        return db.rows.find((row) => row.id === id) || null;
      }

      const url = this.values[0];
      return db.rows.find((row) => row.url === url) || null;
    },
    async run() {
      if (/INSERT INTO links/i.test(sql)) {
        const [
          id,
          title,
          url,
          host,
          category,
          tagsJson,
          description,
          note,
          useCase,
          imageUrl,
          faviconUrl,
          addedAt,
          favorite,
          visibility
        ] = this.values;
        const existingIndex = db.rows.findIndex((row) => row.url === url);
        const row = {
          id,
          title,
          url,
          host,
          category,
          tags_json: tagsJson,
          description,
          note,
          use_case: useCase || "",
          image_url: imageUrl,
          favicon_url: faviconUrl,
          added_at: addedAt,
          favorite,
          visibility
        };

        if (existingIndex >= 0) {
          db.rows[existingIndex] = { ...db.rows[existingIndex], ...row };
        } else {
          db.rows.push(row);
        }
        return { meta: { changes: 1 } };
      }

      if (/INSERT INTO notes/i.test(sql)) {
        const [id, title, content, category, tagsJson, useCase, visibility, favorite, addedAt, updatedAt] =
          this.values;
        db.notes.push({
          id,
          title,
          content,
          category,
          tags_json: tagsJson,
          use_case: useCase || "",
          visibility,
          favorite,
          added_at: addedAt,
          updated_at: updatedAt
        });
        return { meta: { changes: 1 } };
      }

      if (/UPDATE links SET/i.test(sql)) {
        if (/json_each/i.test(sql)) {
          const [visibility, idsJson] = this.values;
          const ids = new Set(JSON.parse(idsJson));
          let changes = 0;
          db.rows = db.rows.map((row) => {
            if (!ids.has(row.id)) return row;
            changes += 1;
            return { ...row, visibility };
          });
          return { meta: { changes } };
        }
        if (this.values.length === 2) {
          const [visibility, id] = this.values;
          const existingIndex = db.rows.findIndex((row) => row.id === id);
          if (existingIndex < 0) {
            return { meta: { changes: 0 } };
          }
          db.rows[existingIndex] = { ...db.rows[existingIndex], visibility };
          return { meta: { changes: 1 } };
        }

        const [
          title,
          url,
          host,
          category,
          tagsJson,
          description,
          note,
          useCase,
          imageUrl,
          faviconUrl,
          favorite,
          visibility,
          id
        ] = this.values;
        const existingIndex = db.rows.findIndex((row) => row.id === id);
        if (existingIndex < 0) {
          return { meta: { changes: 0 } };
        }
        db.rows[existingIndex] = {
          ...db.rows[existingIndex],
          title,
          url,
          host,
          category,
          tags_json: tagsJson,
          description,
          note,
          use_case: useCase || "",
          image_url: imageUrl,
          favicon_url: faviconUrl,
          favorite,
          visibility
        };
        return { meta: { changes: 1 } };
      }

      if (/UPDATE notes SET/i.test(sql)) {
        if (/json_each/i.test(sql)) {
          const [visibility, updatedAt, idsJson] = this.values;
          const ids = new Set(JSON.parse(idsJson));
          let changes = 0;
          db.notes = db.notes.map((row) => {
            if (!ids.has(row.id)) return row;
            changes += 1;
            return { ...row, visibility, updated_at: updatedAt };
          });
          return { meta: { changes } };
        }
        if (this.values.length === 3) {
          const [visibility, updatedAt, id] = this.values;
          const existingIndex = db.notes.findIndex((row) => row.id === id);
          if (existingIndex < 0) {
            return { meta: { changes: 0 } };
          }
          db.notes[existingIndex] = { ...db.notes[existingIndex], visibility, updated_at: updatedAt };
          return { meta: { changes: 1 } };
        }

        const [title, content, category, tagsJson, useCase, visibility, favorite, updatedAt, id] =
          this.values;
        const existingIndex = db.notes.findIndex((row) => row.id === id);
        if (existingIndex < 0) {
          return { meta: { changes: 0 } };
        }
        db.notes[existingIndex] = {
          ...db.notes[existingIndex],
          title,
          content,
          category,
          tags_json: tagsJson,
          use_case: useCase || "",
          visibility,
          favorite,
          updated_at: updatedAt
        };
        return { meta: { changes: 1 } };
      }

      if (/DELETE FROM links/i.test(sql)) {
        const id = this.values[0];
        const before = db.rows.length;
        db.rows = db.rows.filter((row) => row.id !== id);
        return { meta: { changes: before - db.rows.length } };
      }

      if (/DELETE FROM notes/i.test(sql)) {
        const id = this.values[0];
        const before = db.notes.length;
        db.notes = db.notes.filter((row) => row.id !== id);
        return { meta: { changes: before - db.notes.length } };
      }

      throw new Error("Unexpected SQL: " + sql);
    }
  };

  return statement;
}

function applyPaginationWindow(statement, rows, sql) {
  if (!/LIMIT \? OFFSET \?/i.test(sql)) {
    return rows;
  }

  const [limit, offset] = statement.values;
  return rows.slice(offset, offset + limit);
}

test("POST /api/check-links requires an admin token", async () => {
  const response = await onCheckLinksPost({
    request: jsonRequest("https://site.test/api/check-links", { urls: ["https://example.com/"] }),
    env: { ADMIN_TOKEN: "secret" }
  });
  assert.equal(response.status, 401);
});

test("POST /api/check-links checks unique http urls and falls back to GET", async () => {
  const originalFetch = globalThis.fetch;
  const calls = [];
  globalThis.fetch = async (url, options = {}) => {
    calls.push({ url: String(url), method: options.method });
    if (String(url).includes("head-405")) {
      return { status: options.method === "HEAD" ? 405 : 200 };
    }
    if (String(url).includes("dead")) {
      throw new Error("network down");
    }
    return { status: 200 };
  };
  try {
    const response = await onCheckLinksPost({
      request: jsonRequest(
        "https://site.test/api/check-links",
        { urls: ["https://ok.example.com/", "https://ok.example.com/", "https://dead.example.com/", "https://head-405.example.com/", "not-a-url", "ftp://nope.example.com/"] },
        { Authorization: "Bearer secret" }
      ),
      env: { ADMIN_TOKEN: "secret" }
    });
    const body = await response.json();
    assert.equal(response.status, 200);
    assert.equal(body.results.length, 3);
    const okResult = body.results.find((item) => item.url === "https://ok.example.com/");
    assert.equal(okResult.ok, true);
    assert.equal(okResult.status, 200);
    const deadResult = body.results.find((item) => item.url === "https://dead.example.com/");
    assert.equal(deadResult.ok, false);
    assert.equal(deadResult.status, 0);
    const fallbackResult = body.results.find((item) => item.url === "https://head-405.example.com/");
    assert.equal(fallbackResult.ok, true);
    assert.equal(fallbackResult.status, 200);
    assert.ok(calls.some((call) => call.url.includes("head-405") && call.method === "GET"));
    assert.ok(!calls.some((call) => !call.url.startsWith("https://")));
  } finally {
    globalThis.fetch = originalFetch;
  }
});

test("admin login locks the source ip after five failures", async (t) => {
  const env = { ADMIN_TOKEN: "secret", DB: createSqliteD1(t) };
  const headers = { "CF-Connecting-IP": "203.0.113.7" };

  for (let attempt = 0; attempt < 5; attempt += 1) {
    const failed = await onAdminSessionPost({
      request: jsonRequest("https://site.test/api/admin/session", { token: "wrong" }, headers),
      env
    });
    assert.equal(failed.status, 401);
  }

  // 正确口令也会被锁定拒绝，返回 429 和中文提示。
  const locked = await onAdminSessionPost({
    request: jsonRequest("https://site.test/api/admin/session", { token: "secret" }, headers),
    env
  });
  assert.equal(locked.status, 429);
  const lockedBody = await locked.json();
  assert.match(lockedBody.error, /失败次数过多/);

  // 其他来源不受影响。
  const otherIp = await onAdminSessionPost({
    request: jsonRequest(
      "https://site.test/api/admin/session",
      { token: "secret", rememberDevice: false },
      { "CF-Connecting-IP": "198.51.100.9" }
    ),
    env
  });
  assert.equal(otherIp.status, 200);
});

test("successful login clears previous failures for the source ip", async (t) => {
  const env = { ADMIN_TOKEN: "secret", DB: createSqliteD1(t) };
  const headers = { "CF-Connecting-IP": "203.0.113.8" };

  for (let attempt = 0; attempt < 3; attempt += 1) {
    await onAdminSessionPost({
      request: jsonRequest("https://site.test/api/admin/session", { token: "wrong" }, headers),
      env
    });
  }
  const ok = await onAdminSessionPost({
    request: jsonRequest("https://site.test/api/admin/session", { token: "secret", rememberDevice: false }, headers),
    env
  });
  assert.equal(ok.status, 200);

  // 成功后失败计数已清零：再错 5 次中前 4 次仍是 401，第 5 次上锁，第 6 次才看到 429。
  for (let attempt = 0; attempt < 5; attempt += 1) {
    const failed = await onAdminSessionPost({
      request: jsonRequest("https://site.test/api/admin/session", { token: "wrong" }, headers),
      env
    });
    assert.equal(failed.status, 401);
  }
  const lockedAgain = await onAdminSessionPost({
    request: jsonRequest("https://site.test/api/admin/session", { token: "wrong" }, headers),
    env
  });
  assert.equal(lockedAgain.status, 429);
});
