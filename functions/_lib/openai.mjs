import {
  assertPublicHttpUrl,
  getHost,
  normalizeDescription,
  normalizeName,
  normalizeTags,
  normalizeUrl,
  sanitizeLinkInput
} from "./shared.mjs";

const DEFAULT_MODEL = "gpt-5.4-mini";
const DEFAULT_BASE_URL = "https://api.openai.com/v1";
const DEFAULT_MODE = "auto";
const MODE_AUTO = "auto";
const MODE_RESPONSES = "responses";
const MODE_CHAT = "chat";
const DEFAULT_ANALYSIS_TIMEOUT_MS = 20_000;
const DEFAULT_IMAGE_IMPORT_TIMEOUT_MS = 35_000;

const analysisSchema = {
  type: "object",
  additionalProperties: false,
  required: ["title", "category", "tags", "description"],
  properties: {
    title: {
      type: "string",
      minLength: 1,
      maxLength: 90
    },
    category: {
      type: "string",
      minLength: 1,
      maxLength: 40
    },
    tags: {
      type: "array",
      minItems: 1,
      maxItems: 6,
      items: {
        type: "string",
        minLength: 1,
        maxLength: 24
      }
    },
    description: {
      type: "string",
      minLength: 1,
      maxLength: 220
    }
  }
};

const imageImportSchema = {
  type: "object",
  additionalProperties: false,
  required: ["candidates", "rejected"],
  properties: {
    candidates: {
      type: "array",
      maxItems: 10,
      items: {
        type: "object",
        additionalProperties: false,
        required: [
          "title",
          "url",
          "category",
          "tags",
          "useCase",
          "description",
          "confidence",
          "sourceText"
        ],
        properties: {
          title: { type: "string", minLength: 1, maxLength: 90 },
          url: { type: "string", minLength: 1, maxLength: 500 },
          category: { type: "string", minLength: 1, maxLength: 40 },
          tags: {
            type: "array",
            maxItems: 6,
            items: { type: "string", minLength: 1, maxLength: 24 }
          },
          useCase: { type: "string", maxLength: 40 },
          description: { type: "string", minLength: 1, maxLength: 220 },
          confidence: { type: "number" },
          sourceText: { type: "string", maxLength: 500 }
        }
      }
    },
    rejected: {
      type: "array",
      maxItems: 10,
      items: {
        type: "object",
        additionalProperties: false,
        required: ["text", "reason"],
        properties: {
          text: { type: "string", maxLength: 500 },
          reason: { type: "string", maxLength: 80 }
        }
      }
    }
  }
};

export async function analyzeWithOpenAI(env, url, metadata, options = {}, fetchFn = fetch) {
  const config = resolveOpenAIConfig(env, options);
  if (!config.apiKey) {
    throw new Error("OpenAI API key is not configured.");
  }

  return withOpenAITimeout(options.timeoutMs, DEFAULT_ANALYSIS_TIMEOUT_MS, async (request) => {
    if (config.mode === MODE_CHAT) {
      return analyzeWithChatCompletions(config, url, metadata, fetchFn, request);
    }

    try {
      return await analyzeWithResponses(config, url, metadata, fetchFn, request);
    } catch (error) {
      if (config.mode === MODE_AUTO && shouldTryChatFallback(error)) {
        return analyzeWithChatCompletions(config, url, metadata, fetchFn, request);
      }
      throw error;
    }
  });
}

export async function analyzeImageImportWithOpenAI(env, image, options = {}, fetchFn = fetch) {
  const config = resolveOpenAIConfig(env, options);
  if (!config.apiKey) {
    throw new Error("OpenAI API key is not configured.");
  }

  if (!image || !image.dataUrl) {
    throw new Error("Image data is required.");
  }

  return withOpenAITimeout(options.timeoutMs, DEFAULT_IMAGE_IMPORT_TIMEOUT_MS, async (request) => {
    if (config.mode === MODE_CHAT) {
      return analyzeImageImportWithChatCompletions(config, image, fetchFn, request);
    }

    try {
      return await analyzeImageImportWithResponses(config, image, fetchFn, request);
    } catch (error) {
      if (config.mode === MODE_AUTO && shouldTryChatFallback(error)) {
        return analyzeImageImportWithChatCompletions(config, image, fetchFn, request);
      }
      throw error;
    }
  });
}

