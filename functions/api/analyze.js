import { fetchSiteMetadata } from "../_lib/metadata.mjs";
import { analyzeWithOpenAI, mergeAnalysis } from "../_lib/openai.mjs";
import { errorJson, json, normalizeUrl, readJson, requireAdmin } from "../_lib/shared.mjs";

export async function onRequestPost({ request, env }) {
  const adminError = await requireAdmin(request, env, { allowCookie: true });
  if (adminError) {
    return adminError;
  }

  try {
    const input = await readJson(request);
    const url = normalizeUrl(input.url);
    const provider = input.provider || {};
    const metadata = await fetchSiteMetadata(url);
    const analysis = await analyzeWithOpenAI(env, url, metadata, {
      apiKey: provider.apiKey,
      baseUrl: provider.baseUrl,
      model: provider.model,
      mode: provider.mode
    });
    const draft = mergeAnalysis(url, metadata, analysis);

    return json({ draft, metadata });
  } catch (error) {
    return routeError(error);
  }
}

function routeError(error) {
  const message = error && error.message ? error.message : "Analysis failed.";
  let status = error && error.status ? error.status : 500;

  if (
    !error?.status &&
    (message.includes("valid URL") ||
      message.includes("http and https") ||
      message.includes("valid JSON"))
  ) {
    status = 400;
  } else if (
    !error?.status &&
    (message.includes("HTTP ") ||
      message.includes("HTML page") ||
      message.includes("OpenAI") ||
      message.includes("API key"))
  ) {
    status = message.includes("API key") ? 500 : 502;
  }

  return errorJson(message, status);
}
