/**
 * 这是全项目唯一允许注入 Markdown HTML 的出口；renderMarkdown 必须保证输出已转义。
 */
export function setMarkdown(element, source) {
  if (!element) {
    return;
  }
  const renderer = globalThis.renderMarkdown;
  if (typeof renderer !== "function") {
    element.textContent = String(source == null ? "" : source);
    return;
  }
  element.innerHTML = renderer(source);
}

if (typeof window !== "undefined") {
  window.setMarkdown = setMarkdown;
}