async function analyzeWithResponses(config, url, metadata, fetchFn, request) {
  const response = await fetchOpenAI(fetchFn, resolveOpenAIResponsesUrl(config), {
    method: "POST",
    headers: {
      Authorization: "Bearer " + config.apiKey,
      "Content-Type": "application/json"
    },
    body: JSON.stringify({
      model: config.model,
      input: [
        {
          role: "system",
          content: getSystemPrompt()
        },
        {
          role: "user",
          content: getUserPrompt(url, metadata)
        }
      ],
      text: {
        format: {
          type: "json_schema",
          name: "ai_link_analysis",
          strict: true,
          schema: analysisSchema
        }
      }
    })
  }, request);

  const payload = await readOpenAIPayload(response, request);
  if (!response.ok) {
    throw createOpenAIError(response, payload);
  }

  return extractResponseJson(payload);
}

async function analyzeImageImportWithResponses(config, image, fetchFn, request) {
  const response = await fetchOpenAI(fetchFn, resolveOpenAIResponsesUrl(config), {
    method: "POST",
    headers: {
      Authorization: "Bearer " + config.apiKey,
      "Content-Type": "application/json"
    },
    body: JSON.stringify({
      model: config.model,
      input: [
        {
          role: "system",
          content: getImageImportSystemPrompt()
        },
        {
          role: "user",
          content: [
            {
              type: "input_text",
              text: getImageImportUserPrompt()
            },
            {
              type: "input_image",
              image_url: image.dataUrl
            }
          ]
        }
      ],
      text: {
        format: {
          type: "json_schema",
          name: "image_link_import",
          strict: true,
          schema: imageImportSchema
        }
      }
    })
  }, request);

  const payload = await readOpenAIPayload(response, request);
  if (!response.ok) {
    throw createOpenAIError(response, payload);
  }

  return normalizeImageImportResult(extractResponseJson(payload));
}

async function analyzeWithChatCompletions(config, url, metadata, fetchFn, request) {
  try {
    return await requestChatCompletions(config, url, metadata, fetchFn, request, true);
  } catch (error) {
    if (shouldTryPlainChatFallback(error)) {
      return requestChatCompletions(config, url, metadata, fetchFn, request, false);
    }
    throw error;
  }
}

async function analyzeImageImportWithChatCompletions(config, image, fetchFn, request) {
  try {
    return await requestImageImportChatCompletions(config, image, fetchFn, request, true);
  } catch (error) {
    if (shouldTryPlainChatFallback(error)) {
      return requestImageImportChatCompletions(config, image, fetchFn, request, false);
    }
    throw error;
  }
}

async function requestChatCompletions(config, url, metadata, fetchFn, request, useResponseFormat) {
  const body = {
    model: config.model,
    messages: [
      {
        role: "system",
        content: getSystemPrompt()
      },
      {
        role: "user",
        content: getUserPrompt(url, metadata)
      }
    ]
  };

  if (useResponseFormat) {
    body.response_format = {
      type: "json_object"
    };
  }

  const response = await fetchOpenAI(fetchFn, resolveOpenAIChatCompletionsUrl(config), {
    method: "POST",
    headers: {
      Authorization: "Bearer " + config.apiKey,
      "Content-Type": "application/json"
    },
    body: JSON.stringify(body)
  }, request);

  const payload = await readOpenAIPayload(response, request);
  if (!response.ok) {
    throw createOpenAIError(response, payload);
  }

  return extractChatCompletionJson(payload);
}

