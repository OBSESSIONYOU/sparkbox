import test from "node:test";
import assert from "node:assert/strict";

import { buildDailyWords, getDailyData } from "../functions/_lib/daily.mjs";
import { onRequestGet as onDailyGet } from "../functions/api/daily.js";

test("GET /api/daily uses current D1 cache without fetching external sources", async () => {
  const db = createDailyFakeDb([
    cacheRow("2026-07-04", "github:ai", [
      { fullName: "cached/repo", url: "https://github.com/cached/repo", originalSummary: "Cached repo summary." }
    ]),
    cacheRow("2026-07-04", "papers:ai", [
      { title: "Cached Paper", url: "https://arxiv.org/abs/1", originalSummary: "Cached paper summary." }
    ]),
    cacheRow("2026-07-04", "words", buildDailyWords("2026-07-04"))
  ]);
  let fetchCalls = 0;

  const data = await getDailyData(
    { DB: db },
    {
      now: new Date("2026-07-04T08:00:00+08:00"),
      fetcher: async () => {
        fetchCalls += 1;
        throw new Error("should not fetch");
      }
    }
  );

  assert.equal(fetchCalls, 0);
  assert.equal(data.dateKey, "2026-07-04");
  assert.equal(data.topic, "ai");
  assert.equal(data.cache.github, "hit");
  assert.equal(data.cache.words, "hit");
  assert.equal(data.github[0].fullName, "cached/repo");
  assert.ok(data.words.cet4.length > 10);
});

test("GET /api/daily falls back to latest D1 cache when external sources fail", async () => {
  const db = createDailyFakeDb([
    cacheRow("2026-07-03", "github:robotics", [{ fullName: "old/repo", url: "https://github.com/old/repo" }]),
    cacheRow("2026-07-03", "papers:robotics", [{ title: "Old Paper", url: "https://arxiv.org/abs/2" }])
  ]);

  const data = await getDailyData(
    { DB: db },
    {
      now: new Date("2026-07-04T08:00:00+08:00"),
      topic: "robotics",
      fetcher: async () => {
        throw new Error("network blocked");
      }
    }
  );

  assert.equal(data.cache.github, "stale");
  assert.equal(data.cache.papers, "stale");
  assert.equal(data.topic, "robotics");
  assert.equal(data.github[0].fullName, "old/repo");
  assert.equal(data.papers[0].title, "Old Paper");
  assert.ok(data.words.cet4.length >= 10);
  assert.equal(db.rows.some((row) => row.source === "words" && row.date_key === "2026-07-04"), true);
});

test("daily route returns public JSON payload", async () => {
  const today = getShanghaiDateKey(new Date());
  const db = createDailyFakeDb([
    cacheRow(today, "github:robotics", [{ fullName: "robot/repo", url: "https://github.com/robot/repo" }]),
    cacheRow(today, "papers:robotics", [{ title: "Robot Paper", url: "https://arxiv.org/abs/3" }]),
    cacheRow(today, "words", {
      dateKey: today,
      cet4: [],
      cet6: [],
      examWindow: "2026年12月"
    })
  ]);

  const response = await onDailyGet({
    request: new Request("https://site.test/api/daily?topic=robotics"),
    env: { DB: db }
  });
  const body = await response.json();

  assert.equal(response.status, 200);
  assert.equal(body.dateKey, today);
  assert.equal(body.topic, "robotics");
  assert.equal(body.github[0].fullName, "robot/repo");
  assert.equal(body.papers[0].title, "Robot Paper");
});

test("daily route rejects public force refresh without admin token", async () => {
  const response = await onDailyGet({
    request: new Request("https://site.test/api/daily?topic=robotics&refresh=1"),
    env: { ADMIN_TOKEN: "secret", DB: createDailyFakeDb() }
  });
  const body = await response.json();

  assert.equal(response.status, 401);
  assert.match(body.error, /Admin token/);
});

