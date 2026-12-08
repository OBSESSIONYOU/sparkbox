import { fetchPageHtml, parseMetadata } from "./metadata.mjs";

const MAX_ARTICLE_TEXT = 16_000;

function decodeEntities(value) {
  const entities = { amp: "&", quot: '"', apos: "'", lt: "<", gt: ">", nbsp: " ", ndash: "–", mdash: "—", hellip: "…" };
  return value.replace(/&(#x[\da-f]+|#\d+|[a-z]+);/gi, (whole, code) => {
    if (code[0] !== "#") return entities[code.toLowerCase()] ?? whole;
    const point = code[1].toLowerCase() === "x" ? parseInt(code.slice(2), 16) : Number(code.slice(1));
    return point > 0 && point <= 0x10ffff && !(point >= 0xd800 && point <= 0xdfff) ? String.fromCodePoint(point) : "";
  });
}

export function extractReadableArticle(html, url) {
  const source = String(html || "");
  const metadata = parseMetadata(source, url);
  const cleaned = source
    .replace(/<!--[\s\S]*?-->/g, "")
    .replace(/<(script|style|noscript|template|svg|nav|header|footer|aside|form|head)\b[^>]*>[\s\S]*?<\/\1\s*>/gi, " ");
  const main = cleaned.match(/<(article|main)\b[^>]*>([\s\S]*?)<\/\1\s*>/i);
  const text = decodeEntities((main ? main[2] : cleaned)
    .replace(/<(?:br\b|\/(?:p|div|h[1-6]|li|blockquote|section|tr)\b)[^>]*>/gi, "\n\n")
    .replace(/<[^>]*>/g, " "))
    .replace(/[ \t\f\v]+/g, " ")
    .replace(/ *\n */g, "\n")
    .replace(/\n{3,}/g, "\n\n")
    .trim();
  return {
    title: decodeEntities(metadata.title), url, text: text.slice(0, MAX_ARTICLE_TEXT),
    truncated: text.length > MAX_ARTICLE_TEXT
  };
}

export async function fetchArticle(url, fetcher = fetch) {
  const page = await fetchPageHtml(url, fetcher);
  const article = extractReadableArticle(page.html, page.url);
  if (!article.text) {
    const error = new Error("未能提取正文，可复制文章内容后粘贴摘录。");
    error.status = 422;
    throw error;
  }
  return { ...article, truncated: article.truncated || page.truncated, fetchedAt: new Date().toISOString() };
}