async function requestImageImportChatCompletions(config, image, fetchFn, request, useResponseFormat) {
  const body = {
    model: config.model,
    messages: [
      {
        role: "system",
        content: getImageImportSystemPrompt()
      },
      {
        role: "user",
        content: [
          {
            type: "text",
            text: getImageImportUserPrompt()
          },
          {
            type: "image_url",
            image_url: { url: image.dataUrl }
          }
        ]
      }
    ]
  };

  if (useResponseFormat) {
    body.response_format = {
      type: "json_object"
    };
  }

  const response = await fetchOpenAI(fetchFn, resolveOpenAIChatCompletionsUrl(config), {
    method: "POST",
    headers: {
      Authorization: "Bearer " + config.apiKey,
      "Content-Type": "application/json"
    },
    body: JSON.stringify(body)
  }, request);

  const payload = await readOpenAIPayload(response, request);
  if (!response.ok) {
    throw createOpenAIError(response, payload);
  }

  return normalizeImageImportResult(extractChatCompletionJson(payload));
}


async function withOpenAITimeout(timeoutMs, defaultTimeoutMs, callback) {
  const controller = new AbortController();
  const duration = normalizeTimeoutMs(timeoutMs, defaultTimeoutMs);
  const timeout = setTimeout(() => controller.abort(), duration);
  const request = { signal: controller.signal };

  try {
    return await callback(request);
  } catch (error) {
    if (controller.signal.aborted) {
      throw createOpenAITimeoutError();
    }
    throw error;
  } finally {
    clearTimeout(timeout);
  }
}

function normalizeTimeoutMs(value, fallback) {
  const parsed = Number(value);
  return Number.isFinite(parsed) && parsed > 0 ? parsed : fallback;
}

function createOpenAITimeoutError() {
  return new Error("OpenAI request timed out. Please try again.");
}

function throwIfOpenAITimedOut(request) {
  if (request.signal.aborted) {
    throw createOpenAITimeoutError();
  }
}

async function fetchOpenAI(fetchFn, url, init, request) {
  throwIfOpenAITimedOut(request);
  const response = await fetchFn(url, { ...init, signal: request.signal });
  throwIfOpenAITimedOut(request);
  return response;
}

async function readOpenAIPayload(response, request) {
  const payload = await response.json().catch(() => ({}));
  throwIfOpenAITimedOut(request);
  return payload;
}
export function resolveOpenAIConfig(env = {}, options = {}) {
  return {
    apiKey: normalizeProviderText(options.apiKey) || normalizeProviderText(env.OPENAI_API_KEY),
    baseUrl: normalizeBaseUrl(options.baseUrl || env.OPENAI_BASE_URL || env.OPENAI_API_BASE_URL),
    model: normalizeProviderText(options.model || env.OPENAI_MODEL) || DEFAULT_MODEL,
    mode: normalizeProviderMode(options.mode || env.OPENAI_API_MODE || env.OPENAI_ENDPOINT_MODE)
  };
}

export function resolveOpenAIResponsesUrl(config = {}) {
  const baseUrl = normalizeBaseUrl(config.baseUrl || config.OPENAI_BASE_URL || config.OPENAI_API_BASE_URL);

  if (baseUrl.endsWith("/responses")) {
    return baseUrl;
  }

  return baseUrl + "/responses";
}

export function resolveOpenAIChatCompletionsUrl(config = {}) {
  const baseUrl = normalizeBaseUrl(config.baseUrl || config.OPENAI_BASE_URL || config.OPENAI_API_BASE_URL);

  if (baseUrl.endsWith("/chat/completions")) {
    return baseUrl;
  }

  if (baseUrl.endsWith("/chat")) {
    return baseUrl + "/completions";
  }

  return baseUrl + "/chat/completions";
}

