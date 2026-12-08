import test from "node:test";
import assert from "node:assert/strict";

import {
  analyzeImageImportWithOpenAI,
  analyzeWithOpenAI,
  extractChatCompletionJson,
  extractResponseJson,
  mergeAnalysis,
  resolveOpenAIChatCompletionsUrl,
  resolveOpenAIConfig,
  resolveOpenAIResponsesUrl
} from "../functions/_lib/openai.mjs";

test("resolveOpenAIResponsesUrl supports custom OpenAI-compatible base URLs", () => {
  assert.equal(resolveOpenAIResponsesUrl({}), "https://api.openai.com/v1/responses");
  assert.equal(
    resolveOpenAIResponsesUrl({ baseUrl: "https://proxy.example/v1/" }),
    "https://proxy.example/v1/responses"
  );
  assert.equal(
    resolveOpenAIResponsesUrl({ OPENAI_BASE_URL: "https://proxy.example/v1/responses" }),
    "https://proxy.example/v1/responses"
  );
});

test("resolveOpenAIChatCompletionsUrl supports OpenAI-compatible chat endpoints", () => {
  assert.equal(
    resolveOpenAIChatCompletionsUrl({ baseUrl: "https://proxy.example/v1" }),
    "https://proxy.example/v1/chat/completions"
  );
  assert.equal(
    resolveOpenAIChatCompletionsUrl({ baseUrl: "https://proxy.example/v1/chat/completions" }),
    "https://proxy.example/v1/chat/completions"
  );
});

test("resolveOpenAIConfig lets request settings override environment defaults", () => {
  const config = resolveOpenAIConfig(
    {
      OPENAI_API_KEY: "env-key",
      OPENAI_BASE_URL: "https://env.example/v1",
      OPENAI_MODEL: "env-model"
    },
    {
      apiKey: "request-key",
      baseUrl: "https://request.example/v1",
      model: "request-model",
      mode: "chat"
    }
  );

  assert.equal(config.apiKey, "request-key");
  assert.equal(config.baseUrl, "https://request.example/v1");
  assert.equal(config.model, "request-model");
  assert.equal(config.mode, "chat");
});

test("extractResponseJson reads output_text when present", () => {
  const result = extractResponseJson({
    output_text:
      '{"title":"Tool","category":"AI 工具","tags":["搜索"],"description":"desc"}'
  });

  assert.equal(result.title, "Tool");
  assert.deepEqual(result.tags, ["搜索"]);
});

test("extractResponseJson reads nested Responses content", () => {
  const result = extractResponseJson({
    output: [
      {
        content: [
          {
            type: "output_text",
            text: '{"title":"Nested","category":"文档","tags":["API"],"description":"desc"}'
          }
        ]
      }
    ]
  });

  assert.equal(result.category, "文档");
});

test("extractChatCompletionJson reads OpenAI-compatible chat content", () => {
  const result = extractChatCompletionJson({
    choices: [
      {
        message: {
          content: '{"title":"Chat","category":"聊天","tags":["代理"],"description":"desc"}'
        }
      }
    ]
  });

  assert.equal(result.title, "Chat");
  assert.deepEqual(result.tags, ["代理"]);
});

test("analyzeWithOpenAI auto mode falls back to chat completions", async () => {
  const calls = [];
  const analysis = await analyzeWithOpenAI(
    {
      OPENAI_API_KEY: "secret",
      OPENAI_BASE_URL: "https://proxy.example/v1",
      OPENAI_MODEL: "model"
    },
    "https://example.com/",
    { title: "Example", description: "Example desc" },
    {},
    async (url) => {
      calls.push(url);
      if (url.endsWith("/responses")) {
        return Response.json({ error: { message: "not found" } }, { status: 404 });
      }

      return Response.json({
        choices: [
          {
            message: {
              content: '{"title":"Fallback","category":"工具","tags":["AI"],"description":"desc"}'
            }
          }
        ]
      });
    }
  );

  assert.deepEqual(calls, [
    "https://proxy.example/v1/responses",
    "https://proxy.example/v1/chat/completions"
  ]);
  assert.equal(analysis.title, "Fallback");
});