test("daily route uses short public cache but keeps admin responses private", async () => {
  const today = "2026-07-04";
  const db = createDailyFakeDb([
    cacheRow(today, "github:agent", [{ fullName: "agent/repo", url: "https://github.com/agent/repo" }]),
    cacheRow(today, "papers:agent", [{ title: "Agent Paper", url: "https://arxiv.org/abs/1" }]),
    cacheRow(today, "words", buildDailyWords(today))
  ]);

  const publicResponse = await onDailyGet({
    request: new Request("https://site.test/api/daily?topic=agent"),
    env: { ADMIN_TOKEN: "secret", DB: db },
    params: {},
    data: {},
    waitUntil: () => {}
  });
  const adminResponse = await onDailyGet({
    request: new Request("https://site.test/api/daily?topic=agent", {
      headers: { Authorization: "Bearer secret" }
    }),
    env: { ADMIN_TOKEN: "secret", DB: db },
    params: {},
    data: {},
    waitUntil: () => {}
  });

  assert.match(publicResponse.headers.get("Cache-Control") || "", /public/);
  assert.match(publicResponse.headers.get("Cache-Control") || "", /max-age=300/);
  assert.equal(adminResponse.headers.get("Cache-Control"), "no-store");
});

test("daily route serves only cached topic data for public uncached custom topics", async () => {
  const originalFetch = globalThis.fetch;
  let fetchCalls = 0;
  globalThis.fetch = async () => {
    fetchCalls += 1;
    throw new Error("public route should not fetch uncached topic");
  };

  try {
    const response = await onDailyGet({
      request: new Request("https://site.test/api/daily?topic=expensive-new-topic"),
      env: { DB: createDailyFakeDb() }
    });
    const body = await response.json();

    assert.equal(response.status, 200);
    assert.equal(fetchCalls, 0);
    assert.equal(body.topic, "expensive-new-topic");
    assert.equal(body.cache.github, "empty");
    assert.equal(body.cache.papers, "empty");
    assert.deepEqual(body.github, []);
    assert.deepEqual(body.papers, []);
    assert.ok(body.words.cet4.length >= 10);
  } finally {
    globalThis.fetch = originalFetch;
  }
});

test("daily route allows admins to generate uncached custom topics", async () => {
  const originalFetch = globalThis.fetch;
  let fetchCalls = 0;
  globalThis.fetch = async (url) => {
    fetchCalls += 1;
    const textUrl = String(url);
    if (textUrl.includes("api.github.com/search/repositories")) {
      return jsonResponse({
        items: [
          {
            id: 9,
            full_name: "custom/generated",
            name: "generated",
            description: "Generated custom topic repository.",
            html_url: "https://github.com/custom/generated",
            stargazers_count: 88,
            language: "JavaScript",
            updated_at: "2026-07-04T00:00:00Z",
            fork: false,
            archived: false,
            owner: { login: "custom" }
          }
        ]
      });
    }
    if (textUrl.includes("export.arxiv.org/api/query")) {
      return new Response(
        `<?xml version="1.0"?><feed><entry><id>https://arxiv.org/abs/2607.00008</id><title>Custom Topic Paper</title><summary>Custom topic paper summary.</summary><published>2026-07-04T00:00:00Z</published></entry></feed>`,
        { status: 200 }
      );
    }
    throw new Error("Unexpected fetch " + textUrl);
  };

  try {
    const response = await onDailyGet({
      request: new Request("https://site.test/api/daily?topic=custom", {
        headers: { Authorization: "Bearer secret" }
      }),
      env: { ADMIN_TOKEN: "secret", DB: createDailyFakeDb() }
    });
    const body = await response.json();

    assert.equal(response.status, 200);
    assert.ok(fetchCalls > 0);
    assert.equal(body.cache.github, "generated");
    assert.equal(body.github[0].fullName, "custom/generated");
  } finally {
    globalThis.fetch = originalFetch;
  }
});

test("GET /api/daily prunes old daily cache rows", async () => {
  const db = createDailyFakeDb([
    cacheRow("2026-04-01", "github:ai", [{ fullName: "old/repo", url: "https://github.com/old/repo" }]),
    cacheRow("2026-04-01", "papers:ai", [{ title: "Old Paper", url: "https://arxiv.org/abs/old" }]),
    cacheRow("2026-07-04", "github:ai", [{ fullName: "fresh/repo", url: "https://github.com/fresh/repo" }]),
    cacheRow("2026-07-04", "papers:ai", [{ title: "Fresh Paper", url: "https://arxiv.org/abs/fresh" }]),
    cacheRow("2026-07-04", "words", buildDailyWords("2026-07-04"))
  ]);

  const data = await getDailyData(
    { DB: db },
    {
      now: new Date("2026-07-04T08:00:00+08:00"),
      fetcher: async () => {
        throw new Error("cache hit should not fetch");
      }
    }
  );

  assert.equal(data.cache.github, "hit");
  assert.equal(db.rows.some((row) => row.date_key === "2026-04-01"), false);
  assert.equal(db.deletedBefore, "2026-05-05");
});