export function normalizeImageImportResult(result = {}) {
  const candidates = [];
  const seen = new Set();

  for (const item of Array.isArray(result.candidates) ? result.candidates : []) {
    const candidate = normalizeImageImportCandidate(item);
    if (!candidate || seen.has(candidate.url)) {
      continue;
    }
    seen.add(candidate.url);
    candidates.push(candidate);
    if (candidates.length >= 10) {
      break;
    }
  }

  return {
    candidates,
    rejected: normalizeRejectedImageItems(result.rejected)
  };
}

export function normalizeImageImportCandidate(item = {}) {
  const url = normalizeImageCandidateUrl(item.url || item.sourceText);
  if (!url) {
    return null;
  }

  const sanitized = sanitizeLinkInput({
    title: item.title,
    url,
    category: item.category,
    tags: item.tags,
    useCase: item.useCase,
    description: item.description,
    visibility: "private"
  });

  return {
    title: sanitized.title,
    url: sanitized.url,
    host: sanitized.host,
    category: sanitized.category,
    tags: sanitized.tags,
    useCase: sanitized.useCase,
    description: sanitized.description,
    confidence: normalizeConfidence(item.confidence),
    sourceText: normalizeDescription(item.sourceText || item.url),
    imageUrl: "",
    faviconUrl: ""
  };
}

function normalizeImageCandidateUrl(value) {
  let text = String(value || "")
    .trim()
    .replace(/[，。；、]+$/g, "")
    .replace(/[),.;]+$/g, "");
  if (!text) {
    return "";
  }

  if (!/^https?:\/\//i.test(text)) {
    text = "https://" + text.replace(/^\/+/, "");
  }

  try {
    return normalizeUrl(text);
  } catch (error) {
    return "";
  }
}

function normalizeConfidence(value) {
  const number = Number(value);
  if (!Number.isFinite(number)) {
    return 0.7;
  }
  return Math.max(0, Math.min(1, number));
}

function normalizeRejectedImageItems(items) {
  return (Array.isArray(items) ? items : [])
    .map((item) => ({
      text: normalizeDescription(item && item.text),
      reason: normalizeName(item && item.reason, "unknown")
    }))
    .filter((item) => item.text || item.reason)
    .slice(0, 10);
}

export function extractResponseJson(payload) {
  const text = payload.output_text || findNestedText(payload.output);
  if (!text) {
    throw new Error("OpenAI response did not contain structured text.");
  }

  return parseStructuredJson(text);
}

export function extractChatCompletionJson(payload) {
  const text =
    payload.choices &&
    payload.choices[0] &&
    payload.choices[0].message &&
    payload.choices[0].message.content;
  if (!text) {
    throw new Error("OpenAI response did not contain structured text.");
  }

  return parseStructuredJson(text);
}

function parseStructuredJson(text) {
  const cleaned = String(text || "")
    .trim()
    .replace(/^```(?:json)?\s*/i, "")
    .replace(/\s*```$/i, "");

  try {
    return JSON.parse(cleaned);
  } catch (error) {
    throw new Error("OpenAI response was not valid JSON.");
  }
}

function findNestedText(output) {
  if (!Array.isArray(output)) {
    return "";
  }

  for (const item of output) {
    if (!Array.isArray(item.content)) {
      continue;
    }

    for (const content of item.content) {
      if ((content.type === "output_text" || content.type === "text") && content.text) {
        return content.text;
      }
    }
  }

  return "";
}

function normalizeBaseUrl(value) {
  const raw = normalizeProviderText(value) || DEFAULT_BASE_URL;
  let parsed;

  try {
    parsed = new URL(raw);
  } catch (error) {
    const invalid = new Error("OpenAI base URL must be a valid http or https URL.");
    invalid.status = 400;
    throw invalid;
  }

  if (parsed.protocol !== "http:" && parsed.protocol !== "https:") {
    const invalidProtocol = new Error("OpenAI base URL must use http or https.");
    invalidProtocol.status = 400;
    throw invalidProtocol;
  }

  try {
    assertPublicHttpUrl(parsed.href);
  } catch {
    const blocked = new Error("OpenAI base URL cannot target a private or loopback address.");
    blocked.status = 400;
    throw blocked;
  }

  parsed.hash = "";
  parsed.search = "";
  return parsed.href.replace(/\/+$/, "");
}

