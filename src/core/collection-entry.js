import { loadFeature } from "./lazy-loader.js";

export function bindCollectionEnhancements() {
  const launch = (action, payload) => {
    const runtime = globalThis.__sparkboxRuntime;
    const authGeneration = runtime.state.authGeneration;
    const protectedLaunch = Boolean(runtime.state.adminToken);
    const stale = () => protectedLaunch && (!runtime.state.adminToken || authGeneration !== runtime.state.authGeneration);
    return loadFeature("reading").then((module) => {
      if (stale()) return;
      return module[action](payload);
    }).catch(() => {
      if (!stale()) runtime.showToast("功能加载失败，请重试。");
    });
  };
  document.getElementById("openCaptureHelp")?.addEventListener("click", () => {
    globalThis.__sparkboxRuntime.closeTopbarMoreMenu();
    void launch("openCaptureHelp");
  });
  document.getElementById("linkGrid")?.addEventListener("click", (event) => {
    const button = event.target.closest(".reader-button");
    if (!button) return;
    const title = button.closest(".link-card")?.querySelector(".card-title");
    if (title?.href) void launch("openReadingDialog", { url: title.href, title: title.textContent });
  });
  const consumeHash = () => {
    if (!location.hash.startsWith("#capture=")) return;
    const hash = location.hash;
    history.replaceState(null, "", location.pathname + location.search);
    void launch("consumeDesktopCapture", hash);
  };
  window.addEventListener("hashchange", consumeHash);
  consumeHash();
}
