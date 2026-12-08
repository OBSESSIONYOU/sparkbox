import {
  assertPublicHttpUrl,
  cancelResponseBody,
  errorJson,
  json,
  mapWithConcurrency,
  readJson,
  requireAdmin
} from "../_lib/shared.mjs";

const MAX_URLS_PER_REQUEST = 20;
const SUBREQUEST_CONCURRENCY = 5;
const MAX_REDIRECTS = 3;
const FETCH_TIMEOUT_MS = 6000;
const USER_AGENT = "Mozilla/5.0 (compatible; SparkBoxLinkCheck/1.0)";

export async function onRequestPost({ request, env }) {
  const adminError = await requireAdmin(request, env, { allowCookie: true });
  if (adminError) {
    return adminError;
  }

  try {
    const input = await readJson(request);
    const rawUrls = Array.isArray(input.urls) ? input.urls : [];
    const urls = Array.from(
      new Set(
        rawUrls
          .map((value) => {
            try {
              return assertPublicHttpUrl(value);
            } catch (error) {
              return "";
            }
          })
          .filter(Boolean)
      )
    ).slice(0, MAX_URLS_PER_REQUEST);

    if (!urls.length) {
      return errorJson("No valid http(s) URLs to check.");
    }

    const results = await mapWithConcurrency(urls, SUBREQUEST_CONCURRENCY, (url) => checkUrl(url));
    return json({ results, checkedAt: new Date().toISOString() });
  } catch (error) {
    return routeError(error);
  }
}

async function checkUrl(url) {
  // HEAD 失败（405/501 或网络错误）时退回 GET，避免误报不支持 HEAD 的站点。
  for (const method of ["HEAD", "GET"]) {
    const controller = new AbortController();
    const timer = setTimeout(() => controller.abort(), FETCH_TIMEOUT_MS);
    try {
      const response = await fetchWithRedirects(url, method, controller.signal);
      clearTimeout(timer);
      if (response.reason === "blocked") {
        return { url, status: 0, ok: false, reason: "blocked" };
      }
      const status = response.status;
      await cancelResponseBody(response);
      if (method === "HEAD" && (status === 405 || status === 501)) {
        continue;
      }
      return {
        url,
        status,
        ok: status >= 200 && status < 400
      };
    } catch (error) {
      clearTimeout(timer);
    } finally {
      clearTimeout(timer);
    }
  }
  return { url, status: 0, ok: false, error: "unreachable" };
}

async function fetchWithRedirects(url, method, signal) {
  let currentUrl = assertPublicHttpUrl(url);

  for (let redirectCount = 0; ; redirectCount += 1) {
    const response = await fetch(currentUrl, {
      method,
      redirect: "manual",
      signal,
      headers: { "User-Agent": USER_AGENT }
    });

    if (response.status < 300 || response.status >= 400) {
      return response;
    }

    if (redirectCount >= MAX_REDIRECTS) {
      await cancelResponseBody(response);
      return { reason: "blocked" };
    }

    const location = response.headers?.get?.("location");
    if (!location) {
      return response;
    }

    await cancelResponseBody(response);
    try {
      currentUrl = assertPublicHttpUrl(new URL(location, currentUrl).href);
    } catch (error) {
      return { reason: "blocked" };
    }
  }
}

function routeError(error) {
  const message = error && error.message ? error.message : "Request failed.";
  const status = error && error.status ? error.status : 500;
  return errorJson(message, status);
}
