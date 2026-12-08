import {
  assertPublicHttpUrl,
  cancelResponseBody,
  getHost,
  normalizeDescription,
  normalizeName,
  optionalUrl
} from "./shared.mjs";

const MAX_HTML_BYTES = 240_000;
const MAX_METADATA_REDIRECTS = 4;

export async function fetchSiteMetadata(url, fetchFn = fetch, options = {}) {
  const page = await fetchPageHtml(url, fetchFn, options);
  return parseMetadata(page.html, page.url);
}

// Shared by metadata and on-demand article capture so every redirect keeps the same limits.
export async function fetchPageHtml(url, fetchFn = fetch, options = {}) {
  let currentUrl = assertSafeMetadataUrl(url);
  const controller = new AbortController();
  const timeoutMs = Number(options.timeoutMs) || 9000;
  const timeout = setTimeout(() => controller.abort(), timeoutMs);

  try {
    for (let redirectCount = 0; redirectCount <= MAX_METADATA_REDIRECTS; redirectCount += 1) {
      const response = await fetchFn(currentUrl, {
        headers: {
          Accept: "text/html,application/xhtml+xml",
          "User-Agent": "AI Links metadata bot"
        },
        redirect: "manual",
        signal: controller.signal
      });

      if (isRedirectResponse(response)) {
        await cancelResponseBody(response);
        if (redirectCount === MAX_METADATA_REDIRECTS) {
          throw new Error("Website redirected too many times.");
        }
        currentUrl = resolveSafeRedirectUrl(response, currentUrl);
        continue;
      }

      if (!response.ok) {
        await cancelResponseBody(response);
        throw new Error("Website returned HTTP " + response.status + ".");
      }

      const contentType = response.headers.get("content-type") || "";
      if (!contentType.includes("text/html") && !contentType.includes("application/xhtml")) {
        throw new Error("The URL did not return an HTML page.");
      }

      assertHtmlContentLength(response);
      const finalUrl = response.url ? assertSafeMetadataUrl(response.url) : currentUrl;
      const html = await readHtmlBody(response);
      return { html, url: finalUrl, truncated: new TextEncoder().encode(html).byteLength >= MAX_HTML_BYTES };
    }
  } finally {
    clearTimeout(timeout);
  }

  throw new Error("Website redirected too many times.");
}


function assertHtmlContentLength(response) {
  const contentLength = Number(response.headers.get("content-length") || 0);
  if (Number.isFinite(contentLength) && contentLength > MAX_HTML_BYTES) {
    throw new Error("Website response is too large.");
  }
}

async function readHtmlBody(response) {
  if (!response.body || typeof response.body.getReader !== "function") {
    throw new Error("Website response did not include readable HTML.");
  }

  const reader = response.body.getReader();
  const chunks = [];
  let totalBytes = 0;
  let shouldCancel = false;

  try {
    while (totalBytes < MAX_HTML_BYTES) {
      const { done, value } = await reader.read();
      if (done) {
        break;
      }

      const chunk = value instanceof Uint8Array ? value : new Uint8Array(value);
      const remaining = MAX_HTML_BYTES - totalBytes;
      if (chunk.byteLength >= remaining) {
        chunks.push(chunk.slice(0, remaining));
        totalBytes += remaining;
        shouldCancel = true;
        break;
      }

      chunks.push(chunk);
      totalBytes += chunk.byteLength;
    }
  } finally {
    if (shouldCancel) {
      await reader.cancel().catch(() => {});
    }
    reader.releaseLock();
  }

  const bytes = new Uint8Array(totalBytes);
  let offset = 0;
  for (const chunk of chunks) {
    bytes.set(chunk, offset);
    offset += chunk.byteLength;
  }

  return new TextDecoder().decode(bytes);
}
export function assertSafeMetadataUrl(value) {
  try {
    return new URL(assertPublicHttpUrl(value)).href;
  } catch (error) {
    if (error?.status === 400) {
      throwSecurityError();
    }
    throw error;
  }
}

function resolveSafeRedirectUrl(response, currentUrl) {
  const location = response.headers.get("location");
  if (!location) {
    throw new Error("Website redirect was missing a Location header.");
  }

  return assertSafeMetadataUrl(new URL(location, currentUrl).href);
}

function isRedirectResponse(response) {
  return response.status >= 300 && response.status < 400;
}

function throwSecurityError() {
  const error = new Error("This URL cannot be fetched for security reasons.");
  error.status = 400;
  throw error;
}

export function parseMetadata(html, pageUrl) {
  const title =
    getMetaContent(html, "property", "og:title") ||
    getMetaContent(html, "name", "twitter:title") ||
    getTitle(html) ||
    getHost(pageUrl);
  const description =
    getMetaContent(html, "name", "description") ||
    getMetaContent(html, "property", "og:description") ||
    getMetaContent(html, "name", "twitter:description") ||
    "";
  const image =
    getMetaContent(html, "property", "og:image") ||
    getMetaContent(html, "name", "twitter:image") ||
    "";
  const icon = getLinkHref(html, "apple-touch-icon") || getLinkHref(html, "icon") || "/favicon.ico";

  return {
    title: normalizeName(decodeHtml(title), getHost(pageUrl)),
    description: normalizeDescription(decodeHtml(description)),
    imageUrl: resolvePageUrl(image, pageUrl),
    faviconUrl: resolvePageUrl(icon, pageUrl)
  };
}

function getTitle(html) {
  const match = html.match(/<title[^>]*>([\s\S]*?)<\/title>/i);
  return match ? match[1].trim() : "";
}

function getMetaContent(html, attrName, attrValue) {
  const tags = html.match(/<meta\b[^>]*>/gi) || [];
  const target = attrValue.toLowerCase();

  for (const tag of tags) {
    const attrs = parseAttributes(tag);
    if (String(attrs[attrName] || "").toLowerCase() === target && attrs.content) {
      return attrs.content;
    }
  }

  return "";
}

function getLinkHref(html, relValue) {
  const tags = html.match(/<link\b[^>]*>/gi) || [];
  const target = relValue.toLowerCase();

  for (const tag of tags) {
    const attrs = parseAttributes(tag);
    const rel = String(attrs.rel || "").toLowerCase();
    if (rel.split(/\s+/).includes(target) && attrs.href) {
      return attrs.href;
    }
  }

  return "";
}

function parseAttributes(tag) {
  const attrs = {};
  const pattern = /([a-zA-Z_:][-a-zA-Z0-9_:.]*)\s*=\s*(?:"([^"]*)"|'([^']*)'|([^\s"'=<>`]+))/g;
  let match;
  while ((match = pattern.exec(tag))) {
    attrs[match[1].toLowerCase()] = match[2] || match[3] || match[4] || "";
  }
  return attrs;
}

function resolvePageUrl(value, pageUrl) {
  if (!value) {
    return "";
  }

  try {
    return optionalUrl(new URL(value, pageUrl).href);
  } catch (error) {
    return "";
  }
}

function decodeHtml(value) {
  return String(value || "")
    .replace(/&amp;/g, "&")
    .replace(/&quot;/g, '"')
    .replace(/&#39;/g, "'")
    .replace(/&lt;/g, "<")
    .replace(/&gt;/g, ">");
}
