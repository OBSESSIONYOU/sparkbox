import { canonicalUrlKey, migrateReadingList } from "./url-key.js";

export const STORAGE_KEY = "ai-links.local.v1";
export const TAXONOMY_KEY = "ai-links.taxonomy.v1";
export const ADMIN_TOKEN_KEY = "ai-links.admin-token.v1";
export const PROVIDER_SETTINGS_KEY = "ai-links.provider-settings.v1";
export const PROVIDER_API_KEY = "ai-links.provider-api-key.v1";
export const THEME_KEY = "ai-links.theme.v1";
export const RECENT_OPENS_KEY = "ai-links.recent-opens.v1";
export const TOOLBOX_RECENT_TOOLS_KEY = "toolbox.recent-tools.v1";
export const TOOLBOX_DAILY_CHECKLIST_KEY = "toolbox.daily-checklist.v1";
export const TOOLBOX_COUNTDOWNS_KEY = "toolbox.countdowns.v1";
export const READING_LIST_KEY = "sparkbox.reading-list.v1";
export const OPEN_COUNTS_KEY = "sparkbox.open-counts.v1";
export const TOOLBOX_TIMER_SETTINGS_KEY = "toolbox.timer-settings.v1";
export const DAILY_WORD_SESSION_KEY = "sparkbox.word-session.v1";
export const DAILY_WORD_LEVEL_KEY = "sparkbox.word-level.v1";
export const DAILY_TOPIC_HISTORY_KEY = "sparkbox.daily-topic-history.v1";
export const RESULT_DENSITY_KEY = "sparkbox.result-density.v1";
export const SAVED_FILTER_VIEWS_KEY = "sparkbox.saved-filter-views.v1";
export const DELETED_ITEMS_KEY = "sparkbox.deleted-items.v1";
export const LAST_BACKUP_AT_KEY = "sparkbox.last-backup-at.v1";
export const LAUNCHER_RECENT_KEY = "sparkbox.launcher-recent.v1";
export const LAUNCHER_RECENT_LIMIT = 6;
export const RECENT_LIMIT = 8;
export const DAILY_TOPIC_HISTORY_LIMIT = 8;
export const THEME_OBSESSION = "obsession";
export const THEME_CLASSIC = "classic";
export const THEME_NIGHT = "night";
export const THEME_SYSTEM = "system";
export const DENSITY_COMFORTABLE = "comfortable";
export const DENSITY_COMPACT = "compact";
export const SESSION_ADMIN_MARKER = "__sparkbox_session__";

export function createState(initial = {}) {
  return { ...initial };
}

export function normalizeDailyTopicInput(value) {
  return String(value || "ai").replace(/\s+/g, " ").trim().slice(0, 48) || "ai";
}

