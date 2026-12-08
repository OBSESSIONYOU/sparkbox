// Sets the palette before the first paint so a dark-system visit never flashes
// the light theme. The runtime keeps this in sync after boot.
(function () {
  try {
    var stored = localStorage.getItem("ai-links.theme.v1");
    var systemDark = window.matchMedia && window.matchMedia("(prefers-color-scheme: dark)").matches;
    var mode = stored === "classic" || stored === "night" || stored === "system"
      ? stored
      : (stored ? "obsession" : "system");
    var theme = mode === "system" ? (systemDark ? "night" : "obsession") : mode;
    document.documentElement.dataset.theme = theme;
  } catch (error) {
    document.documentElement.dataset.theme = "obsession";
  }
})();
