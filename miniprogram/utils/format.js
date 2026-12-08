function hostOf(url) {
  if (!url) return "";
  return String(url).replace(/^https?:\/\//, "").replace(/\/.*$/, "");
}

function summarize(text, max) {
  const value = String(text || "").replace(/\s+/g, " ").trim();
  if (!value) return "";
  return value.length > max ? value.slice(0, max) + "…" : value;
}

function prepare(raw, index) {
  if (!raw || !raw.title) return null;
  const type = raw.type === "note" ? "note" : "link";
  const tags = Array.isArray(raw.tags)
    ? raw.tags.filter(function (tag) { return typeof tag === "string" && tag; }).slice(0, 8)
    : [];
  const title = String(raw.title);
  const category = String(raw.category || (type === "note" ? "笔记" : "未分类"));
  const description = raw.description || (type === "note" ? summarize(raw.content, 80) : "");
  return {
    id: String(raw.id || type + "-" + index),
    type: type,
    title: title,
    category: category,
    tags: tags,
    description: description,
    searchText: [title, description, category, tags.join(" ")].join(" ").toLowerCase(),
    content: raw.content ? String(raw.content) : "",
    url: type === "link" ? String(raw.url || "") : "",
    host: type === "link" ? hostOf(raw.url) : "独立笔记",
    favorite: Boolean(raw.favorite),
    visibility: String(raw.visibility || "public"),
    isPrivate: String(raw.visibility || "public") === "private"
  };
}

module.exports = { hostOf, summarize, prepare };