test("daily route allows force refresh with admin token", async () => {
  const originalFetch = globalThis.fetch;
  let fetchCalls = 0;
  globalThis.fetch = async (url) => {
    fetchCalls += 1;
    const textUrl = String(url);
    if (textUrl.includes("api.github.com/search/repositories")) {
      return jsonResponse({
        items: [
          {
            id: 1,
            full_name: "robotics/admin-refresh",
            name: "admin-refresh",
            description: "Admin refreshed robotics repository.",
            html_url: "https://github.com/robotics/admin-refresh",
            stargazers_count: 55,
            language: "TypeScript",
            updated_at: "2026-07-04T00:00:00Z",
            fork: false,
            archived: false,
            owner: { login: "robotics" }
          }
        ]
      });
    }
    if (textUrl.includes("export.arxiv.org/api/query")) {
      return new Response(
        `<?xml version="1.0"?><feed><entry><id>https://arxiv.org/abs/2607.00004</id><title>Admin Refresh Paper</title><summary>Admin refresh paper summary.</summary><published>2026-07-04T00:00:00Z</published></entry></feed>`,
        { status: 200 }
      );
    }
    throw new Error("Unexpected fetch " + textUrl);
  };

  try {
    const response = await onDailyGet({
      request: new Request("https://site.test/api/daily?topic=robotics&refresh=1", {
        headers: { Authorization: "Bearer secret" }
      }),
      env: { ADMIN_TOKEN: "secret", DB: createDailyFakeDb() }
    });
    const body = await response.json();

    assert.equal(response.status, 200);
    assert.equal(body.cache.github, "refreshed");
    assert.equal(body.cache.papers, "refreshed");
    assert.equal(body.github[0].fullName, "robotics/admin-refresh");
    assert.ok(fetchCalls >= 2);
  } finally {
    globalThis.fetch = originalFetch;
  }
});

test("GET /api/daily upgrades old eight-word cache payloads", async () => {
  const oldWords = {
    dateKey: "2026-07-04",
    cet4: [
      { word: "depend", meaning: "依赖" },
      { word: "domestic", meaning: "国内的" },
      { word: "encourage", meaning: "鼓励" },
      { word: "expert", meaning: "专家" },
      { word: "generation", meaning: "一代" },
      { word: "include", meaning: "包括" },
      { word: "knowledge", meaning: "知识" },
      { word: "modern", meaning: "现代的" }
    ],
    cet6: [
      { word: "acknowledge", meaning: "承认" },
      { word: "adequate", meaning: "足够的" },
      { word: "adjacent", meaning: "邻近的" },
      { word: "aggregate", meaning: "总计" },
      { word: "ambiguous", meaning: "模糊的" },
      { word: "analogous", meaning: "类似的" },
      { word: "arbitrary", meaning: "任意的" },
      { word: "coherent", meaning: "连贯的" }
    ],
    examWindow: "2026年12月"
  };
  const db = createDailyFakeDb([
    cacheRow("2026-07-04", "github:ai", [{ fullName: "cached/repo", url: "https://github.com/cached/repo" }]),
    cacheRow("2026-07-04", "papers:ai", [{ title: "Cached Paper", url: "https://arxiv.org/abs/1" }]),
    cacheRow("2026-07-04", "words", oldWords)
  ]);

  const data = await getDailyData(
    { DB: db },
    {
      now: new Date("2026-07-04T08:00:00+08:00"),
      fetcher: async () => {
        throw new Error("external fetch should not be needed");
      }
    }
  );

  assert.equal(data.cache.words, "upgraded");
  assert.ok(data.words.cet4.length > 10);
  assert.ok(data.words.cet6.length > 10);
  assert.equal(db.rows.some((row) => row.source === "words" && row.payload_json.includes("performance")), true);
});