export function createPersistenceController(ctx) {
  const {
    state,
    elements,
    showToast,
    clampNumber,
    unique,
    closeContextMenu,
    isPreferencesSyncActive,
    startAdminPreferencesSync,
    stopAdminPreferencesSync,
    notifyPreferencesChanged,
    renderDraftBanner,
    renderCollection
  } = ctx;

  function getSeedLinks() {
    return Array.isArray(window.AI_LINKS) ? window.AI_LINKS : [];
  }

  function loadLocalLinks() {
    try {
      var raw = localStorage.getItem(STORAGE_KEY);
      return raw ? JSON.parse(raw) : [];
    } catch (error) {
      showToast("本地数据读取失败，已先显示基础收藏。");
      return [];
    }
  }

  function loadTaxonomy() {
    try {
      var raw = localStorage.getItem(TAXONOMY_KEY);
      return raw ? JSON.parse(raw) : null;
    } catch (error) {
      showToast("分类标签读取失败，已先使用链接里的分类。");
      return null;
    }
  }

  function loadAdminToken() {
    try {
      return sessionStorage.getItem(ADMIN_TOKEN_KEY) || "";
    } catch (error) {
      return "";
    }
  }

  function saveAdminToken(token) {
    var nextToken = String(token || "").trim();
    if (state.adminToken !== nextToken && nextToken !== SESSION_ADMIN_MARKER) {
      state.authGeneration += 1;
      closeContextMenu();
    }
    state.adminToken = nextToken;
    if (state.adminToken) {
      if (!isPreferencesSyncActive()) void startAdminPreferencesSync();
    } else {
      stopAdminPreferencesSync();
    }
    renderDraftBanner();
    try {
      if (state.adminToken) {
        sessionStorage.setItem(ADMIN_TOKEN_KEY, state.adminToken);
      } else {
        sessionStorage.removeItem(ADMIN_TOKEN_KEY);
      }
    } catch (error) {
      // Session storage is a convenience only; the current in-memory token still works.
    }
  }

  function normalizeThemeMode(theme) {
    return theme === THEME_CLASSIC || theme === THEME_NIGHT || theme === THEME_SYSTEM
      ? theme
      : THEME_OBSESSION;
  }

  function resolveThemeMode(mode) {
    if (mode !== THEME_SYSTEM) {
      return normalizeThemeMode(mode);
    }
    return prefersDarkScheme() ? THEME_NIGHT : THEME_OBSESSION;
  }

  function loadLauncherRecent() {
    try {
      var parsed = JSON.parse(localStorage.getItem(LAUNCHER_RECENT_KEY) || "[]");
      return Array.isArray(parsed)
        ? parsed.filter(function (key) {
            return typeof key === "string" && key;
          }).slice(0, LAUNCHER_RECENT_LIMIT)
        : [];
    } catch (error) {
      return [];
    }
  }

  function saveLauncherRecent() {
    try {
      localStorage.setItem(LAUNCHER_RECENT_KEY, JSON.stringify(state.launcherRecent));
    } catch (error) {
      // Recents are a convenience; the palette still works without storage.
    }
  }

  function prefersDarkScheme() {
    try {
      return Boolean(
        window.matchMedia && window.matchMedia("(prefers-color-scheme: dark)").matches
      );
    } catch (error) {
      return false;
    }
  }

  function loadThemeMode() {
    try {
      var stored = localStorage.getItem(THEME_KEY);
      // No choice yet: follow the operating system without pinning a preference.
      return stored ? normalizeThemeMode(stored) : THEME_SYSTEM;
    } catch (error) {
      return THEME_OBSESSION;
    }
  }

  function saveTheme(mode) {
    state.themeMode = normalizeThemeMode(mode);
    try {
      localStorage.setItem(THEME_KEY, state.themeMode);
    } catch (error) {
      // Theme preference is local polish; the app keeps working without storage.
    }
  }

  function loadRecentOpens() {
    try {
      var raw = localStorage.getItem(RECENT_OPENS_KEY);
      var parsed = raw ? JSON.parse(raw) : [];
      return Array.isArray(parsed) ? parsed.slice(0, RECENT_LIMIT) : [];
    } catch (error) {
      return [];
    }
  }

  function saveRecentOpens() {
    try {
      localStorage.setItem(RECENT_OPENS_KEY, JSON.stringify(state.recentOpens.slice(0, RECENT_LIMIT)));
    } catch (error) {
      // Recent opens are local-only convenience.
    }
  }

  function loadRecentTools() {
    try {
      var raw = localStorage.getItem(TOOLBOX_RECENT_TOOLS_KEY);
      var parsed = raw ? JSON.parse(raw) : [];
      return Array.isArray(parsed) ? parsed.slice(0, RECENT_LIMIT) : [];
    } catch (error) {
      return [];
    }
  }

  function saveRecentTools() {
    try {
      localStorage.setItem(TOOLBOX_RECENT_TOOLS_KEY, JSON.stringify(state.recentTools.slice(0, RECENT_LIMIT)));
    } catch (error) {
      // Recent tools are local-only convenience.
    }
  }

  function loadTimerSettings() {
    var defaults = {
      focusMinutes: 25,
      breakMinutes: 5
    };

    try {
      var raw = localStorage.getItem(TOOLBOX_TIMER_SETTINGS_KEY);
      var parsed = raw ? JSON.parse(raw) : {};
      return normalizeTimerSettings(Object.assign(defaults, parsed));
    } catch (error) {
      return defaults;
    }
  }

  function saveTimerSettings() {
    try {
      localStorage.setItem(TOOLBOX_TIMER_SETTINGS_KEY, JSON.stringify(state.timerSettings));
    } catch (error) {
      // Timer settings are local-only convenience.
    }
  }

  function normalizeTimerSettings(settings) {
    return {
      focusMinutes: clampNumber(settings.focusMinutes, 1, 180, 25),
      breakMinutes: clampNumber(settings.breakMinutes, 1, 60, 5)
    };
  }

  function loadDailyChecklist() {
    try {
      var raw = localStorage.getItem(TOOLBOX_DAILY_CHECKLIST_KEY);
      var parsed = raw ? JSON.parse(raw) : {};
      return parsed && typeof parsed === "object" && !Array.isArray(parsed) ? parsed : {};
    } catch (error) {
      return {};
    }
  }

  function saveDailyChecklist() {
    try {
      localStorage.setItem(TOOLBOX_DAILY_CHECKLIST_KEY, JSON.stringify(state.dailyChecklist));
    } catch (error) {
      // Checklist data stays local to this browser.
    }
  }

  function loadToolCountdowns() {
    try {
      var raw = localStorage.getItem(TOOLBOX_COUNTDOWNS_KEY);
      var parsed = raw ? JSON.parse(raw) : [];
      return Array.isArray(parsed)
        ? parsed.filter(function (item) {
            return item && item.id && item.title && /^\d{4}-\d{2}-\d{2}$/.test(String(item.date || ""));
          })
        : [];
    } catch (error) {
      return [];
    }
  }

  function saveToolCountdowns() {
    try {
      localStorage.setItem(TOOLBOX_COUNTDOWNS_KEY, JSON.stringify(state.toolCountdowns));
    } catch (error) {
      // Countdown data stays local to this browser.
    }
  }

  function getNextCountdownDate(item, today) {
    var base = new Date(item.date + "T00:00:00");
    if (!item.repeatYearly) {
      return base;
    }

    // 2 月 29 日在平年按 2 月 28 日处理，避免整年跳过。
    var month = base.getMonth();
    var day = base.getDate();
    var candidate = new Date(today.getFullYear(), month, day);
    if (month === 1 && day === 29 && today.getFullYear() % 4 !== 0) {
      candidate = new Date(today.getFullYear(), 1, 28);
    }
    if (candidate < today) {
      var nextYear = today.getFullYear() + 1;
      candidate = new Date(nextYear, month, day);
      if (month === 1 && day === 29 && nextYear % 4 !== 0) {
        candidate = new Date(nextYear, 1, 28);
      }
    }
    return candidate;
  }

  function getCountdownDaysLeft(item, today) {
    var target = getNextCountdownDate(item, today);
    var targetMidnight = new Date(target.getFullYear(), target.getMonth(), target.getDate());
    var diffMs = targetMidnight.getTime() - today.getTime();
    return Math.round(diffMs / 86400000);
  }

  function loadReadingList() {
    try {
      var raw = localStorage.getItem(READING_LIST_KEY);
      var parsed = raw ? JSON.parse(raw) : [];
      return new Set(Array.isArray(parsed) ? parsed.filter(function (url) {
        return typeof url === "string" && url;
      }) : []);
    } catch (error) {
      return new Set();
    }
  }

  function saveReadingList() {
    if (state.adminToken) {
      void notifyPreferencesChanged();
      return;
    }
    try {
      localStorage.setItem(READING_LIST_KEY, JSON.stringify(Array.from(state.readingList)));
    } catch (error) {
      // Visitor preferences remain local and never enter administrator sync.
    }
  }

  function toggleReadingMark(url) {
    var key = canonicalUrlKey(url);
    if (!key) {
      return;
    }
    if (state.readingList.has(key)) {
      state.readingList.delete(key);
    } else {
      state.readingList.add(key);
    }
    saveReadingList();
    renderCollection();
  }

  function migrateCompletedReadingList() {
    state.remoteCollectionComplete = true;
    var previous = Array.from(state.readingList);
    var next = migrateReadingList(previous, state.links);
    if (JSON.stringify(previous) !== JSON.stringify(next)) {
      state.readingList = new Set(next);
      saveReadingList();
    }
  }

  function loadOpenCounts() {
    try {
      var raw = localStorage.getItem(OPEN_COUNTS_KEY);
      var parsed = raw ? JSON.parse(raw) : {};
      return parsed && typeof parsed === "object" && !Array.isArray(parsed) ? parsed : {};
    } catch (error) {
      return {};
    }
  }

  function saveOpenCounts() {
    try {
      localStorage.setItem(OPEN_COUNTS_KEY, JSON.stringify(state.openCounts));
    } catch (error) {
      // Open counters stay local to this browser.
    }
  }

  function getOpenCount(item) {
    var key = item && item.url ? canonicalUrlKey(item.url) : "";
    return key ? Number(state.openCounts[key] || 0) : 0;
  }

  function loadDailyWordLevel() {
    try {
      return localStorage.getItem(DAILY_WORD_LEVEL_KEY) === "cet6" ? "cet6" : "cet4";
    } catch (error) {
      return "cet4";
    }
  }

  function saveDailyWordLevel() {
    try {
      localStorage.setItem(DAILY_WORD_LEVEL_KEY, state.dailyWordLevel);
    } catch (error) {
      // Word level is a local-only preference.
    }
  }

  function loadDailyWordSession() {
    try {
      var raw = localStorage.getItem(DAILY_WORD_SESSION_KEY);
      var parsed = raw ? JSON.parse(raw) : null;
      return parsed && typeof parsed === "object" && !Array.isArray(parsed) ? parsed : null;
    } catch (error) {
      return null;
    }
  }

  function saveDailyWordSession() {
    try {
      localStorage.setItem(DAILY_WORD_SESSION_KEY, JSON.stringify(state.dailyWordSession || {}));
    } catch (error) {
      // Current batch is intentionally local-only.
    }
  }

  function loadDailyTopicHistory() {
    try {
      var raw = localStorage.getItem(DAILY_TOPIC_HISTORY_KEY);
      var parsed = raw ? JSON.parse(raw) : [];
      return Array.isArray(parsed)
        ? unique(parsed.map(normalizeDailyTopicInput).filter(Boolean)).slice(0, DAILY_TOPIC_HISTORY_LIMIT)
        : [];
    } catch (error) {
      return [];
    }
  }

  function saveDailyTopicHistory() {
    try {
      localStorage.setItem(
        DAILY_TOPIC_HISTORY_KEY,
        JSON.stringify(state.dailyTopicHistory.slice(0, DAILY_TOPIC_HISTORY_LIMIT))
      );
    } catch (error) {
      // Topic history is intentionally local-only.
    }
  }

  function loadResultDensity() {
    try {
      return localStorage.getItem(RESULT_DENSITY_KEY) === DENSITY_COMPACT
        ? DENSITY_COMPACT
        : DENSITY_COMFORTABLE;
    } catch (error) {
      return DENSITY_COMFORTABLE;
    }
  }

  function saveResultDensity() {
    try {
      localStorage.setItem(RESULT_DENSITY_KEY, state.resultDensity);
    } catch (error) {
      // Result density is a local-only display preference.
    }
  }

  function loadSavedFilterViews() {
    try {
      var raw = localStorage.getItem(SAVED_FILTER_VIEWS_KEY);
      var parsed = raw ? JSON.parse(raw) : [];
      return Array.isArray(parsed)
        ? parsed.filter(function (view) {
            return view && typeof view === "object" && view.id && view.name;
          })
        : [];
    } catch (error) {
      return [];
    }
  }

  function saveSavedFilterViews() {
    if (state.adminToken) {
      void notifyPreferencesChanged();
      return;
    }
    try {
      localStorage.setItem(SAVED_FILTER_VIEWS_KEY, JSON.stringify(state.savedFilterViews.slice(0, 20)));
    } catch (error) {
      // Saved views are optional local shortcuts.
    }
  }

  function loadDeletedItems() {
    try {
      var raw = localStorage.getItem(DELETED_ITEMS_KEY);
      var parsed = raw ? JSON.parse(raw) : [];
      return Array.isArray(parsed) ? parsed.filter(Boolean).slice(0, 20) : [];
    } catch (error) {
      return [];
    }
  }

  function saveDeletedItems() {
    try {
      localStorage.setItem(DELETED_ITEMS_KEY, JSON.stringify(state.deletedItems.slice(0, 20)));
    } catch (error) {
      // Recent delete history is a local safety net.
    }
  }

  function saveLastBackupAt(value) {
    try {
      localStorage.setItem(LAST_BACKUP_AT_KEY, value || new Date().toISOString());
    } catch (error) {
      // Backup timestamps are informational only.
    }
  }

  function loadLastBackupAt() {
    try {
      return localStorage.getItem(LAST_BACKUP_AT_KEY) || "";
    } catch (error) {
      return "";
    }
  }

  function isBackupStale() {
    var value = loadLastBackupAt();
    if (!value) {
      return true;
    }

    var time = Date.parse(value);
    if (!Number.isFinite(time)) {
      return true;
    }

    return Date.now() - time > 7 * 24 * 60 * 60 * 1000;
  }

  function loadProviderSettings() {
    var localSettings = readProviderSettingsFromStorage(localStorage);
    var sessionSettings = readProviderSettingsFromStorage(sessionStorage);
    if (localSettings || sessionSettings) {
      return normalizeProviderSettings(
        Object.assign({}, localSettings || {}, sessionSettings || {}, {
          apiKey:
            (localSettings && localSettings.apiKey) ||
            (sessionSettings && sessionSettings.apiKey) ||
            "",
          rememberApiKey: Boolean(localSettings && localSettings.apiKey)
        })
      );
    }

    return normalizeProviderSettings({});
  }

  function saveProviderSettings(settings) {
    state.providerSettings = normalizeProviderSettings(settings);
    try {
      writeProviderSettingsToStorage(localStorage, state.providerSettings);
      if (state.providerSettings.rememberApiKey) {
        writeProviderApiKeyToStorage(localStorage, state.providerSettings.apiKey);
        removeProviderApiKeyFromStorage(sessionStorage);
      } else {
        removeProviderApiKeyFromStorage(localStorage);
        writeProviderApiKeyToStorage(sessionStorage, state.providerSettings.apiKey);
      }
    } catch (error) {
      try {
        writeProviderSettingsToStorage(sessionStorage, state.providerSettings);
        writeProviderApiKeyToStorage(sessionStorage, state.providerSettings.apiKey);
      } catch (fallbackError) {
        // Provider settings are optional convenience; request payload still uses current values.
      }
    }
  }

  function readProviderSettingsFromStorage(storage) {
    try {
      var raw = storage.getItem(PROVIDER_SETTINGS_KEY);
      var apiKey = storage.getItem(PROVIDER_API_KEY) || "";
      if (!raw && !apiKey) {
        return null;
      }

      var settings = {};
      if (raw) {
        try {
          settings = JSON.parse(raw) || {};
        } catch (error) {
          settings = {};
        }
      }
      settings.apiKey = apiKey;
      settings.rememberApiKey = Boolean(apiKey);
      return normalizeProviderSettings(settings);
    } catch (error) {
      return null;
    }
  }

  function writeProviderSettingsToStorage(storage, settings) {
    storage.setItem(
      PROVIDER_SETTINGS_KEY,
      JSON.stringify({
        baseUrl: settings.baseUrl,
        model: settings.model,
        mode: settings.mode
      })
    );
  }

  function writeProviderApiKeyToStorage(storage, apiKey) {
    var value = String(apiKey || "").trim();
    if (value) {
      storage.setItem(PROVIDER_API_KEY, value);
    } else {
      storage.removeItem(PROVIDER_API_KEY);
    }
  }

  function removeProviderApiKeyFromStorage(storage) {
    storage.removeItem(PROVIDER_API_KEY);
  }

  function fillProviderSettings() {
    if (elements.providerBaseUrlInput) elements.providerBaseUrlInput.value = state.providerSettings.baseUrl;
    if (elements.providerModelInput) elements.providerModelInput.value = state.providerSettings.model;
    if (elements.providerModeInput) elements.providerModeInput.value = state.providerSettings.mode;
    if (elements.providerApiKeyInput) elements.providerApiKeyInput.value = state.providerSettings.apiKey;
    if (elements.rememberProviderApiKey) {
      elements.rememberProviderApiKey.checked = Boolean(state.providerSettings.rememberApiKey);
    }
  }

  function clearProviderApiKey() {
    state.providerSettings.apiKey = "";
    state.providerSettings.rememberApiKey = false;
    try {
      removeProviderApiKeyFromStorage(localStorage);
      removeProviderApiKeyFromStorage(sessionStorage);
    } catch (error) {
      // Clearing optional provider credentials should never block the UI.
    }
    fillProviderSettings();
    showToast("API Key 已清除。");
  }

  function normalizeProviderSettings(settings) {
    var mode = String(settings.mode || "auto").trim().toLowerCase();
    if (mode !== "responses" && mode !== "chat") {
      mode = "auto";
    }

    return {
      baseUrl: String(settings.baseUrl || "").trim(),
      model: String(settings.model || "").trim(),
      mode: mode,
      apiKey: String(settings.apiKey || "").trim(),
      rememberApiKey: Boolean(settings.rememberApiKey)
    };
  }

  function saveLocalLinks(links) {
    var localLinks = links.filter(function (link) {
      return link.source === "local";
    });

    localStorage.setItem(STORAGE_KEY, JSON.stringify(localLinks));
  }

  function saveTaxonomy() {
    localStorage.setItem(
      TAXONOMY_KEY,
      JSON.stringify({
        categories: state.taxonomy.categories,
        tags: state.taxonomy.tags
      })
    );
  }

  function saveAll() {
    saveLocalLinks(state.localLinks);
    saveTaxonomy();
  }

  return {
    getSeedLinks,
    loadLocalLinks,
    loadTaxonomy,
    loadAdminToken,
    saveAdminToken,
    normalizeThemeMode,
    resolveThemeMode,
    loadLauncherRecent,
    saveLauncherRecent,
    prefersDarkScheme,
    loadThemeMode,
    saveTheme,
    loadRecentOpens,
    saveRecentOpens,
    loadRecentTools,
    saveRecentTools,
    loadTimerSettings,
    saveTimerSettings,
    normalizeTimerSettings,
    loadDailyChecklist,
    saveDailyChecklist,
    loadToolCountdowns,
    saveToolCountdowns,
    getNextCountdownDate,
    getCountdownDaysLeft,
    loadReadingList,
    saveReadingList,
    toggleReadingMark,
    migrateCompletedReadingList,
    loadOpenCounts,
    saveOpenCounts,
    getOpenCount,
    loadDailyWordLevel,
    saveDailyWordLevel,
    loadDailyWordSession,
    saveDailyWordSession,
    loadDailyTopicHistory,
    saveDailyTopicHistory,
    loadResultDensity,
    saveResultDensity,
    loadSavedFilterViews,
    saveSavedFilterViews,
    loadDeletedItems,
    saveDeletedItems,
    saveLastBackupAt,
    loadLastBackupAt,
    isBackupStale,
    loadProviderSettings,
    saveProviderSettings,
    fillProviderSettings,
    clearProviderApiKey,
    normalizeProviderSettings,
    saveLocalLinks,
    saveTaxonomy,
    saveAll
  };
}