function normalizeProviderText(value) {
  return String(value || "").trim();
}

function normalizeProviderMode(value) {
  const mode = normalizeProviderText(value).toLowerCase();
  if (mode === MODE_CHAT || mode === "chat_completions" || mode === "chat-completions") {
    return MODE_CHAT;
  }
  if (mode === MODE_RESPONSES || mode === "response") {
    return MODE_RESPONSES;
  }
  return DEFAULT_MODE;
}

function createOpenAIError(response, payload) {
  const message = payload.error && payload.error.message ? payload.error.message : "OpenAI request failed.";
  const error = new Error(redactSecret(message));
  error.status = response.status;
  return error;
}

function shouldTryChatFallback(error) {
  if (!error) {
    return false;
  }

  if (error.status === 404 || error.status === 405) {
    return true;
  }

  const message = String(error.message || "").toLowerCase();
  return (
    message.includes("responses") ||
    message.includes("not found") ||
    message.includes("unsupported endpoint") ||
    message.includes("unknown endpoint")
  );
}

function shouldTryPlainChatFallback(error) {
  if (!error || (error.status !== 400 && error.status !== 422)) {
    return false;
  }

  const message = String(error.message || "").toLowerCase();
  return (
    message.includes("response_format") ||
    message.includes("json_object") ||
    message.includes("structured") ||
    message.includes("unsupported")
  );
}

function redactSecret(message) {
  return String(message || "").replace(/sk-[A-Za-z0-9_-]{8,}/g, "sk-***");
}

function getImageImportSystemPrompt() {
  return [
    "你是一个网站收藏截图识别助手。",
    "请从图片中识别可以收藏的网站、网址、域名或明显的网站入口。",
    "优先保留完整 URL；如果只有域名也可以输出域名；没有可访问网址的文本放入 rejected。",
    "为每个候选生成简洁中文标题、分类、标签、用途和中文介绍。",
    "最多输出 10 个候选，必须只输出 JSON。"
  ].join("");
}

function getImageImportUserPrompt() {
  return [
    "识别这张截图里的网站收藏候选。",
    "JSON 格式必须为 {\"candidates\":[{\"title\":\"...\",\"url\":\"...\",\"category\":\"...\",\"tags\":[\"...\"],\"useCase\":\"...\",\"description\":\"...\",\"confidence\":0.9,\"sourceText\":\"...\"}],\"rejected\":[{\"text\":\"...\",\"reason\":\"missing_url\"}]}。",
    "如果图片里没有可收藏网站，返回空 candidates。"
  ].join("");
}

function getSystemPrompt() {
  return [
    "你是一个 AI 网站收藏整理助手。",
    "请根据网页元数据生成简洁中文标题、分类、标签和介绍。",
    "分类应短，标签应适合筛选，不要编造具体价格或未给出的功能细节。",
    "必须只输出 JSON，格式为 {\"title\":\"...\",\"category\":\"...\",\"tags\":[\"...\"],\"description\":\"...\"}。"
  ].join("");
}

function getUserPrompt(url, metadata) {
  return JSON.stringify({
    url,
    host: getHost(url),
    title: metadata.title,
    description: metadata.description
  });
}

export function mergeAnalysis(url, metadata, analysis) {
  const normalizedUrl = normalizeUrl(url);
  return sanitizeLinkInput({
    title: normalizeName(analysis.title, metadata.title),
    url: normalizedUrl,
    category: normalizeName(analysis.category, "AI 工具"),
    tags: normalizeTags(analysis.tags),
    description: normalizeDescription(analysis.description || metadata.description),
    imageUrl: metadata.imageUrl,
    faviconUrl: metadata.faviconUrl,
    favorite: false
  });
}
