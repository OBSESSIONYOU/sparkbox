export function mountShell() {
  document.documentElement.classList.add("sparkbox-module-entry");
}

export function setLoading(element, loading) {
  if (!element) {
    return;
  }
  element.disabled = Boolean(loading);
  element.setAttribute("aria-busy", String(Boolean(loading)));
}