test("analyzeWithOpenAI retries chat completions without response_format when unsupported", async () => {
  const requestBodies = [];
  const analysis = await analyzeWithOpenAI(
    {
      OPENAI_API_KEY: "secret",
      OPENAI_BASE_URL: "https://proxy.example/v1",
      OPENAI_MODEL: "model",
      OPENAI_API_MODE: "chat"
    },
    "https://example.com/",
    { title: "Example", description: "Example desc" },
    {},
    async (url, options) => {
      assert.equal(url, "https://proxy.example/v1/chat/completions");
      const body = JSON.parse(options.body);
      requestBodies.push(body);

      if (body.response_format) {
        return Response.json(
          { error: { message: "response_format is unsupported" } },
          { status: 400 }
        );
      }

      return Response.json({
        choices: [
          {
            message: {
              content: '{"title":"Plain","category":"工具","tags":["AI"],"description":"desc"}'
            }
          }
        ]
      });
    }
  );

  assert.equal(requestBodies.length, 2);
  assert.ok(requestBodies[0].response_format);
  assert.equal(requestBodies[1].response_format, undefined);
  assert.equal(analysis.title, "Plain");
});

test("analyzeWithOpenAI shares one timeout signal across Responses and Chat fallback", async () => {
  const signals = [];

  await assert.rejects(
    () =>
      analyzeWithOpenAI(
        {
          OPENAI_API_KEY: "secret",
          OPENAI_BASE_URL: "https://proxy.example/v1"
        },
        "https://example.com/",
        { title: "Example", description: "Example desc" },
        { timeoutMs: 25 },
        async (url, request) => {
          signals.push(request.signal);
          if (url.endsWith("/responses")) {
            return Response.json({ error: { message: "not found" } }, { status: 404 });
          }

          return new Promise((resolve, reject) => {
            request.signal.addEventListener(
              "abort",
              () => reject(new DOMException("Aborted", "AbortError")),
              { once: true }
            );
          });
        }
      ),
    /OpenAI request timed out/i
  );

  assert.equal(signals.length, 2);
  assert.equal(signals[0], signals[1]);
  assert.equal(signals[1].aborted, true);
});

test("image import uses an abort signal and keeps timeoutMs out of upstream JSON", async () => {
  let requestOptions;

  await assert.rejects(
    () =>
      analyzeImageImportWithOpenAI(
        {
          OPENAI_API_KEY: "secret",
          OPENAI_BASE_URL: "https://proxy.example/v1",
          OPENAI_API_MODE: "chat"
        },
        { dataUrl: "data:image/png;base64,AA==" },
        { timeoutMs: 20 },
        async (url, options) => {
          requestOptions = options;
          return new Promise((resolve, reject) => {
            options.signal.addEventListener(
              "abort",
              () => reject(new DOMException("Aborted", "AbortError")),
              { once: true }
            );
          });
        }
      ),
    /OpenAI request timed out/i
  );

  assert.ok(requestOptions.signal);
  assert.equal(JSON.parse(requestOptions.body).timeoutMs, undefined);
});
test("mergeAnalysis keeps metadata images and AI text", () => {
  const draft = mergeAnalysis(
    "https://example.com/",
    {
      title: "Meta Title",
      description: "Meta desc",
      imageUrl: "https://example.com/card.png",
      faviconUrl: "https://example.com/favicon.ico"
    },
    {
      title: "AI Title",
      category: "AI 搜索",
      tags: ["资料", "问答"],
      description: "AI desc"
    }
  );

  assert.equal(draft.title, "AI Title");
  assert.equal(draft.host, "example.com");
  assert.equal(draft.imageUrl, "https://example.com/card.png");
  assert.deepEqual(draft.tags, ["资料", "问答"]);
});
