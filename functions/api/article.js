import { fetchArticle } from "../_lib/article.mjs";
import { errorJson, json, readJson, requireAdmin } from "../_lib/shared.mjs";

export async function onRequestPost({ request, env }) {
  const authError = await requireAdmin(request, env, { allowCookie: true });
  if (authError) return authError;
  let input;
  try {
    input = await readJson(request);
  } catch (error) {
    return errorJson(error.message || "请求内容必须是 JSON。", error.status === 413 ? 413 : 400);
  }
  if (!input || typeof input !== "object" || Array.isArray(input)) {
    return errorJson("请求内容必须是包含 url 的 JSON 对象。", 400);
  }
  try {
    return json({ article: await fetchArticle(input.url) });
  } catch (error) {
    return errorJson(error.message || "正文提取失败，可手动粘贴摘录。", error.status || (error.name === "AbortError" ? 504 : 502));
  }
}