test("GET /api/daily enriches github and papers with Chinese introductions", async () => {
  const db = createDailyFakeDb([]);
  let introCalls = 0;

  const data = await getDailyData(
    {
      DB: db,
      OPENAI_API_KEY: "secret",
      OPENAI_BASE_URL: "https://openai.test/v1",
      OPENAI_API_MODE: "chat",
      OPENAI_MODEL: "test-model"
    },
    {
      now: new Date("2026-07-04T08:00:00+08:00"),
      topic: "robotics",
      fetcher: async (url, init = {}) => {
        const textUrl = String(url);
        if (textUrl.includes("api.github.com/search/repositories")) {
          return jsonResponse({
            items: [
              {
                id: 101,
                full_name: "robotics/agent-kit",
                name: "agent-kit",
                description: "A toolkit for building robotics agents.",
                html_url: "https://github.com/robotics/agent-kit",
                stargazers_count: 120,
                language: "Python",
                updated_at: "2026-07-04T00:00:00Z",
                fork: false,
                archived: false,
                owner: { login: "robotics" }
              }
            ]
          });
        }
        if (textUrl.includes("export.arxiv.org/api/query")) {
          return new Response(
            `<?xml version="1.0"?><feed><entry><id>https://arxiv.org/abs/2607.00001</id><title>Robot Agents</title><summary>Robotics agents that plan and act.</summary><published>2026-07-04T00:00:00Z</published><author><name>Ada Robot</name></author></entry></feed>`,
            { status: 200 }
          );
        }
        if (textUrl.includes("openai.test/v1/chat/completions")) {
          introCalls += 1;
          const request = init.body || "";
          return jsonResponse({
            choices: [
              {
                message: {
                  content: JSON.stringify({
                    items: request && String(request).includes("robotics/agent-kit")
                      ? [
                          {
                            id: "101",
                            introZh: "这是一个面向机器人智能体开发的工具包，适合用来探索机器人任务规划、执行链路和代理式控制流程。",
                            reasonZh: "它把机器人和 agent 工程结合起来，适合跟踪实践方向。"
                          }
                        ]
                      : [
                          {
                            id: "https://arxiv.org/abs/2607.00001",
                            introZh: "这篇论文关注机器人智能体如何规划并执行任务，适合了解具身智能和自主决策相关研究进展。",
                            reasonZh: "主题贴近机器人领域搜索词，摘要也和规划执行相关。"
                          }
                        ]
                  })
                }
              }
            ]
          });
        }
        throw new Error("Unexpected fetch " + textUrl);
      }
    }
  );

  assert.equal(introCalls, 2);
  assert.equal(data.github[0].introZh.includes("机器人智能体"), true);
  assert.equal(data.github[0].reasonZh.includes("实践方向"), true);
  assert.equal(data.github[0].originalSummary, "A toolkit for building robotics agents.");
  assert.equal(data.papers[0].introZh.includes("机器人智能体"), true);
  assert.equal(data.papers[0].originalSummary, "Robotics agents that plan and act.");
  assert.equal(db.rows.some((row) => row.source === "github:robotics" && row.payload_json.includes("introZh")), true);
});

test("GET /api/daily upgrades cached items that have summaries but no Chinese intro", async () => {
  const db = createDailyFakeDb([
    cacheRow("2026-07-04", "github:robotics", [
      {
        id: "cached-repo",
        fullName: "robotics/cached-kit",
        url: "https://github.com/robotics/cached-kit",
        originalSummary: "Cached robotics toolkit summary.",
        introZh: "",
        reasonZh: ""
      }
    ]),
    cacheRow("2026-07-04", "papers:robotics", [
      {
        id: "paper-1",
        title: "Cached Robot Paper",
        url: "https://arxiv.org/abs/2607.00003",
        originalSummary: "Cached robotics paper summary.",
        introZh: "",
        reasonZh: ""
      }
    ])
  ]);
  let introCalls = 0;

  const data = await getDailyData(
    {
      DB: db,
      OPENAI_API_KEY: "secret",
      OPENAI_BASE_URL: "https://openai.test/v1",
      OPENAI_API_MODE: "chat",
      OPENAI_MODEL: "test-model"
    },
    {
      now: new Date("2026-07-04T08:00:00+08:00"),
      topic: "robotics",
      fetcher: async (url, init = {}) => {
        const textUrl = String(url);
        if (textUrl.includes("openai.test/v1/chat/completions")) {
          introCalls += 1;
          const request = String(init.body || "");
          return jsonResponse({
            choices: [
              {
                message: {
                  content: JSON.stringify({
                    items: request.includes("cached-repo")
                      ? [
                          {
                            id: "cached-repo",
                            introZh: "这是缓存中的机器人项目介绍，适合快速判断它是否值得收藏和后续跟踪。",
                            reasonZh: "旧缓存缺少中文介绍，需要补齐后再展示。"
                          }
                        ]
                      : [
                          {
                            id: "paper-1",
                            introZh: "这是缓存中的机器人论文介绍，适合先看摘要判断研究方向是否匹配。",
                            reasonZh: "旧论文缓存也需要补齐中文说明。"
                          }
                        ]
                  })
                }
              }
            ]
          });
        }
        throw new Error("Only OpenAI should be called for cached upgrades.");
      }
    }
  );

  assert.equal(introCalls, 2);
  assert.equal(data.cache.github, "upgraded");
  assert.equal(data.cache.papers, "upgraded");
  assert.equal(data.github[0].introZh.includes("缓存中的机器人项目"), true);
  assert.equal(data.papers[0].introZh.includes("缓存中的机器人论文"), true);
  assert.equal(db.rows.some((row) => row.source === "github:robotics" && row.payload_json.includes("旧缓存缺少中文介绍")), true);
});

