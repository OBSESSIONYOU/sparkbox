function httpUrl(value) {
  const url = new URL(String(value || ""));
  if (!["http:", "https:"].includes(url.protocol) || url.username || url.password || url.href.length > 8192) throw new Error("请使用有效的 HTTP 或 HTTPS 网址（最长 8192 字符）。");
  return url.href;
}

export function buildBookmarklet(siteUrl) {
  const target = new URL("./", httpUrl(siteUrl)).href;
  return "javascript:(function(){var p={url:location.href,title:document.title.slice(0,120),text:String(window.getSelection()||'').slice(0,12000)};window.open(" +
    JSON.stringify(target) + "+'#capture='+encodeURIComponent(JSON.stringify(p)),'_blank','noopener,noreferrer');})()";
}

export function parseCapturePayload(hash) {
  if (!String(hash).startsWith("#capture=") || hash.length > 200_000) return null;
  try {
    const decoded = decodeURIComponent(hash.slice(9));
    if (decoded.length > 20_000) return null;
    const data = JSON.parse(decoded);
    return { url: httpUrl(data.url), title: String(data.title || "").trim().slice(0, 120), text: String(data.text || "").trim().slice(0, 12_000) };
  } catch {
    return null;
  }
}

export function buildReadingNote(input) {
  const url = httpUrl(input.url);
  const date = new Date(input.fetchedAt || Date.now());
  const capturedAt = Number.isFinite(date.getTime()) ? date.toISOString() : new Date().toISOString();
  const text = String(input.text || "").trim().slice(0, 16_000);
  const annotation = String(input.annotation || "").trim().slice(0, 2_000);
  const prefix = "来源：" + url + "\n保存于：" + capturedAt + "\n\n## 正文 / 摘录\n\n";
  const suffix = annotation ? "\n\n## 我的批注\n\n" + annotation : "";
  return {
    title: (String(input.title || new URL(url).hostname).trim().slice(0, 110) + " · 摘录"),
    category: "阅读摘录", tags: ["摘录"], useCase: "阅读", visibility: "private",
    content: prefix + text.slice(0, 20_000 - prefix.length - suffix.length) + suffix
  };
}