test("GET /api/daily keeps public results when OpenAI key is missing", async () => {
  const db = createDailyFakeDb([]);

  const data = await getDailyData(
    { DB: db },
    {
      now: new Date("2026-07-04T08:00:00+08:00"),
      topic: "robotics",
      fetcher: async (url) => {
        const textUrl = String(url);
        if (textUrl.includes("api.github.com/search/repositories")) {
          return jsonResponse({
            items: [
              {
                id: 202,
                full_name: "robotics/no-key",
                name: "no-key",
                description: "A robotics project without AI enrichment.",
                html_url: "https://github.com/robotics/no-key",
                stargazers_count: 40,
                language: "TypeScript",
                updated_at: "2026-07-04T00:00:00Z",
                fork: false,
                archived: false,
                owner: { login: "robotics" }
              }
            ]
          });
        }
        if (textUrl.includes("export.arxiv.org/api/query")) {
          return new Response(
            `<?xml version="1.0"?><feed><entry><id>https://arxiv.org/abs/2607.00002</id><title>No Key Paper</title><summary>Fallback paper summary.</summary><published>2026-07-04T00:00:00Z</published></entry></feed>`,
            { status: 200 }
          );
        }
        throw new Error("OpenAI should not be called without a key.");
      }
    }
  );

  assert.equal(data.github[0].introZh, "");
  assert.equal(data.github[0].originalSummary, "A robotics project without AI enrichment.");
  assert.equal(data.papers[0].introZh, "");
  assert.equal(data.papers[0].originalSummary, "Fallback paper summary.");
});

function cacheRow(dateKey, source, payload) {
  return {
    id: `${dateKey}:${source}`,
    date_key: dateKey,
    source,
    payload_json: JSON.stringify(payload),
    updated_at: "2026-07-04T00:00:00.000Z"
  };
}

function jsonResponse(payload, status = 200) {
  return new Response(JSON.stringify(payload), {
    status,
    headers: { "content-type": "application/json" }
  });
}

function getShanghaiDateKey(date) {
  const parts = new Intl.DateTimeFormat("en-CA", {
    timeZone: "Asia/Shanghai",
    year: "numeric",
    month: "2-digit",
    day: "2-digit"
  }).formatToParts(date);
  const values = Object.fromEntries(parts.map((part) => [part.type, part.value]));
  return `${values.year}-${values.month}-${values.day}`;
}

function createDailyFakeDb(rows = []) {
  const db = {
    rows: rows.slice(),
    prepare(sql) {
      return createDailyStatement(db, sql);
    }
  };
  return db;
}

function createDailyStatement(db, sql) {
  return {
    values: [],
    bind(...values) {
      this.values = values;
      return this;
    },
    async all() {
      if (/FROM daily_cache WHERE date_key = \?/i.test(sql)) {
        const dateKey = this.values[0];
        return { results: db.rows.filter((row) => row.date_key === dateKey) };
      }
      throw new Error("Unexpected SQL: " + sql);
    },
    async first() {
      if (/FROM daily_cache WHERE source = \?/i.test(sql)) {
        const source = this.values[0];
        return (
          db.rows
            .filter((row) => row.source === source)
            .sort((a, b) => b.date_key.localeCompare(a.date_key))[0] || null
        );
      }
      throw new Error("Unexpected SQL: " + sql);
    },
    async run() {
      if (/DELETE FROM daily_cache WHERE date_key < \?/i.test(sql)) {
        const beforeDateKey = this.values[0];
        db.deletedBefore = beforeDateKey;
        const beforeCount = db.rows.length;
        db.rows = db.rows.filter((row) => row.date_key >= beforeDateKey);
        return { meta: { changes: beforeCount - db.rows.length } };
      }
      if (/INSERT INTO daily_cache/i.test(sql)) {
        const [id, dateKey, source, payloadJson, updatedAt] = this.values;
        const existingIndex = db.rows.findIndex((row) => row.date_key === dateKey && row.source === source);
        const row = {
          id,
          date_key: dateKey,
          source,
          payload_json: payloadJson,
          updated_at: updatedAt
        };
        if (existingIndex >= 0) {
          db.rows[existingIndex] = row;
        } else {
          db.rows.push(row);
        }
        return { meta: { changes: 1 } };
      }
      throw new Error("Unexpected SQL: " + sql);
    }
  };
}

test("daily radar sends the configured GitHub token to the search API", async () => {
  const originalFetch = globalThis.fetch;
  const seenAuth = [];
  globalThis.fetch = async (url, options = {}) => {
    const textUrl = String(url);
    if (textUrl.includes("api.github.com/search/repositories")) {
      seenAuth.push(options.headers && options.headers.Authorization);
      return jsonResponse({ items: [] });
    }
    if (textUrl.includes("export.arxiv.org")) {
      return new Response(`<?xml version="1.0"?><feed></feed>`, { status: 200 });
    }
    if (textUrl.includes("huggingface.co/api/daily_papers")) {
      return jsonResponse([]);
    }
    throw new Error("Unexpected fetch " + textUrl);
  };
  try {
    await getDailyData(
      { DB: createDailyFakeDb(), GITHUB_TOKEN: "gh-token-123" },
      { topic: "vla", now: new Date("2026-08-23T12:00:00Z") }
    );
    assert.equal(seenAuth.length, 2);
    assert.ok(seenAuth.every((value) => value === "Bearer gh-token-123"));
  } finally {
    globalThis.fetch = originalFetch;
  }
});

test("daily radar keeps empty results out of the cache so the next call retries", async () => {
  const originalFetch = globalThis.fetch;
  let githubCalls = 0;
  globalThis.fetch = async (url) => {
    const textUrl = String(url);
    if (textUrl.includes("api.github.com/search/repositories")) {
      githubCalls += 1;
      return jsonResponse({ items: [] });
    }
    if (textUrl.includes("export.arxiv.org")) {
      return new Response(`<?xml version="1.0"?><feed></feed>`, { status: 200 });
    }
    if (textUrl.includes("huggingface.co/api/daily_papers")) {
      return jsonResponse([]);
    }
    throw new Error("Unexpected fetch " + textUrl);
  };
  try {
    const env = { DB: createDailyFakeDb() };
    const options = { topic: "empty-topic", now: new Date("2026-08-23T12:00:00Z") };
    const first = await getDailyData(env, options);
    assert.equal(first.github.length, 0);
    assert.equal(first.cache.github, "generated");
    const callsAfterFirst = githubCalls;

    const second = await getDailyData(env, options);
    assert.equal(second.github.length, 0);
    assert.ok(githubCalls > callsAfterFirst, "empty results must not be served from cache");
  } finally {
    globalThis.fetch = originalFetch;
  }
});

test("daily radar keeps topic terms for AI topics in the arxiv query", async () => {
  const originalFetch = globalThis.fetch;
  const arxivQueries = [];
  globalThis.fetch = async (url) => {
    const textUrl = String(url);
    if (textUrl.includes("api.github.com/search/repositories")) {
      return jsonResponse({ items: [] });
    }
    if (textUrl.includes("export.arxiv.org/api/query")) {
      arxivQueries.push(decodeURIComponent((textUrl.split("search_query=")[1] || "").split("&")[0]));
      return new Response(`<?xml version="1.0"?><feed></feed>`, { status: 200 });
    }
    if (textUrl.includes("huggingface.co/api/daily_papers")) {
      return jsonResponse([]);
    }
    throw new Error("Unexpected fetch " + textUrl);
  };
  try {
    await getDailyData({ DB: createDailyFakeDb() }, { topic: "agent", now: new Date("2026-08-23T12:00:00Z") });
    await getDailyData({ DB: createDailyFakeDb() }, { topic: "vla", now: new Date("2026-08-23T12:00:00Z") });
    assert.ok(arxivQueries.length >= 2);
    assert.match(arxivQueries[0], /all:agent/);
    assert.match(arxivQueries[0], /cat:cs\.AI/);
    assert.match(arxivQueries[1], /^all:vla$/);
  } finally {
    globalThis.fetch = originalFetch;
  }
});

test("daily radar falls back to Hugging Face JSON papers when arxiv is unreachable", async () => {
  const originalFetch = globalThis.fetch;
  globalThis.fetch = async (url) => {
    const textUrl = String(url);
    if (textUrl.includes("api.github.com/search/repositories")) {
      return jsonResponse({ items: [] });
    }
    if (textUrl.includes("export.arxiv.org")) {
      return new Response("forbidden", { status: 403 });
    }
    if (textUrl.includes("huggingface.co/api/daily_papers")) {
      return jsonResponse([
        {
          paper: {
            id: "2607.21596",
            title: "A VLA Foundation Policy",
            summary: "Vision language action pretraining at scale.",
            authors: [{ name: "Zeyu Ren" }],
            publishedAt: "2026-07-30T00:00:00Z"
          },
          upvotes: 42
        }
      ]);
    }
    if (textUrl.includes("huggingface.co/papers")) {
      throw new Error("HTML fallback should not be reached when JSON works");
    }
    throw new Error("Unexpected fetch " + textUrl);
  };
  try {
    const result = await getDailyData(
      { DB: createDailyFakeDb() },
      { topic: "vla", now: new Date("2026-08-23T12:00:00Z") }
    );
    assert.equal(result.papers.length, 1);
    assert.equal(result.papers[0].title, "A VLA Foundation Policy");
    assert.equal(result.papers[0].url, "https://arxiv.org/abs/2607.21596");
    assert.equal(result.papers[0].source, "huggingface");
    assert.equal(result.cache.papers, "generated");
  } finally {
    globalThis.fetch = originalFetch;
  }
});

test("GET /api/daily fetches github and paper pipelines concurrently and aborts hung upstream calls", async () => {
  let inFlight = 0;
  let maxConcurrent = 0;
  let arxivAborted = false;

  const result = await getDailyData(
    { DB: createDailyFakeDb() },
    {
      topic: "robotics",
      now: new Date("2026-08-24T12:00:00Z"),
      upstreamTimeoutMs: 30,
      fetcher: async (url, init = {}) => {
        const textUrl = String(url);
        inFlight += 1;
        maxConcurrent = Math.max(maxConcurrent, inFlight);
        try {
          if (textUrl.includes("api.github.com/search/repositories")) {
            await new Promise((resolve) => setTimeout(resolve, 25));
            return jsonResponse({
              items: [
                {
                  id: 301,
                  full_name: "robotics/fast-sim",
                  name: "fast-sim",
                  description: "Parallel robotics simulator.",
                  html_url: "https://github.com/robotics/fast-sim",
                  stargazers_count: 99,
                  language: "C++",
                  updated_at: "2026-08-24T00:00:00Z",
                  fork: false,
                  archived: false,
                  owner: { login: "robotics" }
                }
              ]
            });
          }
          if (textUrl.includes("export.arxiv.org")) {
            return await new Promise((_, reject) => {
              assert.ok(init.signal, "upstream requests must carry an AbortSignal");
              init.signal.addEventListener(
                "abort",
                () => {
                  arxivAborted = true;
                  reject(new DOMException("Aborted", "AbortError"));
                },
                { once: true }
              );
            });
          }
          if (textUrl.includes("huggingface.co/api/daily_papers")) {
            return jsonResponse([
              {
                paper: {
                  id: "2608.00099",
                  title: "Parallel Fallback Paper",
                  summary: "Recovered after arXiv timed out.",
                  authors: [{ name: "Ada" }],
                  publishedAt: "2026-08-24T00:00:00Z"
                }
              }
            ]);
          }
          throw new Error("Unexpected URL: " + textUrl);
        } finally {
          inFlight -= 1;
        }
      }
    }
  );

  assert.equal(arxivAborted, true, "hung arXiv call should be aborted via timeout signal");
  assert.ok(maxConcurrent >= 3, `expected parallel github + arxiv fetches, got maxConcurrent=${maxConcurrent}`);
  assert.equal(result.github[0]?.fullName, "robotics/fast-sim");
  assert.equal(result.papers[0]?.title, "Parallel Fallback Paper");
});
