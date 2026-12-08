import "./markdown.js";
import { compileSearch, matchesSearch, searchScore, getHighlightRanges } from "./search.js";
import { createPreferencesSync } from "./preferences-sync.js";
import { canonicalUrlKey, migrateReadingList } from "./url-key.js";
import { countCollectionFacets } from "./collection-counts.js";
import { bindCollectionContextMenu } from "./context-menu.js";
import { createApiClient } from "./api-client.js";
import { collectElements } from "./dom.js";
import {
  DAILY_TOPIC_HISTORY_LIMIT,
  DENSITY_COMFORTABLE,
  DENSITY_COMPACT,
  LAUNCHER_RECENT_LIMIT,
  RECENT_LIMIT,
  SESSION_ADMIN_MARKER,
  THEME_CLASSIC,
  THEME_NIGHT,
  THEME_OBSESSION,
  THEME_SYSTEM,
  createPersistenceController,
  createState,
  normalizeDailyTopicInput
} from "./state.js";
import { createSnapshotAndDraftController } from "./storage.js";
import { createLinkCrudController, createPwaShareController } from "../features/links.js";
import { createNoteCrudController, createNoteVoiceController } from "../features/notes.js";
import { createAdminOrganizationController, createAdminTotpController } from "../features/admin.js";

  "use strict";

  var SW_VERSION_KEY = "sparkbox.sw-version.v1";
  var UNSAVED_DRAFT_KEY = "sparkbox.unsaved-draft.v1";
  var EDITOR_DRAFTS_KEY = "sparkbox.editor-drafts.v1";
  var editorGenerations = { link: 0, note: 0 };
  var editorBaselines = {};
  var editorDraftIds = { link: "", note: "" };
  var remoteItemMutations = new Map();
  var tagLookupQuery = "";
  var tagLookupComposing = false;
  var tagLookupWasAdmin = false;
  var RESULT_BATCH_SIZE = 48;
  var resultRenderLimit = RESULT_BATCH_SIZE;
  var resultFilterKey = "";
  var closeCollectionContextMenu;
  var TOOLBOX_2FA_KEY = "toolbox.totp-accounts.v1";
  var ADMIN_PREFERENCES_KEY = "sparkbox.admin-preferences.v1";
  var ALL_CATEGORY = "全部";
  var UNCATEGORIZED = "未分类";
  var VISIBILITY_PUBLIC = "public";
  var VISIBILITY_PRIVATE = "private";
  var VISIBILITY_ALL = "all";
  var NEW_CATEGORY_VALUE = "__new__";
  var MAX_NOTE_LENGTH = 20000;
  var THEME_LABELS = { classic: "经典主题", obsession: "电气主题", night: "夜间主题", system: "跟随系统" };
  // 跟随系统 → 经典 → 夜间 → 电气 → 跟随系统
  var THEME_NEXT = { system: THEME_CLASSIC, classic: THEME_NIGHT, night: THEME_OBSESSION, obsession: THEME_SYSTEM };
  var THEME_META_COLORS = { classic: "#f6f7f9", obsession: "#f8d84a", night: "#0a0f14" };
  var WORD_SESSION_SIZE = 10;
  var EXPORT_MODE_SHARE = "share";
  var EXPORT_MODE_BACKUP = "backup";
  var SHARE_FORMAT = "obsession-bookmarks-share.v1";
  var BACKUP_FORMAT = "obsession-sparkbox-backup.v1";
  var ENCRYPTED_BACKUP_FORMAT = "obsession-sparkbox-backup-encrypted.v1";
  var SMART_IMAGE_MAX_EDGE = 1600;
  var SMART_IMAGE_QUALITY = 0.82;
  var SMART_IMAGE_IMPORT_TIMEOUT_MS = 45000;
  var API_REQUEST_TIMEOUT_MS = 30000;
  var REQUEST_TIMEOUT_MESSAGE = "请求超时，请检查网络后重试。";
  var REQUEST_CANCELED_MESSAGE = "请求已取消。";
  var OFFLINE_MESSAGE = "当前离线，请检查网络连接。";
  var OFFLINE_NO_CACHE_MESSAGE = "当前离线且无可用缓存，暂无法读取云端收藏。";
  var NETWORK_ERROR_MESSAGE = "网络连接异常，请检查网络后重试。";
  var REQUEST_RATE_LIMIT_MESSAGE = "请求过于频繁，请稍后再试。";
  var REQUEST_FORBIDDEN_MESSAGE = "请求被拒绝，请稍后重试。";
  var BACKEND_UNAVAILABLE_MESSAGE = "云端服务暂时不可用，请稍后重试。";
  var DEFAULT_REQUEST_FAILED_MESSAGE = "请求失败，请稍后再试。";
  var TOAST_PARTIAL_REMOTE_UNAVAILABLE = "部分云端数据暂不可用：";
  var TOAST_OFFLINE_CACHE_MODE = "离线模式：正在显示缓存的公开收藏与笔记。";
  var TOAST_REMOTE_FALLBACK_LOCAL = "云端数据暂不可用，已显示本地收藏。";
  var TOAST_ADMIN_TOKEN_INVALID = "管理员口令不正确，已退出管理员模式。";
  var TOAST_SYNC_INTERRUPTED = "剩余云端数据同步中断，已显示已加载部分。";
  var SHARE_DB_NAME = "sparkbox-mobile.v1";
  var SHARE_STORE_NAME = "shareInbox";
  var SHARE_PAYLOAD_TTL_MS = 30 * 60 * 1000;
  var INITIAL_PAGE_LIMIT = 100;
  var CLOUD_CACHE_KEY = "sparkbox-cloud-cache.v1";
  var CLOUD_CACHE_TTL_MS = 14 * 24 * 60 * 60 * 1000;
  var TOOLBOX_TOOLS = [
    {
      id: "text-cleaner",
      title: "文本净化器",
      summary: "清理空行、首尾空格和重复行，适合整理复制来的文本。",
      icon: "T",
      keywords: ["文本", "清理", "去重", "空行", "trim"]
    },
    {
      id: "json-formatter",
      title: "JSON 整理器",
      summary: "格式化或压缩 JSON，并在出错时提示具体位置。",
      icon: "{}",
      keywords: ["json", "格式化", "压缩", "开发"]
    },
    {
      id: "url-tool",
      title: "URL 工具",
      summary: "URL 编码、解码，快速拆出域名、路径和查询参数。",
      icon: "URL",
      keywords: ["url", "编码", "解码", "域名", "参数"]
    },
    {
      id: "password-generator",
      title: "密码生成器",
      summary: "按长度和字符类型生成随机密码，只保存在当前页面。",
      icon: "PW",
      keywords: ["密码", "随机", "安全", "password"]
    },
    {
      id: "focus-timer",
      title: "专注计时器",
      summary: "25/5 番茄钟，也可以自定义专注和休息分钟。",
      icon: "25",
      keywords: ["番茄钟", "计时", "专注", "timer"]
    },
    {
      id: "daily-checklist",
      title: "今日清单",
      summary: "按日期保存当天待办，临时事项不再散在聊天窗口里。",
      icon: "✓",
      keywords: ["待办", "清单", "todo", "今天"]
    },
    {
      id: "qr-generator",
      title: "二维码",
      summary: "把网址或文字变成二维码，收藏卡片上也有一键生成按钮。",
      icon: "▣",
      keywords: ["二维码", "qrcode", "扫码", "分享", "传输"]
    },
    {
      id: "totp-manager",
      title: "2FA 管理器",
      summary: "保存 TOTP 账号并生成动态验证码，支持二维码导入，数据仅本地存储。",
      icon: "2FA",
      keywords: ["2fa", "totp", "验证码", "动态口令", "otpauth", "二维码"]
    },
    {
      id: "countdown-days",
      title: "倒数日",
      summary: "记录考试、上线、纪念日，自动算还剩多少天，支持按年重复。",
      icon: "D-",
      keywords: ["倒数", "纪念日", "天数", "倒计时", "countdown"]
    },
    {
      id: "image-compress",
      title: "图片压缩",
      summary: "手机截图太大？调整尺寸和质量，一键压小保存。",
      icon: "IMG",
      keywords: ["图片", "压缩", "截图", "缩放", "image"]
    },
    {
      id: "unit-convert",
      title: "单位换算",
      summary: "长度、重量、温度、数据量常用单位互查。",
      icon: "≈",
      keywords: ["单位", "换算", "长度", "重量", "温度", "数据量"]
    },
    {
      id: "base64-tool",
      title: "Base64",
      summary: "文本 Base64 编码解码，中文自动按 UTF-8 处理。",
      icon: "64",
      keywords: ["base64", "编码", "解码", "开发"]
    },
    {
      id: "text-diff",
      title: "文本对比",
      summary: "逐行比较两段文字，改了什么一目了然。",
      icon: "±",
      keywords: ["对比", "diff", "差异", "版本"]
    },
    {
      id: "color-tool",
      title: "颜色工具",
      summary: "取色、HEX/RGB/HSL 互转，检查文字对比度是否达标。",
      icon: "◐",
      keywords: ["颜色", "取色", "color", "hex", "rgb", "对比度"]
    },
    {
      id: "regex-tool",
      title: "正则测试",
      summary: "实时测试正则表达式，命中部分高亮显示。",
      icon: ".*",
      keywords: ["正则", "regexp", "regex", "匹配", "开发"]
    }
  ];

  var elements = collectElements();
  var state = createState();
  const {
    getSeedLinks,
    loadLocalLinks,
    loadTaxonomy,
    loadAdminToken,
    saveAdminToken,
    resolveThemeMode,
    loadLauncherRecent,
    saveLauncherRecent,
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
  } = createPersistenceController({
    state,
    elements,
    showToast,
    clampNumber,
    unique,
    closeContextMenu: function () { closeCollectionContextMenu?.(); },
    isPreferencesSyncActive: function () { return Boolean(adminPreferencesSync && adminPreferencesSync.active); },
    startAdminPreferencesSync,
    stopAdminPreferencesSync,
    notifyPreferencesChanged: function () { return adminPreferencesSync.changed(); },
    renderDraftBanner: function () { renderDraftBanner(); },
    renderCollection
  });

  var seedLinks = getSeedLinks();
  var localLinks = loadLocalLinks();
  var initialLinks = mergeLinks(seedLinks, localLinks);
  var initialAdminToken = loadAdminToken();
  var initialThemeMode = loadThemeMode();
  Object.assign(state, {
    query: "",
    category: ALL_CATEGORY,
    tag: "",
    sort: "favorite",
    useCase: "",
    visibilityFilter: VISIBILITY_ALL,
    showLocalData: false,
    resultDensity: loadResultDensity(),
    savedFilterViews: loadSavedFilterViews(),
    deletedItems: loadDeletedItems(),
    pendingBackupImport: null,
    themeMode: initialThemeMode,
    theme: resolveThemeMode(initialThemeMode),
    failedBackupImport: null,
    recentOpens: loadRecentOpens(),
    recentTools: loadRecentTools(),
    launcherQuery: "",
    launcherActiveIndex: 0,
    launcherRecent: loadLauncherRecent(),
    dailyTopic: "ai",
    dailyTopicHistory: loadDailyTopicHistory(),
    dailyRadar: getEmptyDailyRadar(),
    dailyLoading: false,
    dailyError: "",
    dailyWordLevel: loadDailyWordLevel(),
    dailyWordSession: loadDailyWordSession(),
    activeToolId: "",
    timerSettings: loadTimerSettings(),
    dailyChecklist: loadDailyChecklist(),
    toolCountdowns: loadToolCountdowns(),
    readingList: loadReadingList(),
    readingListOnly: false,
    openCounts: loadOpenCounts(),
    links: initialLinks,
    remoteLinks: [],
    localLinks: localLinks,
    seedLinks: seedLinks,
    notes: [],
    taxonomy: buildTaxonomy(initialLinks, initialAdminToken ? loadTaxonomy() : null),
    adminToken: initialAdminToken,
    authGeneration: 0,
    providerSettings: loadProviderSettings(),
    cloudAvailable: false,
    loadingRemote: false,
    remoteFullLoad: null,
    remoteLoadGeneration: 0,
    offlineCacheMode: false,
    offlineSavedAtLabel: "",
    smartDraft: null,
    smartImageMode: "url",
    smartImageCandidates: [],
    smartImageFile: null,
    smartImagePreviewUrl: "",
    sharePayloadId: "",
    sharedTitle: "",
    adminAuthenticated: Boolean(initialAdminToken),
    editingLink: null,
    editingNote: null,
    selectedItems: new Set(),
    totpSecrets: [],
    editingTotp: null,
    totpUpdateInterval: null,
    toolboxTotpAccounts: [],
    toolboxTotpInterval: null,
    toolboxTotpTab: "saved",
    linkTitleAutofilled: false,
    remoteFailure: "",
    remoteSyncing: false,
    lazyFeatures: Object.create(null)
  });

  var adminPreferencesSync = createPreferencesSync({
    isAdmin: function () { return Boolean(state.adminToken); },
    request: function (method, payload) {
      return requestJson("/api/admin/preferences", {
        method: method,
        headers: adminHeaders(),
        body: payload ? JSON.stringify(payload) : undefined
      });
    },
    readLocal: function () { return { readingList: Array.from(state.readingList), savedFilterViews: state.savedFilterViews }; },
    applyLocal: function (preferences) {
      state.readingList = new Set(state.remoteCollectionComplete ? migrateReadingList(preferences.readingList, state.links) : preferences.readingList);
      state.savedFilterViews = preferences.savedFilterViews;
      renderSavedFilterViews();
      renderCollection();
    },
    loadCache: function () {
      try { return JSON.parse(localStorage.getItem(ADMIN_PREFERENCES_KEY) || "null"); } catch (error) { return null; }
    },
    saveCache: function (cache) {
      try { localStorage.setItem(ADMIN_PREFERENCES_KEY, JSON.stringify(cache)); } catch (error) {
        showToast("本机偏好缓存空间不足，当前修改仍保留在页面中。", 4200);
      }
    },
    onStatus: function (status) { state.preferencesSyncStatus = status; renderAdminStatusBar(); },
    onError: function (error) { showToast(error && error.capacity ? error.message : "稍后读和常用视图暂未同步，已保存在本机；联网后会重试。", 6500); }
  });

  function startAdminPreferencesSync() {
    return adminPreferencesSync.start();
  }

  function stopAdminPreferencesSync() {
    if (!adminPreferencesSync.active) return;
    adminPreferencesSync.stop();
    state.preferencesSyncStatus = "";
    state.readingList = loadReadingList();
    state.savedFilterViews = loadSavedFilterViews();
    state.readingListOnly = false;
    state.query = "";
    state.category = ALL_CATEGORY;
    state.tag = "";
    state.useCase = "";
    if (elements.searchInput) elements.searchInput.value = "";
    if (elements.useCaseFilter) elements.useCaseFilter.value = "";
    renderSavedFilterViews();
    renderCollection();
  }

  var actionDialogResolve = null;
  var modalReturnFocus = new WeakMap();

  function loadLazyFeature(name) {
    if (typeof window.__sparkboxLoadFeature === "function") {
      return window.__sparkboxLoadFeature(name);
    }

    var paths = {
      "quick-launcher": "./src/features/quick-launcher.js",
      toolbox: "./src/toolbox/index.js",
      radar: "./src/features/radar.js",
      "import-export": "./src/features/import-export.js",
      qr: "./src/toolbox/qr.js"
    };
    return paths[name] ? import(paths[name]) : Promise.reject(new Error("功能模块不存在。"));
  }

  function ensureLazyFeature(name, trigger, callback) {
    if (state.lazyFeatures[name]) {
      return Promise.resolve().then(callback);
    }

    if (trigger) {
      trigger.disabled = true;
      trigger.setAttribute("aria-busy", "true");
    }
    if (elements.toolboxDialogBody && name === "toolbox") {
      elements.toolboxDialogBody.textContent = "正在加载百宝箱…";
    }

    return loadLazyFeature(name)
      .then(function () {
        state.lazyFeatures[name] = true;
        return callback();
      })
      .catch(function (error) {
        showToast(error && error.message ? error.message : "功能模块加载失败，请稍后重试。", 4200);
      })
      .finally(function () {
        if (trigger) {
          trigger.disabled = false;
          trigger.setAttribute("aria-busy", "false");
        }
      });
  }

  async function restoreAdminSession() {
    if (state.adminToken) {
      return false;
    }
    var sessionGeneration = state.authGeneration;
    try {
      var body = await requestJson("/api/admin/session", { credentials: "include" });
      if (!body.authenticated || sessionGeneration !== state.authGeneration || state.adminToken) {
        return false;
      }
      state.authGeneration += 1;
      saveAdminToken(SESSION_ADMIN_MARKER);
      state.adminAuthenticated = true;
      void startAdminPreferencesSync();
      render();
      await loadRemoteLinks();
      await loadTotpSecrets();
      return true;
    } catch (error) {
      return false;
    }
  }

  async function establishAdminSession(token, rememberDevice) {
    if (!token) {
      return false;
    }
    var sessionGeneration = state.authGeneration;
    try {
      var body = await requestJson("/api/admin/session", {
        method: "POST",
        credentials: "include",
        body: JSON.stringify({ token: token, rememberDevice: Boolean(rememberDevice) }),
        headers: { "Content-Type": "application/json" }
      });
      if (sessionGeneration !== state.authGeneration) {
        if (!state.adminToken) void clearAdminSession();
        return false;
      }
      if (!body.authenticated) {
        return false;
      }
      saveAdminToken(SESSION_ADMIN_MARKER);
      state.adminAuthenticated = true;
      if (!adminPreferencesSync.active) void startAdminPreferencesSync();
      render();
      await loadTotpSecrets();
      return true;
    } catch (error) {
      return false;
    }
  }

  async function clearAdminSession() {
    stopAdminPreferencesSync();
    state.totpSecrets = [];
    state.editingTotp = null;
    stopTotpUpdater();
    if (elements.totpManagerList) elements.totpManagerList.replaceChildren();
    try {
      await requestJson("/api/admin/session", {
        method: "DELETE",
        credentials: "include"
      });
    } catch (error) {
      // Local logout still clears the in-memory and session-only state.
    }
  }

  function rebuildVisibleLinks() {
    if (state.cloudAvailable) {
      state.links = state.showLocalData
        ? mergeLinks(state.seedLinks, state.remoteLinks, state.localLinks)
        : state.remoteLinks.slice();
      return;
    }

    state.links = mergeLinks(state.seedLinks, state.localLinks);
  }

  function rebuildTaxonomy() {
    state.taxonomy = buildTaxonomy(getAllItems(), state.adminToken ? loadTaxonomy() : null);
  }

  function resetUnavailableTaxonomyFilters() {
    if (state.category !== ALL_CATEGORY && !getCategories().includes(state.category)) {
      state.category = ALL_CATEGORY;
    }
    if (state.tag && !getTags().includes(state.tag)) {
      state.tag = "";
    }
  }

  function mergeLinks() {
    var byUrl = new Map();
    var lists = Array.prototype.slice.call(arguments);

    lists.forEach(function (links) {
      (Array.isArray(links) ? links : []).forEach(function (link) {
        var normalized = normalizeLink(link);
        if (!normalized.url) {
          return;
        }

        var key = canonicalUrlKey(normalized.url);
        var existing = byUrl.get(key);
        if (existing && getSourceRank(existing.source) > getSourceRank(normalized.source)) {
          return;
        }

        byUrl.set(key, normalized);
      });
    });

    return Array.from(byUrl.values());
  }

  function getSourceRank(source) {
    if (source === "remote") {
      return 3;
    }

    if (source === "local") {
      return 2;
    }

    return 1;
  }

  function normalizeLink(link) {
    var url = String(link.url || "").trim();
    var source = normalizeSource(link.source);
    var tags = Array.isArray(link.tags)
      ? link.tags
      : String(link.tags || "")
          .split(",")
          .map(function (tag) {
            return tag.trim();
          })
          .filter(Boolean);

    return {
      id: link.id || "link-" + Date.now() + "-" + Math.random().toString(16).slice(2),
      type: "link",
      title: String(link.title || getHostname(url) || "未命名链接").trim(),
      url: url,
      category: normalizeName(link.category) || UNCATEGORIZED,
      tags: unique(tags.map(normalizeName)),
      useCase: normalizeUseCase(link.useCase || link.use_case),
      description: String(link.description || "").trim(),
      note: normalizeNote(link.note),
      addedAt: link.addedAt || new Date().toISOString().slice(0, 10),
      favorite: Boolean(link.favorite),
      imageUrl: String(link.imageUrl || link.image_url || "").trim(),
      faviconUrl: String(link.faviconUrl || link.favicon_url || "").trim(),
      visibility: normalizeVisibility(link.visibility, source === "seed" ? VISIBILITY_PUBLIC : VISIBILITY_PRIVATE),
      source: source
    };
  }

  function normalizeStandaloneNote(note) {
    var source = normalizeSource(note.source);
    var tags = Array.isArray(note.tags)
      ? note.tags
      : String(note.tags || "")
          .split(",")
          .map(function (tag) {
            return tag.trim();
          })
          .filter(Boolean);

    return {
      id: note.id || "note-" + Date.now() + "-" + Math.random().toString(16).slice(2),
      type: "note",
      title: String(note.title || "未命名笔记").trim(),
      content: normalizeNote(note.content),
      category: normalizeName(note.category) || UNCATEGORIZED,
      tags: unique(tags.map(normalizeName)),
      useCase: normalizeUseCase(note.useCase || note.use_case),
      visibility: normalizeVisibility(note.visibility, VISIBILITY_PRIVATE),
      favorite: Boolean(note.favorite),
      addedAt: note.addedAt || note.added_at || new Date().toISOString(),
      updatedAt: note.updatedAt || note.updated_at || note.addedAt || note.added_at || new Date().toISOString(),
      source: source === "seed" ? "remote" : source
    };
  }

  function normalizeNote(value) {
    return String(value || "")
      .replace(/\r\n?/g, "\n")
      .trim()
      .slice(0, MAX_NOTE_LENGTH);
  }

  function normalizeUseCase(value) {
    return normalizeName(value).slice(0, 40);
  }

  function normalizeVisibility(visibility, fallback) {
    if (visibility === VISIBILITY_PUBLIC || visibility === VISIBILITY_PRIVATE) {
      return visibility;
    }

    return fallback || VISIBILITY_PRIVATE;
  }

  function normalizeVisibilityFilter(value) {
    if (value === VISIBILITY_PUBLIC || value === VISIBILITY_PRIVATE) {
      return value;
    }

    return VISIBILITY_ALL;
  }

  function getEmptyDailyRadar() {
    return {
      dateKey: "",
      topic: "ai",
      generatedAt: "",
      github: [],
      papers: [],
      words: {
        dateKey: "",
        cet4: [],
        cet6: [],
        examWindow: "",
        note: ""
      },
      cache: {}
    };
  }

  function normalizeDailyRadar(value) {
    var radar = value && typeof value === "object" ? value : {};
    var words = radar.words && typeof radar.words === "object" ? radar.words : {};
    return {
      dateKey: String(radar.dateKey || words.dateKey || ""),
      topic: String(radar.topic || state.dailyTopic || "ai"),
      generatedAt: String(radar.generatedAt || ""),
      github: Array.isArray(radar.github) ? radar.github.map(normalizeGithubRadarItem).filter(Boolean) : [],
      papers: Array.isArray(radar.papers) ? radar.papers.map(normalizePaperRadarItem).filter(Boolean) : [],
      words: {
        dateKey: String(words.dateKey || radar.dateKey || ""),
        cet4: Array.isArray(words.cet4) ? words.cet4.map(normalizeWordItem).filter(Boolean) : [],
        cet6: Array.isArray(words.cet6) ? words.cet6.map(normalizeWordItem).filter(Boolean) : [],
        examWindow: String(words.examWindow || ""),
        note: String(words.note || "")
      },
      cache: radar.cache || {}
    };
  }

  function normalizeGithubRadarItem(item) {
    if (!item || !item.url) {
      return null;
    }
    return {
      type: "daily-github",
      id: String(item.id || item.fullName || item.url),
      title: String(item.fullName || item.name || "GitHub repo"),
      name: String(item.name || item.fullName || ""),
      description: String(item.description || ""),
      introZh: String(item.introZh || ""),
      reasonZh: String(item.reasonZh || ""),
      originalSummary: String(item.originalSummary || item.description || ""),
      url: String(item.url || ""),
      stars: Number(item.stars || 0),
      language: String(item.language || ""),
      updatedAt: String(item.updatedAt || ""),
      owner: String(item.owner || "")
    };
  }

  function normalizePaperRadarItem(item) {
    if (!item || !item.url) {
      return null;
    }
    return {
      type: "daily-paper",
      id: String(item.id || item.url),
      title: String(item.title || "AI paper"),
      authors: Array.isArray(item.authors) ? item.authors.map(String).filter(Boolean).slice(0, 4) : [],
      summary: String(item.summary || ""),
      introZh: String(item.introZh || ""),
      reasonZh: String(item.reasonZh || ""),
      originalSummary: String(item.originalSummary || item.summary || ""),
      url: String(item.url || ""),
      source: String(item.source || "paper"),
      publishedAt: String(item.publishedAt || "")
    };
  }

  function normalizeWordItem(item) {
    if (!item || !item.word) {
      return null;
    }
    return {
      id: String(item.id || item.word),
      word: String(item.word),
      meaning: String(item.meaning || "")
    };
  }

  function normalizeSource(source) {
    return source === "local" || source === "remote" ? source : "seed";
  }

  function normalizeName(value) {
    return String(value || "").trim().replace(/\s+/g, " ");
  }

  function clampNumber(value, min, max, fallback) {
    var number = Number(value);
    if (!Number.isFinite(number)) {
      number = fallback;
    }
    return Math.min(max, Math.max(min, Math.round(number)));
  }

  function unique(values) {
    return Array.from(
      new Set(
        values
          .map(function (value) {
            return String(value || "").trim();
          })
          .filter(Boolean)
      )
    );
  }

  function sortByChinese(values) {
    return values.slice().sort(function (a, b) {
      return a.localeCompare(b, "zh-Hans-CN");
    });
  }

  function getHostname(url) {
    var raw = String(url || "").trim();
    if (!raw) {
      return "";
    }
    var host = parseHostname(raw);
    if (host) {
      return host;
    }
    // 用户经常直接粘贴不带协议头的网址，例如 ikuuu.foo/auth/register?code=g1KL
    if (!/^[a-z][a-z0-9+.-]*:\/\//i.test(raw)) {
      return parseHostname("https://" + raw);
    }
    return "";
  }

  function parseHostname(url) {
    try {
      return new URL(url)
        .hostname.replace(/^www\./, "")
        .replace(/\.$/, "");
    } catch (error) {
      return "";
    }
  }

  var SITE_LABEL_SUFFIXES = [
    "co.uk", "co.jp", "co.kr", "co.nz", "co.za", "co.in", "co.id",
    "com.au", "com.br", "com.cn", "com.hk", "com.mx", "com.sg", "com.tw", "com.tr",
    "com.ar", "com.my", "com.ph", "com.vn", "com.pk",
    "org.cn", "net.cn", "gov.cn",
    "ac.uk", "ac.cn", "ac.jp", "ac.kr",
    "ne.jp", "or.jp",
    "ltd.uk", "plc.uk",
    "xn--p1ai"
  ];

  var IPV4_HOST_PATTERN = /^\d{1,3}(?:\.\d{1,3}){3}$/;
  var FALLBACK_LINK_TITLE = "未命名链接";

  function getSiteLabel(url) {
    var host = getHostname(url);
    if (!host) {
      return "";
    }
    // 直接用 IP 访问时没有可截取的名称部分，整段 IP 就是最合适的标题
    if (IPV4_HOST_PATTERN.test(host) || host.indexOf(":") !== -1) {
      return host.replace(/^\[/, "").replace(/\]$/, "");
    }
    var labels = host.split(".").reverse();
    var suffixCount = 1;
    if (labels.length >= 2) {
      var two = labels[1] + "." + labels[0];
      if (SITE_LABEL_SUFFIXES.indexOf(two) !== -1) {
        suffixCount = 2;
      }
    }
    if (labels.length >= 3 && suffixCount === 1) {
      var three = labels[2] + "." + labels[1] + "." + labels[0];
      if (SITE_LABEL_SUFFIXES.indexOf(three) !== -1) {
        suffixCount = 3;
      }
    }
    if (labels.length <= suffixCount) {
      return host;
    }
    return labels[suffixCount] || host;
  }

  // 保存链接时标题留空的自动命名：优先取主域名名称部分，解析不出网址时给兜底标题
  function getAutoLinkTitle(url) {
    return getSiteLabel(url) || getHostname(url) || FALLBACK_LINK_TITLE;
  }

  function getDisplayUrl(url) {
    try {
      var parsed = new URL(url);
      var host = parsed.hostname.replace(/^www\./, "");
      var suffix = "";
      if (parsed.pathname && parsed.pathname !== "/") {
        suffix += parsed.pathname;
      }
      suffix += parsed.search || "";
      suffix += parsed.hash || "";

      return trimMiddle(host + suffix, 72);
    } catch (error) {
      return trimMiddle(String(url || "").trim(), 72);
    }
  }

  function trimMiddle(value, maxLength) {
    var text = String(value || "");
    if (text.length <= maxLength) {
      return text;
    }

    var keep = Math.max(8, Math.floor((maxLength - 1) / 2));
    return text.slice(0, keep) + "…" + text.slice(-keep);
  }

  function buildTaxonomy(links, savedTaxonomy) {
    var savedCategories = Array.isArray(savedTaxonomy && savedTaxonomy.categories)
      ? savedTaxonomy.categories
      : [];
    var savedTags = Array.isArray(savedTaxonomy && savedTaxonomy.tags) ? savedTaxonomy.tags : [];
    var linkCategories = links.map(function (link) {
      return link.category;
    });
    var linkTags = links.flatMap(function (link) {
      return link.tags;
    });

    return {
      categories: sortByChinese(unique(savedCategories.concat(linkCategories))),
      tags: sortByChinese(unique(savedTags.concat(linkTags)))
    };
  }

  function getCategories() {
    return [ALL_CATEGORY].concat(state.taxonomy.categories);
  }

  function getTags() {
    return state.taxonomy.tags;
  }

  function getVisibleCategories(counts) {
    return getCategories().filter(function (category) {
      return category === ALL_CATEGORY || category === state.category || countCategory(category, counts) > 0;
    });
  }

  function getVisibleTags(counts) {
    return getTags().filter(function (tag) {
      return tag === state.tag || countTag(tag, counts) > 0;
    });
  }

  function getAllItems() {
    return state.links.concat(state.notes);
  }

  function getFilteredLinks() {
    var query = compileSearch(state.query);
    return getAllItems()
      .filter(function (item) {
        return matchesCurrentFilters(item);
      })
      .sort(function (a, b) { return searchScore(b, query) - searchScore(a, query) || sortLinks(a, b); });
  }

  function matchesCurrentFilters(item) {
    return (
      matchesQuery(item) &&
      matchesCategoryFilter(item, state.category) &&
      matchesTagFilter(item, state.tag) &&
      matchesUseCaseFilter(item, state.useCase) &&
      matchesVisibilityFilter(item) &&
      matchesReadingListFilter(item)
    );
  }

  function matchesReadingListFilter(item) {
    if (!state.readingListOnly) {
      return true;
    }
    return Boolean(item.url && state.readingList.has(canonicalUrlKey(item.url)));
  }

  function matchesQuery(item, searchQuery) {
    var query = compileSearch(searchQuery === undefined ? state.query : searchQuery);
    return matchesSearch(item, query, { fields: getSearchText(item), readingList: state.readingList });
  }

  function matchesCategoryFilter(item, category) {
    return category === ALL_CATEGORY || item.category === category;
  }

  function matchesTagFilter(item, tag) {
    return !tag || item.tags.includes(tag);
  }

  function matchesUseCaseFilter(item, useCase) {
    return !useCase || item.useCase === useCase;
  }

  function matchesVisibilityFilter(item) {
    if (!state.adminToken) return item.visibility !== VISIBILITY_PRIVATE;
    if (state.visibilityFilter === VISIBILITY_ALL) {
      return true;
    }

    return item.visibility === state.visibilityFilter;
  }

  function getSearchText(item) {
    if (item.type === "daily-github") {
      return [item.title, item.name, item.description, item.language, "GitHub 热点"];
    }

    if (item.type === "daily-paper") {
      return [item.title, item.summary, item.authors.join(" "), item.source, "论文 推荐"];
    }

    if (item.type === "daily-word") {
      return [item.word, item.meaning, item.level, "四六级 单词 每日雷达"];
    }

    if (item.type === "daily-radar") {
      return [item.title, item.category, item.useCase, item.tags.join(" "), "热点 论文 单词 学习"];
    }

    if (item.type === "smart-image") {
      return [item.title, item.category, item.useCase, item.tags.join(" "), "图片 截图 识别 收藏 网站"];
    }

    if (item.type === "tool") {
      return [item.title, item.summary, item.category, item.keywords.join(" ")];
    }

    if (item.type === "category-filter") {
      return [item.title, item.category, "分类", "筛选"];
    }

    if (item.type === "tag-filter") {
      return [item.title, item.tag, "标签", "筛选"];
    }

    if (item.type === "note") {
      return [item.title, item.category, item.useCase, item.content, item.tags.join(" ")];
    }

    return [item.title, item.url, item.category, item.useCase, item.description, item.note, item.tags.join(" ")];
  }

  function sortLinks(a, b) {
    if (state.sort === "newest") {
      return getItemDate(b).localeCompare(getItemDate(a)) || a.title.localeCompare(b.title, "zh-Hans-CN");
    }

    if (state.sort === "opens") {
      return (
        getOpenCount(b) - getOpenCount(a) ||
        Number(b.favorite) - Number(a.favorite) ||
        getItemDate(b).localeCompare(getItemDate(a))
      );
    }

    if (state.sort === "title") {
      return a.title.localeCompare(b.title, "zh-Hans-CN");
    }

    if (state.sort === "category") {
      return (
        a.category.localeCompare(b.category, "zh-Hans-CN") ||
        a.title.localeCompare(b.title, "zh-Hans-CN")
      );
    }

    return Number(b.favorite) - Number(a.favorite) || getItemDate(b).localeCompare(getItemDate(a));
  }

  function getItemDate(item) {
    return item.updatedAt || item.addedAt || "";
  }

  function render() {
    var filteredLinks = getFilteredLinks();
    applyTheme();
    renderAdminMode();
    renderAdminStatusBar();
    renderOfflineNotice();
    renderReadingListButton();
    renderMetrics();
    var counts = getCollectionCounts();
    renderCategories(counts);
    renderTags(counts);
    populateCategorySelects();
    populateUseCaseFilter();
    renderManagers();
    renderActiveFilters();
    renderSavedFilterViews();
    renderResultDensity();
    renderAdminHealth();
    renderDeletedItems();
    renderRecentPanel();
    renderDailyRadar();
    renderResults(filteredLinks);
    if (elements.quickLauncherDialog && elements.quickLauncherDialog.open) {
      renderQuickLauncher();
    }
  }

  function renderCollection() {
    syncSavedFilterViewSelection();
    renderReadingListButton();
    var counts = getCollectionCounts();
    renderCategories(counts);
    renderTags(counts);
    renderActiveFilters();
    renderResultDensity();
    renderResults(getFilteredLinks());
    if (elements.quickLauncherDialog && elements.quickLauncherDialog.open) renderQuickLauncher();
  }

  function renderOfflineNotice() {
    if (!elements.offlineNotice) {
      return;
    }

    if (state.offlineCacheMode) {
      elements.offlineNotice.textContent =
        "离线模式：显示 " +
        (state.offlineSavedAtLabel || "最近一次") +
        " 缓存的公开收藏与笔记，联网后自动更新。";
      elements.offlineNotice.hidden = false;
    } else {
      elements.offlineNotice.hidden = true;
    }
  }

  function renderReadingListButton() {
    if (!elements.readingListFilterButton) {
      return;
    }
    var marked = state.readingList.size;
    elements.readingListFilterButton.setAttribute("aria-pressed", String(state.readingListOnly));
    elements.readingListFilterButton.classList.toggle("is-active", state.readingListOnly);
    elements.readingListFilterButton.title = marked
      ? "稍后读队列里有 " + marked + " 个网址"
      : "点击卡片上的“稍后”把网址加入队列";
  }

  function renderAdminMode() {
    if (!elements.adminModeButton) {
      return;
    }

    var enabled = Boolean(state.adminToken);
    if (!enabled && state.visibilityFilter !== VISIBILITY_ALL) {
      state.visibilityFilter = VISIBILITY_ALL;
      if (elements.visibilityFilter) {
        elements.visibilityFilter.value = VISIBILITY_ALL;
      }
    }
    elements.adminModeButton.setAttribute("aria-pressed", String(enabled));
    elements.adminModeButton.classList.toggle("is-active", enabled);
    elements.adminModeButton.lastChild.textContent = enabled ? " 管理员已开启" : " 管理员模式";
    if (elements.visibilityFilterWrap) {
      elements.visibilityFilterWrap.hidden = !enabled;
    }
    if (elements.includeLocalToggleWrap) {
      elements.includeLocalToggleWrap.hidden = !enabled || !state.cloudAvailable;
    }
    if (elements.includeLocalToggle) {
      elements.includeLocalToggle.checked = Boolean(state.showLocalData);
    }
    if (elements.backupButton) {
      elements.backupButton.hidden = !enabled;
    }
    if (elements.openManageDialog) {
      elements.openManageDialog.hidden = !enabled;
    }
    if (elements.manageCategoriesButton) {
      elements.manageCategoriesButton.hidden = !enabled;
    }
    if (elements.manageTagsButton) {
      elements.manageTagsButton.hidden = !enabled;
    }
    if (elements.openDuplicatesDialog) {
      elements.openDuplicatesDialog.hidden = !state.adminToken;
    }
    if (elements.checkLinksButton) {
      elements.checkLinksButton.hidden = !state.adminToken;
    }
    if (elements.duplicateManagerSection) {
      elements.duplicateManagerSection.hidden = !enabled;
    }
    if (elements.adminHealthPanel) {
      elements.adminHealthPanel.hidden = !enabled;
    }
    if (elements.deletedItemsSection) {
      elements.deletedItemsSection.hidden = !enabled;
    }
    if (elements.totpManagerSection) {
      elements.totpManagerSection.hidden = !enabled;
    }
    if (enabled) {
      renderDuplicateManager();
    }
  }

  function renderAdminStatusBar() {
    if (!elements.adminStatusBar) {
      return;
    }

    var enabled = Boolean(state.adminToken);
    var retryButton = document.getElementById("retryPreferencesButton");
    if (retryButton) retryButton.hidden = !enabled || state.preferencesSyncStatus !== "pending";
    elements.adminStatusBar.dataset.mode = enabled ? "admin" : "public";
    elements.adminStatusBar.textContent = enabled
      ? "管理员可管理：私有内容、批量操作、分类标签和备份恢复已开启。"
      : "仅查看公开内容：管理入口、私有收藏和本地历史分类已收起。";
    if (enabled && isBackupStale()) {
      elements.adminStatusBar.textContent += " 最近没有完整备份，建议导出一次备份。";
    }
    if (enabled && state.preferencesSyncStatus === "pending") {
      elements.adminStatusBar.textContent += " 稍后读与常用视图待同步，修改已保存在本机。";
    }
  }

  function renderMetrics() {
    elements.totalCount.textContent = String(getAllItems().length);
    elements.noteCount.textContent = String(state.notes.length);
    elements.categoryCount.textContent = String(state.taxonomy.categories.length);
    elements.tagCount.textContent = String(state.taxonomy.tags.length);
  }

  function renderResultDensity() {
    if (elements.linkGrid) {
      elements.linkGrid.classList.toggle("is-compact", state.resultDensity === DENSITY_COMPACT);
    }
    if (elements.densityToggleButton) {
      elements.densityToggleButton.textContent =
        state.resultDensity === DENSITY_COMPACT ? "卡片视图" : "紧凑视图";
    }
  }

  function toggleResultDensity() {
    state.resultDensity =
      state.resultDensity === DENSITY_COMPACT ? DENSITY_COMFORTABLE : DENSITY_COMPACT;
    saveResultDensity();
    renderCollection();
  }

  function renderSavedFilterViews() {
    if (!elements.savedViewSelect) {
      return;
    }

    var currentValue = elements.savedViewSelect.value;
    elements.savedViewSelect.replaceChildren();
    var placeholder = document.createElement("option");
    placeholder.value = "";
    placeholder.textContent = "选择视图";
    elements.savedViewSelect.append(placeholder);
    state.savedFilterViews.forEach(function (view) {
      var option = document.createElement("option");
      option.value = view.id;
      option.textContent = view.name;
      elements.savedViewSelect.append(option);
    });
    elements.savedViewSelect.value = state.savedFilterViews.some(function (view) {
      return view.id === currentValue;
    })
      ? currentValue
      : "";
    syncSavedFilterViewSelection();
    var manageButton = document.getElementById("manageFilterViewsButton");
    if (manageButton) manageButton.disabled = !state.savedFilterViews.length;
    if (document.getElementById("filterViewsDialog")?.open) renderFilterViewsManager();
  }

  function syncSavedFilterViewSelection() {
    if (!elements.savedViewSelect) return;
    var selected = state.savedFilterViews.find(function (view) { return view.id === elements.savedViewSelect.value; });
    var fields = currentFilterViewFields();
    var defaults = { query: "", category: ALL_CATEGORY, tag: "", sort: "favorite", useCase: "", visibilityFilter: VISIBILITY_ALL };
    if (selected && Object.keys(fields).some(function (key) {
      return fields[key] !== (selected[key] || defaults[key]);
    })) {
      elements.savedViewSelect.value = "";
    }
    if (!elements.savedViewSelect.value) {
      elements.savedViewSelect.options[0].textContent = Object.keys(fields).some(function (key) { return fields[key] !== defaults[key]; }) ? "自定义筛选" : "选择视图";
    }
  }

  async function saveCurrentFilterView() {
    var authGeneration = state.authGeneration;
    var snapshot = currentFilterViewFields();
    var fallbackName = [state.category !== ALL_CATEGORY ? state.category : "", state.tag ? "#" + state.tag : "", state.query]
      .filter(Boolean)
      .join(" · ");
    var name = await promptActionDialog({
      title: "保存常用视图",
      message: "给当前筛选条件起一个短名字，之后可以一键恢复。",
      inputLabel: "视图名称",
      defaultValue: fallbackName || "我的视图",
      confirmText: "保存视图"
    });
    if (!name || authGeneration !== state.authGeneration) {
      return;
    }
    name = name.trim().slice(0, 40);
    if (!name) return;
    var existing = state.savedFilterViews.find(function (view) { return view.name === name; });
    var previous = existing ? JSON.stringify(existing) : null;
    if (existing && !await confirmActionDialog({ title: "更新同名视图？", message: "会用打开保存窗口时的筛选条件更新“" + name + "”，收藏内容不变。", confirmText: "更新视图" })) return;
    if (authGeneration !== state.authGeneration) return;
    if (existing) {
      var current = state.savedFilterViews.find(function (view) { return view.id === existing.id; });
      if (!current || JSON.stringify(current) !== previous || state.savedFilterViews.some(function (view) { return view.id !== existing.id && view.name === name; })) {
        showToast("视图已在同步中变化，请检查后重试。");
        return;
      }
    }
    if (!existing && state.savedFilterViews.length >= 20) { showToast("最多保存 20 个常用视图，请先在“管理视图”中删除不再使用的视图。"); return; }
    var view = Object.assign({}, snapshot, {
      id: existing ? existing.id : "view-" + Date.now() + "-" + Math.random().toString(36).slice(2, 7),
      name: name,
      savedAt: new Date().toISOString()
    });
    state.savedFilterViews = state.savedFilterViews.filter(function (item) { return item.id !== view.id; }).concat(view);
    saveSavedFilterViews();
    renderSavedFilterViews();
    elements.savedViewSelect.value = view.id;
    renderCollection();
    showToast("筛选视图已保存。");
  }

  function currentFilterViewFields() {
    return {
      query: state.readingListOnly && !compileSearch(state.query).unread ? ("is:unread " + state.query).trim() : state.query,
      category: state.category,
      tag: state.tag,
      sort: state.sort,
      useCase: state.useCase,
      visibilityFilter: state.visibilityFilter
    };
  }

  function renderFilterViewsManager() {
    var list = document.getElementById("filterViewsList");
    if (!list) return;
    var panel = list.closest(".dialog-panel");
    var scrollTop = panel.scrollTop;
    var active = list.contains(document.activeElement) ? document.activeElement : null;
    var activeId = active?.closest("[data-view-id]")?.dataset.viewId;
    var activeAction = active && ["rename", "update", "delete"].find(function (action) { return active.classList.contains(action + "-view"); });
    list.replaceChildren();
    if (!state.savedFilterViews.length) {
      var empty = document.createElement("p");
      empty.textContent = "还没有常用视图。设置筛选后，点击“保存视图”即可创建。";
      list.append(empty);
    }
    state.savedFilterViews.forEach(function (view) {
      var row = document.createElement("section");
      row.className = "filter-view-row";
      row.dataset.viewId = view.id;
      var info = document.createElement("div");
      info.className = "filter-view-info";
      var title = document.createElement("h3");
      title.textContent = view.name;
      var description = document.createElement("p");
      description.textContent = [view.query, view.category && view.category !== ALL_CATEGORY ? view.category : "", view.tag ? "#" + view.tag : "", view.useCase, view.visibilityFilter === "private" ? "私有" : view.visibilityFilter === "public" ? "公开" : ""].filter(Boolean).join(" · ") || "全部收藏 · " + ({ newest: "最近收藏", opens: "最常用", title: "标题排序", category: "分类排序" }[view.sort] || "置顶优先");
      info.append(title, description);
      var actions = document.createElement("div");
      actions.className = "filter-view-actions";
      [["rename", "重命名"], ["update", "用当前筛选更新"], ["delete", "删除视图"]].forEach(function (entry) {
        var button = document.createElement("button");
        button.type = "button";
        button.className = "button subtle " + entry[0] + "-view";
        button.textContent = entry[1];
        button.addEventListener("click", function () { void changeSavedFilterView(view.id, entry[0]); });
        actions.append(button);
      });
      row.append(info, actions);
      list.append(row);
    });
    panel.scrollTop = scrollTop;
    if (activeId && activeAction) focusFilterViewControl(activeId, activeAction, false);
  }

  function focusFilterViewControl(id, action, reveal) {
    var row = Array.from(document.getElementById("filterViewsList").children).find(function (item) { return item.dataset.viewId === id; });
    var button = row?.querySelector("." + action + "-view") || document.getElementById("closeFilterViewsDialog");
    button.focus({ preventScroll: true });
    if (reveal) button.scrollIntoView({ block: "nearest" });
  }

  async function changeSavedFilterView(id, action) {
    var view = state.savedFilterViews.find(function (item) { return item.id === id; });
    if (!view) return;
    var generation = state.authGeneration;
    var previous = JSON.stringify(view);
    var updated = Object.assign({}, view);
    if (action === "rename") {
      var name = await promptActionDialog({ title: "重命名视图", inputLabel: "视图名称", defaultValue: view.name, confirmText: "保存名称" });
      if (!name) return;
      name = name.trim().slice(0, 40);
      if (!name) return;
      if (state.savedFilterViews.some(function (item) { return item.id !== id && item.name === name; })) { showToast("已有同名视图，请换一个名称。"); return; }
      updated.name = name;
    } else {
      var fields = currentFilterViewFields();
      var confirmed = await confirmActionDialog({ title: action === "delete" ? "删除这个视图？" : "更新筛选条件？", message: action === "delete" ? "仅删除“" + view.name + "”的筛选配置，收藏和笔记会保留。" : "将“" + view.name + "”更新为当前筛选条件，保留名称和 ID。", confirmText: action === "delete" ? "删除视图" : "更新条件", danger: action === "delete" });
      if (!confirmed) return;
      if (action === "update") Object.assign(updated, fields);
    }
    if (generation !== state.authGeneration || !document.getElementById("filterViewsDialog").open) return;
    var current = state.savedFilterViews.find(function (item) { return item.id === id; });
    if (!current || JSON.stringify(current) !== previous) {
      showToast("视图已在同步中变化，请检查后重试。");
      focusFilterViewControl(current?.id, action, true);
      return;
    }
    var previousIndex = state.savedFilterViews.indexOf(current);
    updated.savedAt = new Date().toISOString();
    state.savedFilterViews = action === "delete" ? state.savedFilterViews.filter(function (item) { return item.id !== id; }) : state.savedFilterViews.map(function (item) { return item.id === id ? updated : item; });
    saveSavedFilterViews();
    renderSavedFilterViews();
    showToast(action === "delete" ? "视图已删除，收藏内容已保留。" : "视图已更新。");
    var next = action === "delete" ? state.savedFilterViews[Math.min(previousIndex, state.savedFilterViews.length - 1)] : updated;
    focusFilterViewControl(next?.id, action === "delete" ? "rename" : action, true);
  }

  function applySavedFilterView(id) {
    var view = state.savedFilterViews.find(function (item) {
      return item.id === id;
    });
    if (!view) {
      return;
    }

    state.query = String(view.query || "");
    state.readingListOnly = false;
    state.category = view.category || ALL_CATEGORY;
    state.tag = String(view.tag || "");
    state.sort = view.sort || state.sort;
    state.useCase = normalizeUseCase(view.useCase || "");
    state.visibilityFilter = normalizeVisibilityFilter(view.visibilityFilter || VISIBILITY_ALL);
    if (elements.searchInput) {
      elements.searchInput.value = state.query;
    }
    if (elements.sortSelect) {
      elements.sortSelect.value = state.sort;
    }
    if (elements.useCaseFilter) {
      elements.useCaseFilter.value = state.useCase;
    }
    if (elements.visibilityFilter) {
      elements.visibilityFilter.value = state.visibilityFilter;
    }
    state.selectedItems.clear();
    renderCollection();
  }

  function applyTheme() {
    state.theme = resolveThemeMode(state.themeMode);
    document.documentElement.dataset.theme = state.theme;
    var nextMode = THEME_NEXT[state.themeMode] || THEME_CLASSIC;
    var currentLabel = THEME_LABELS[state.themeMode] || THEME_LABELS.obsession;
    if (state.themeMode === THEME_SYSTEM) {
      currentLabel += "（当前" + (THEME_LABELS[state.theme] || "") + "）";
    }
    var hint =
      "当前主题：" + currentLabel + "，点击切换到" + THEME_LABELS[nextMode];
    if (elements.themeToggleButton) {
      elements.themeToggleButton.lastChild.textContent = " " + THEME_LABELS[nextMode];
      elements.themeToggleButton.setAttribute("aria-label", hint);
      elements.themeToggleButton.removeAttribute("aria-pressed");
    }
    if (elements.mobileThemeToggle) {
      elements.mobileThemeToggle.textContent = "主题：" + THEME_LABELS[nextMode];
      elements.mobileThemeToggle.setAttribute("aria-label", hint);
    }
    var metaThemeColor = document.querySelector('meta[name="theme-color"]');
    if (metaThemeColor) {
      metaThemeColor.setAttribute(
        "content",
        THEME_META_COLORS[state.theme] || THEME_META_COLORS.obsession
      );
    }
  }

  function bindSystemThemeListener() {
    if (!window.matchMedia) {
      return;
    }
    var query;
    try {
      query = window.matchMedia("(prefers-color-scheme: dark)");
    } catch (error) {
      return;
    }
    var onChange = function () {
      if (state.themeMode === THEME_SYSTEM) {
        applyTheme();
      }
    };
    if (typeof query.addEventListener === "function") {
      query.addEventListener("change", onChange);
    } else if (typeof query.addListener === "function") {
      query.addListener(onChange);
    }
  }

  function toggleTheme() {
    saveTheme(THEME_NEXT[state.themeMode] || THEME_CLASSIC);
    render();
  }

  function getUseCases() {
    return sortByChinese(
      unique(
        ["研究", "写作", "开发", "运营", "灵感"].concat(
          getAllItems().map(function (item) {
            return item.useCase;
          })
        )
      )
    );
  }

  function populateUseCaseFilter() {
    if (!elements.useCaseFilter) {
      return;
    }

    var current = state.useCase;
    elements.useCaseFilter.replaceChildren();
    appendOption(elements.useCaseFilter, "", "全部用途");
    getUseCases().forEach(function (useCase) {
      appendOption(elements.useCaseFilter, useCase, useCase);
    });
    elements.useCaseFilter.value = current && getUseCases().includes(current) ? current : "";
    state.useCase = elements.useCaseFilter.value;
  }

  function renderRecentPanel() {
    if (!elements.recentPanel || !elements.recentList) {
      return;
    }

    elements.recentList.replaceChildren();
    var recentItems = getRecentItems();
    elements.recentPanel.hidden = recentItems.length === 0;
    recentItems.forEach(function (item) {
      var button = document.createElement("button");
      button.className = "recent-item";
      button.type = "button";
      button.innerHTML =
        '<span class="recent-title"></span><span class="recent-meta"></span>';
      button.querySelector(".recent-title").textContent = item.title;
      button.querySelector(".recent-meta").textContent =
        item.type === "tool" ? "百宝箱 · 工具" : item.host || item.category || "网站";
      button.addEventListener("click", function () {
        openItem(item);
      });
      elements.recentList.append(button);
    });
  }

  function getRecentItems() {
    var linksByKey = new Map();
    getAllItems()
      .filter(function (item) {
        return item.type !== "note";
      })
      .forEach(function (link) {
        linksByKey.set(getRecentKey(link), link);
      });

    var linkItems = state.recentOpens
      .map(function (entry) {
        var item = linksByKey.get(entry.key);
        return item ? Object.assign({}, item, { recentOpenedAt: entry.openedAt }) : null;
      })
      .filter(Boolean);
    var toolItems = state.recentTools
      .map(function (entry) {
        var tool = getToolById(entry.id);
        return tool ? Object.assign(toToolItem(tool), { recentOpenedAt: entry.openedAt }) : null;
      })
      .filter(Boolean);

    return linkItems
      .concat(toolItems)
      .sort(function (a, b) {
        return String(b.recentOpenedAt || "").localeCompare(String(a.recentOpenedAt || ""));
      })
      .slice(0, RECENT_LIMIT);
  }


  function getRecentKey(link) {
    return (link.source || "remote") + ":" + (link.id || link.url);
  }

  function recordRecentOpen(link) {
    if (!link || link.type === "note") {
      return;
    }

    var key = getRecentKey(link);
    state.recentOpens = [{ key: key, openedAt: new Date().toISOString() }]
      .concat(
        state.recentOpens.filter(function (entry) {
          return entry.key !== key;
        })
      )
      .slice(0, RECENT_LIMIT);
    saveRecentOpens();
    recordOpenCount(link);
    renderRecentPanel();
  }

  function recordOpenCount(link) {
    var key = canonicalUrlKey(link.url);
    if (!key) {
      return;
    }
    state.openCounts[key] = getOpenCount(link) + 1;
    saveOpenCounts();
  }

  function recordToolOpen(tool) {
    if (!tool) {
      return;
    }

    state.recentTools = [{ id: tool.id, openedAt: new Date().toISOString() }]
      .concat(
        state.recentTools.filter(function (entry) {
          return entry.id !== tool.id;
        })
      )
      .slice(0, RECENT_LIMIT);
    saveRecentTools();
    renderRecentPanel();
  }

  function clearRecentOpens() {
    state.recentOpens = [];
    state.recentTools = [];
    saveRecentOpens();
    saveRecentTools();
    render();
  }

  function openItem(item) {
    if (!item) {
      return;
    }

    if (item.type === "command") {
      if (typeof item.run === "function") {
        item.run();
      }
      return;
    }

    if (item.type === "category-filter") {
      state.category = item.category || ALL_CATEGORY;
      state.tag = "";
      state.selectedItems.clear();
      render();
      return;
    }

    if (item.type === "tag-filter") {
      state.tag = item.tag || "";
      state.selectedItems.clear();
      render();
      return;
    }

    if (item.type === "tool") {
      openToolboxTool(item.id);
      return;
    }

    if (item.type === "smart-image") {
      openSmartDialog("image");
      return;
    }

    if (item.type === "daily-github" || item.type === "daily-paper") {
      window.open(item.url, "_blank", "noopener");
      return;
    }

    if (item.type === "daily-word") {
      openDailyRadar();
      renderDailyWords();
      return;
    }

    if (item.type === "daily-radar") {
      openDailyRadar();
      return;
    }

    if (item.type === "note") {
      if (state.adminToken) {
        openNoteDialog(item);
        return;
      }
      openActionDialog({
        title: item.title || "查看笔记",
        message: item.content || "没有正文",
        confirmText: "关闭",
        showCancel: false,
        markdown: true
      });
      return;
    }

    recordRecentOpen(item);
    window.open(item.url, "_blank", "noopener");
  }

  function openRandomItem() {
    var items = getFilteredLinks();
    if (!items.length) {
      showToast("当前筛选里没有可随机的收藏。");
      return;
    }

    var item = items[Math.floor(Math.random() * items.length)];
    showToast("灵感电击：" + item.title);
    openItem(item);
  }

  function openQuickLauncher() {
    return ensureLazyFeature("quick-launcher", elements.openQuickLauncher, function () {
      return loadLazyFeature("quick-launcher").then(function (module) {
        return module.openQuickLauncher();
      });
    });
  }

  function closeQuickLauncher() {
    if (!state.lazyFeatures["quick-launcher"]) {
      elements.quickLauncherInput.setAttribute("aria-expanded", "false");
      elements.quickLauncherInput.setAttribute("aria-activedescendant", "");
      closeModal(elements.quickLauncherDialog);
      return;
    }
    return loadLazyFeature("quick-launcher").then(function (module) {
      return module.closeQuickLauncher();
    });
  }

  function renderQuickLauncher() {
    if (!state.lazyFeatures["quick-launcher"] || !elements.quickLauncherDialog || !elements.quickLauncherDialog.open) {
      return;
    }
    return loadLazyFeature("quick-launcher").then(function (module) {
      return module.renderQuickLauncher();
    });
  }

  function openShortcutsDialog() {
    openModal(elements.shortcutsDialog);
  }

  function closeShortcutsDialog() {
    closeModal(elements.shortcutsDialog);
  }

  function toToolItem(tool) {
    return Object.assign({}, tool, {
      type: "tool",
      category: "百宝箱",
      useCase: "效率",
      tags: ["工具"],
      favorite: false,
      addedAt: ""
    });
  }

  function getToolById(id) {
    return TOOLBOX_TOOLS.find(function (tool) {
      return tool.id === id;
    });
  }


  function setToolStatus(element, message, type) {
    element.hidden = !message;
    element.textContent = message;
    element.dataset.type = type || "";
  }

  function renderActiveFilters() {
    if (!elements.activeFilters) {
      return;
    }

    elements.activeFilters.replaceChildren();

    addFilterStatus(getSourceLabel());

    if (state.query.trim()) {
      addFilterAction("搜索：" + state.query.trim(), function () {
        state.query = "";
        elements.searchInput.value = "";
        render();
      });
    }

    if (state.readingListOnly) {
      addFilterAction("稍后读（" + state.readingList.size + "）", function () {
        state.readingListOnly = false;
        render();
      });
    }

    if (state.category !== ALL_CATEGORY) {
      addFilterAction("分类：" + state.category, function () {
        state.category = ALL_CATEGORY;
        render();
      });
    }

    if (state.tag) {
      addFilterAction("标签：" + state.tag, function () {
        state.tag = "";
        render();
      });
    }

    if (state.useCase) {
      addFilterAction("用途：" + state.useCase, function () {
        state.useCase = "";
        if (elements.useCaseFilter) {
          elements.useCaseFilter.value = "";
        }
        render();
      });
    }

    if (state.adminToken && state.visibilityFilter !== VISIBILITY_ALL) {
      addFilterAction(
        "可见范围：" + (state.visibilityFilter === VISIBILITY_PRIVATE ? "私有" : "公开"),
        function () {
          state.visibilityFilter = VISIBILITY_ALL;
          elements.visibilityFilter.value = VISIBILITY_ALL;
          render();
        }
      );
    }

    if (state.adminToken && state.cloudAvailable && state.showLocalData) {
      addFilterAction("包含本机/示例", function () {
        state.showLocalData = false;
        rebuildVisibleLinks();
        rebuildTaxonomy();
        render();
      });
    }

    elements.activeFilters.hidden = elements.activeFilters.childElementCount === 0;
  }

  function addFilterStatus(label) {
    var chip = document.createElement("span");
    chip.className = "active-filter-chip is-status";
    chip.textContent = label;
    elements.activeFilters.append(chip);
  }

  function addFilterAction(label, onClick) {
    var button = document.createElement("button");
    button.className = "active-filter-chip";
    button.type = "button";
    button.textContent = label + " ×";
    button.addEventListener("click", onClick);
    elements.activeFilters.append(button);
  }

  function getSourceLabel() {
    if (!state.cloudAvailable) {
      return "来源：本机/示例";
    }

    return state.showLocalData ? "来源：云端 + 本机/示例" : "来源：云端";
  }

  function renderCategories(counts) {
    var focused = elements.categoryList.contains(document.activeElement) ? document.activeElement.dataset.filterValue : null;
    elements.categoryList.replaceChildren();
    getVisibleCategories(counts).forEach(function (category) {
      var button = document.createElement("button");
      button.className = "chip";
      button.type = "button";
      button.dataset.filterValue = category;
      button.setAttribute("aria-pressed", String(category === state.category));
      button.textContent = category + " " + countCategory(category, counts);
      button.addEventListener("click", function () {
        state.category = category;
        renderCollection();
      });
      elements.categoryList.append(button);
    });
    if (elements.exportCurrentCategory) {
      var hasCategory = state.category && state.category !== ALL_CATEGORY;
      elements.exportCurrentCategory.hidden = !hasCategory;
      elements.exportCurrentCategory.textContent = "导出";
      elements.exportCurrentCategory.title = hasCategory ? "导出「" + state.category + "」" : "先选择一个分类";
    }
    restoreFilterFocus(elements.categoryList, focused);
  }

  function renderTags(counts) {
    if (tagLookupWasAdmin && !state.adminToken) {
      tagLookupQuery = "";
      tagLookupComposing = false;
      if (elements.tagLookupInput) elements.tagLookupInput.value = "";
    }
    tagLookupWasAdmin = Boolean(state.adminToken);
    var focused = elements.tagList.contains(document.activeElement) ? document.activeElement.dataset.filterValue : null;
    var tags = getVisibleTags(counts);
    var query = tagLookupQuery.trim().toLowerCase();
    var matches = tags.filter(function (tag) { return !query || tag.toLowerCase().includes(query); });
    var retained = state.tag && tags.includes(state.tag) && !matches.includes(state.tag);
    var shownTags = retained ? [state.tag].concat(matches) : matches;
    if (elements.tagLookup) {
      elements.tagLookup.hidden = tags.length <= 12 && !tagLookupQuery && !elements.tagLookup.contains(document.activeElement);
      elements.clearTagLookup.hidden = !tagLookupQuery;
      elements.tagLookupStatus.hidden = !query;
      elements.tagLookupStatus.textContent = query
        ? (matches.length ? "匹配 " + matches.length + " 个标签" : "没有匹配的标签") + (retained ? "，已保留当前选择" : "")
        : "";
    }
    elements.tagList.replaceChildren();
    shownTags.forEach(function (tag) {
      var button = document.createElement("button");
      button.className = "tag-chip";
      button.type = "button";
      button.dataset.filterValue = tag;
      if (retained && tag === state.tag) button.dataset.lookupRetained = "true";
      button.textContent = "#" + tag + " " + countTag(tag, counts);
      button.setAttribute("aria-pressed", String(tag === state.tag));
      button.addEventListener("click", function () {
        state.tag = state.tag === tag ? "" : tag;
        renderCollection();
      });
      elements.tagList.append(button);
    });
    restoreFilterFocus(elements.tagList, focused);
    if (focused !== null && !shownTags.includes(focused)) {
      var fallback = elements.tagLookup && !elements.tagLookup.hidden
        ? elements.tagLookupInput : elements.tagList.querySelector("button");
      if (fallback) fallback.focus({ preventScroll: true });
    }
  }

  function bindTagLookup() {
    if (!elements.tagLookupInput) return;
    function updateLookup() {
      tagLookupQuery = elements.tagLookupInput.value;
      renderTags(getCollectionCounts());
    }
    function clearLookup() {
      tagLookupComposing = false;
      elements.tagLookupInput.value = "";
      elements.tagLookupInput.focus({ preventScroll: true });
      updateLookup();
    }
    elements.tagLookupInput.addEventListener("compositionstart", function () { tagLookupComposing = true; });
    elements.tagLookupInput.addEventListener("compositionend", function () { tagLookupComposing = false; updateLookup(); });
    elements.tagLookupInput.addEventListener("input", function (event) {
      if (!event.isComposing && !tagLookupComposing) updateLookup();
    });
    elements.tagLookupInput.addEventListener("keydown", function (event) {
      if (event.key === "Escape" && !event.isComposing && !tagLookupComposing && !event.ctrlKey && !event.metaKey && !event.altKey) {
        event.preventDefault();
        event.stopPropagation();
        clearLookup();
      }
    });
    elements.clearTagLookup.addEventListener("click", clearLookup);
    elements.tagLookup.addEventListener("focusout", function () {
      window.setTimeout(function () {
        if (!tagLookupQuery && !elements.tagLookup.contains(document.activeElement)) renderTags(getCollectionCounts());
      }, 0);
    });
  }

  function restoreFilterFocus(container, value) {
    if (value === null) return;
    var button = Array.from(container.children).find(function (child) { return child.dataset.filterValue === value; });
    if (button) button.focus({ preventScroll: true });
  }

  function populateCategorySelects() {
    populateCategorySelect(elements.categorySelect, elements.categorySelect && elements.categorySelect.value);
    populateCategorySelect(elements.smartCategorySelect, elements.smartCategorySelect && elements.smartCategorySelect.value);
    populateCategorySelect(elements.noteCategorySelect, elements.noteCategorySelect && elements.noteCategorySelect.value);
  }

  function populateCategorySelect(select, selectedValue) {
    if (!select) {
      return;
    }

    var current = selectedValue || select.value;
    select.replaceChildren();
    appendOption(select, "", "选择分类");
    state.taxonomy.categories.forEach(function (category) {
      appendOption(select, category, category);
    });
    appendOption(select, NEW_CATEGORY_VALUE, "新分类...");

    if (current && current !== NEW_CATEGORY_VALUE && !state.taxonomy.categories.includes(current)) {
      var option = appendOption(select, current, current);
      select.insertBefore(option, select.querySelector('option[value="' + NEW_CATEGORY_VALUE + '"]'));
    }

    select.value = current && Array.from(select.options).some(function (option) {
      return option.value === current;
    })
      ? current
      : "";
  }

  function appendOption(select, value, label) {
    var option = document.createElement("option");
    option.value = value;
    option.textContent = label;
    select.append(option);
    return option;
  }

  function renderManagers() {
    renderManagerList("category", elements.categoryManagerList, state.taxonomy.categories);
    renderManagerList("tag", elements.tagManagerList, state.taxonomy.tags);
    if (state.adminToken) {
      renderDuplicateManager();
    }
  }

  function renderManagerList(type, container, names) {
    container.replaceChildren();

    if (!names.length) {
      var empty = document.createElement("p");
      empty.className = "manager-empty";
      empty.textContent = type === "category" ? "还没有分类。" : "还没有标签。";
      container.append(empty);
      return;
    }

    names.forEach(function (name) {
      container.append(createManagerItem(type, name));
    });
  }

  function createManagerItem(type, name) {
    var fragment = elements.managerItemTemplate.content.cloneNode(true);
    var item = fragment.querySelector(".manager-item");
    var label = fragment.querySelector(".manager-name");
    var renameButton = fragment.querySelector(".rename-button");
    var deleteButton = fragment.querySelector(".delete-taxonomy-button");
    var count = type === "category" ? countCategoryAll(name) : countTagAll(name);

    item.dataset.name = name;
    label.textContent = type === "category" ? name + " · " + count : "#" + name + " · " + count;

    renameButton.addEventListener("click", function () {
      renameTaxonomy(type, name);
    });

    deleteButton.addEventListener("click", function () {
      deleteTaxonomy(type, name);
    });

    if (type === "category" && name === UNCATEGORIZED && count > 0) {
      deleteButton.disabled = true;
      deleteButton.title = "未分类里还有内容，先移动到其他分类后再删除";
    }

    return fragment;
  }

  function renderMarkdownElement(element, source) {
    if (!element) {
      return;
    }
    if (typeof window.setMarkdown === "function") {
      element.classList.add("markdown-body");
      window.setMarkdown(element, source);
      return;
    }
    element.textContent = String(source == null ? "" : source);
  }

  function renderTextWithMarks(element, text, ranges, emptyText) {
    var value = String(text || "");
    element.replaceChildren();
    if (!ranges.length) {
      if (emptyText) {
        var empty = document.createElement("span");
        empty.className = "tool-status";
        empty.textContent = emptyText;
        element.append(empty);
      }
      return;
    }
    var from = 0;
    ranges.forEach(function (range) {
      if (range[0] > from) {
        element.append(document.createTextNode(value.slice(from, range[0])));
      }
      var mark = document.createElement("mark");
      mark.textContent = value.slice(range[0], range[1]);
      element.append(mark);
      from = range[1];
    });
    if (from < value.length) {
      element.append(document.createTextNode(value.slice(from)));
    }
  }

  function applySearchHighlight(element, text) {
    if (!element) {
      return;
    }
    var ranges = getHighlightRanges(text, compileSearch(state.query));
    if (ranges.length) renderTextWithMarks(element, String(text || ""), ranges);
  }

  function currentResultFilterKey() {
    return JSON.stringify([state.query, state.category, state.tag, state.sort, state.useCase, state.visibilityFilter, state.readingListOnly, state.showLocalData, Boolean(state.adminToken)]);
  }

  function renderResults(links) {
    var previousFocus = captureCollectionFocus();
    var key = currentResultFilterKey();
    var expandedCards = key === resultFilterKey ? Array.from(elements.linkGrid.children).map(function (card) {
      return {
        id: card.dataset.id, type: card.dataset.type,
        excerpt: Boolean(card.querySelector(".card-excerpt[open]")),
        tags: card.querySelector(".card-tags")?.dataset.expanded === "true"
      };
    }).filter(function (card) { return card.excerpt || card.tags; }) : [];
    if (key !== resultFilterKey) { resultFilterKey = key; resultRenderLimit = RESULT_BATCH_SIZE; }
    var duplicateKeys = state.adminToken ? getDuplicateKeys(getAllItems()) : new Set();
    elements.linkGrid.replaceChildren();
    elements.resultsTitle.textContent = state.category === ALL_CATEGORY ? "全部收藏" : state.category;
    var hasAnyContent = getAllItems().length > 0;
    var hasRemoteFailure = Boolean(state.remoteFailure);
    elements.resultsMeta.textContent = state.loadingRemote
      ? "正在加载云端内容…"
      : state.remoteSyncing
        ? links.length + " 个结果 · 正在同步其余内容…"
        : state.remoteFailure
          ? links.length + " 个结果 · 云端部分不可用"
          : links.length + " 个结果";
    elements.resultsPanel.setAttribute("aria-busy", String(state.loadingRemote || state.remoteSyncing));
    elements.retryRemoteButton.hidden = !hasRemoteFailure;
    elements.emptyState.hidden = links.length > 0 || state.loadingRemote;
    elements.clearSearchButton.hidden = !state.query;
    var emptyClear = document.getElementById("emptyClearFilters");
    if (emptyClear) emptyClear.hidden = links.length > 0 || state.loadingRemote || !hasAnyContent;
    if (elements.emptyAddLink) {
      elements.emptyAddLink.hidden =
        elements.emptyState.hidden || hasAnyContent || hasRemoteFailure;
    }
    if (elements.emptyWriteNote) {
      elements.emptyWriteNote.hidden =
        elements.emptyState.hidden || hasAnyContent || hasRemoteFailure || !state.adminToken;
    }
    if (!elements.emptyState.hidden) {
      elements.emptyStateTitle.textContent = state.remoteSyncing
        ? "仍在加载其余内容"
        : hasAnyContent
          ? "没有匹配的内容"
          : hasRemoteFailure
            ? "暂时无法读取云端内容"
            : "还没有收藏或笔记";
      elements.emptyStateMessage.textContent = hasRemoteFailure
        ? hasAnyContent
          ? "当前筛选没有匹配；云端同步不完整，可以重试读取。"
          : "云端请求失败，现有页面没有可用缓存；可以重试读取。"
        : state.remoteSyncing
          ? "当前仅搜索已加载内容，加载完成后会自动更新结果。"
          : hasAnyContent
            ? "换个关键词或清除筛选，找找已有内容。"
            : "先搜索已有内容，或保存一个新链接/笔记。";
    }
    renderBulkBar(links);

    var fragment = document.createDocumentFragment();
    if (state.loadingRemote && !links.length) {
      for (var skeletonIndex = 0; skeletonIndex < 6; skeletonIndex += 1) {
        fragment.append(createSkeletonCard());
      }
    } else {
      links.slice(0, resultRenderLimit).forEach(function (item) {
        fragment.append(
          item.type === "note"
            ? renderNoteCard(item, duplicateKeys)
            : createCard(item, duplicateKeys)
        );
      });
    }
    elements.linkGrid.append(fragment);
    expandedCards.forEach(function (previous) {
      var card = Array.from(elements.linkGrid.children).find(function (candidate) { return candidate.dataset.id === previous.id && candidate.dataset.type === previous.type; });
      if (!card) return;
      var excerpt = card.querySelector(".card-excerpt");
      if (previous.excerpt && excerpt) excerpt.open = true;
      var tags = card.querySelector(".card-tags");
      if (previous.tags && tags) setCardTagsExpanded(tags, true);
    });
    renderResultPagination(links.length);
    restoreCollectionFocus(previousFocus);
  }

  function captureCollectionFocus() {
    var focused = document.activeElement;
    var menuControl = focused?.matches(".card-more > summary") || (focused?.matches(".later-button") && focused.closest(".card-more"));
    var selector = menuControl ? ".card-more > summary" : focused?.matches(".later-button") ? ".later-button" : focused?.matches(".bulk-select input") ? ".bulk-select input" : focused?.matches(".card-excerpt > summary") ? ".card-excerpt > summary" : focused?.matches(".card-tags-toggle") ? ".card-tags-toggle" : focused?.matches(".read-note-button") ? ".read-note-button" : focused?.matches(".note-title") ? ".note-title" : "";
    var card = selector && elements.linkGrid.contains(focused) ? focused.closest(".link-card") : null;
    return card ? { id: card.dataset.id, type: card.dataset.type, index: Array.from(elements.linkGrid.children).indexOf(card), selector: selector } : null;
  }

  function restoreCollectionFocus(previous) {
    if (!previous || document.querySelector("dialog[open]")) return;
    var cards = Array.from(elements.linkGrid.children);
    var card = cards.find(function (item) { return item.dataset.id === previous.id && item.dataset.type === previous.type; }) || cards[Math.min(previous.index, cards.length - 1)];
    var target = card?.querySelector(previous.selector) || card?.querySelector(".card-title, .note-title") || elements.resultsTitle;
    if (target === elements.resultsTitle) target.tabIndex = -1;
    revealCollectionFocus(target);
  }

  function renderResultPagination(total) {
    var pagination = document.getElementById("resultPagination");
    var button = document.getElementById("loadMoreResults");
    if (!pagination || !button) return;
    var displayed = Math.min(total, resultRenderLimit);
    pagination.hidden = total <= RESULT_BATCH_SIZE;
    document.getElementById("resultsProgress").textContent = "已显示 " + displayed + " / " + total + " 项";
    button.hidden = displayed >= total;
    button.textContent = "再显示 " + Math.min(RESULT_BATCH_SIZE, Math.max(0, total - displayed)) + " 项";
  }

  function loadMoreCollectionResults() {
    var links = getFilteredLinks();
    if (currentResultFilterKey() !== resultFilterKey) { renderResults(links); return; }
    var start = Math.min(resultRenderLimit, links.length);
    resultRenderLimit += RESULT_BATCH_SIZE;
    var duplicateKeys = state.adminToken ? getDuplicateKeys(getAllItems()) : new Set();
    var fragment = document.createDocumentFragment();
    links.slice(start, resultRenderLimit).forEach(function (item) {
      fragment.append(item.type === "note" ? renderNoteCard(item, duplicateKeys) : createCard(item, duplicateKeys));
    });
    var first = fragment.querySelector(".card-title, .note-title");
    elements.linkGrid.append(fragment);
    renderResultPagination(links.length);
    if (first) revealCollectionFocus(first);
  }

  function revealCollectionFocus(target) {
    if (!target) return;
    target.focus({ preventScroll: true });
    target.scrollIntoView({ block: "nearest" });
  }

  function configureCardMore(card, item) {
    var menu = card.querySelector(".card-more");
    if (!menu) return;
    menu.hidden = !Array.from(menu.querySelectorAll("button")).some(function (button) { return !button.hidden; });
    menu.querySelector("summary").setAttribute("aria-label", "更多操作：" + item.title);
  }

  function createSkeletonCard() {
    var card = document.createElement("div");
    card.className = "skeleton-card";
    card.setAttribute("aria-hidden", "true");
    var media = document.createElement("span");
    media.className = "skeleton-media";
    card.append(media);
    ["is-title", "", "is-short", "", "is-button"].forEach(function (variant) {
      var line = document.createElement("span");
      line.className = "skeleton-line" + (variant ? " " + variant : "");
      card.append(line);
    });
    return card;
  }

  function createCard(link, duplicateKeys) {
    var fragment = elements.template.content.cloneNode(true);
    var card = fragment.querySelector(".link-card");
    var bulkSelect = fragment.querySelector(".bulk-select");
    var media = fragment.querySelector(".card-media");
    var image = fragment.querySelector(".card-image");
    var placeholder = fragment.querySelector(".card-placeholder");
    var title = fragment.querySelector(".card-title");
    var host = fragment.querySelector(".card-host");
    var description = fragment.querySelector(".card-description");
    var category = fragment.querySelector(".category-pill");
    var favorite = fragment.querySelector(".favorite-mark");
    var useCaseMark = fragment.querySelector(".use-case-mark");
    var visibilityMark = fragment.querySelector(".visibility-mark");
    var duplicateMark = fragment.querySelector(".duplicate-mark");
    var tags = fragment.querySelector(".card-tags");
    var note = fragment.querySelector(".card-note");
    var openLink = fragment.querySelector(".button-link");
    var copyButton = fragment.querySelector(".copy-button");
    var editButton = fragment.querySelector(".edit-button");
    var visibilityButton = fragment.querySelector(".visibility-button");
    var deleteButton = fragment.querySelector(".delete-button");

    card.dataset.id = link.id;
    setupBulkSelect(bulkSelect, link);
    renderCardMedia(media, image, placeholder, link);
    title.textContent = link.title;
    title.href = link.url;
    applySearchHighlight(title, link.title);
    host.textContent = getDisplayUrl(link.url);
    renderMarkdownElement(description, link.description || "没有备注");
    applySearchHighlight(description, link.description || "没有备注");
    renderCardExcerpt(description);
    category.textContent = link.category;
    renderUseCaseMark(useCaseMark, link);
    favorite.hidden = !link.favorite;
    visibilityMark.textContent = link.visibility === VISIBILITY_PRIVATE ? "私有" : "公开";
    visibilityMark.dataset.visibility = link.visibility;
    duplicateMark.hidden = !(duplicateKeys && duplicateKeys.has(getItemKey(link)));
    openLink.href = link.url;
    openLink.addEventListener("click", function () {
      recordRecentOpen(link);
    });
    title.addEventListener("click", function () {
      recordRecentOpen(link);
    });

    renderCardTags(tags, link);

    renderCardNote(note, link);

    copyButton.addEventListener("click", function () {
      copyText(link.url);
    });

    var qrButton = fragment.querySelector(".qr-button");
    if (qrButton) {
      qrButton.addEventListener("click", function () {
        openQrDialog(link.title, link.url);
      });
    }

    var laterButton = fragment.querySelector(".later-button");
    if (laterButton) {
      var marked = state.readingList.has(canonicalUrlKey(link.url));
      laterButton.textContent = marked ? "已标记" : "稍后";
      laterButton.setAttribute("aria-pressed", String(marked));
      laterButton.classList.toggle("is-marked", marked);
      laterButton.addEventListener("click", function () {
        toggleReadingMark(link.url);
      });
    }

    if (link.source === "local") {
      editButton.hidden = false;
      editButton.addEventListener("click", function () {
        openDialog(link);
      });
      deleteButton.hidden = false;
      deleteButton.addEventListener("click", function () {
        removeLocalLink(link);
      });
    }

    if (link.source === "remote" && state.adminToken) {
      editButton.hidden = false;
      editButton.addEventListener("click", function () {
        openDialog(link);
      });
      visibilityButton.hidden = false;
      visibilityButton.textContent =
        link.visibility === VISIBILITY_PRIVATE ? "设为公开" : "设为私有";
      visibilityButton.addEventListener("click", function () {
        toggleRemoteVisibility(link);
      });
      deleteButton.hidden = false;
      deleteButton.textContent = "删除";
      deleteButton.addEventListener("click", function () {
        removeRemoteLink(link);
      });
    }

    configureCardMore(card, link);
    return fragment;
  }

  function renderNoteCard(noteItem, duplicateKeys) {
    var fragment = elements.noteTemplate.content.cloneNode(true);
    var card = fragment.querySelector(".note-card");
    var bulkSelect = fragment.querySelector(".bulk-select");
    var title = fragment.querySelector(".note-title");
    var description = fragment.querySelector(".note-content-preview");
    var category = fragment.querySelector(".category-pill");
    var favorite = fragment.querySelector(".favorite-mark");
    var useCaseMark = fragment.querySelector(".use-case-mark");
    var visibilityMark = fragment.querySelector(".visibility-mark");
    var duplicateMark = fragment.querySelector(".duplicate-mark");
    var tags = fragment.querySelector(".card-tags");
    var readButton = fragment.querySelector(".read-note-button");
    var editButton = fragment.querySelector(".edit-button");
    var visibilityButton = fragment.querySelector(".visibility-button");
    var deleteButton = fragment.querySelector(".delete-button");

    card.dataset.id = noteItem.id;
    card.dataset.type = "note";
    setupBulkSelect(bulkSelect, noteItem);
    title.textContent = noteItem.title;
    applySearchHighlight(title, noteItem.title);
    title.title = "点击查看完整笔记";
    function openNoteReader() {
      openActionDialog({
        title: noteItem.title || "查看笔记",
        message: noteItem.content || "没有正文",
        confirmText: "关闭",
        showCancel: false,
        markdown: true,
        privateNoteReader: noteItem.visibility === VISIBILITY_PRIVATE
      });
    }
    title.addEventListener("click", openNoteReader);
    readButton.addEventListener("click", openNoteReader);
    renderMarkdownElement(description, noteItem.content || "没有正文");
    description.querySelectorAll("li, br").forEach(function (node) {
      node.after(document.createTextNode("\n"));
    });
    var preview = getCardPreviewText(description.textContent, 200);
    description.textContent = preview;
    applySearchHighlight(description, preview);
    category.textContent = noteItem.category;
    renderUseCaseMark(useCaseMark, noteItem);
    favorite.hidden = !noteItem.favorite;
    visibilityMark.textContent = noteItem.visibility === VISIBILITY_PRIVATE ? "私有" : "公开";
    visibilityMark.dataset.visibility = noteItem.visibility;
    duplicateMark.hidden = !(duplicateKeys && duplicateKeys.has(getItemKey(noteItem)));

    renderCardTags(tags, noteItem);

    if (state.adminToken) {
      editButton.hidden = false;
      editButton.addEventListener("click", function () {
        openNoteDialog(noteItem);
      });
      visibilityButton.hidden = false;
      visibilityButton.textContent =
        noteItem.visibility === VISIBILITY_PRIVATE ? "设为公开" : "设为私有";
      visibilityButton.addEventListener("click", function () {
        toggleNoteVisibility(noteItem);
      });
      deleteButton.hidden = false;
      deleteButton.addEventListener("click", function () {
        removeRemoteNote(noteItem);
      });
    }
    configureCardMore(card, noteItem);
    return fragment;
  }

  function setupBulkSelect(container, item) {
    if (!container) {
      return;
    }

    var manageable = isBulkManageable(item);
    container.hidden = !manageable;
    if (!manageable) {
      return;
    }

    var checkbox = container.querySelector("input");
    var key = getItemKey(item);
    checkbox.dataset.itemKey = key;
    checkbox.checked = state.selectedItems.has(key);
    checkbox.addEventListener("change", function () {
      if (checkbox.checked) {
        state.selectedItems.add(key);
      } else {
        state.selectedItems.delete(key);
      }
      renderBulkBar(getFilteredLinks());
    });
  }

  function refreshBulkSelection() {
    elements.linkGrid.querySelectorAll(".bulk-select input").forEach(function (checkbox) {
      checkbox.checked = state.selectedItems.has(checkbox.dataset.itemKey);
    });
    renderBulkBar(getFilteredLinks());
  }

  function renderBulkBar(items) {
    var manageable = items.filter(isBulkManageable);
    var selectedVisible = manageable.filter(function (item) {
      return state.selectedItems.has(getItemKey(item));
    });
    var selectedCount = state.selectedItems.size;
    var hasAdmin = Boolean(state.adminToken);

    elements.bulkBar.hidden = !hasAdmin;
    if (!hasAdmin) {
      state.selectedItems.clear();
      return;
    }

    var hiddenCount = selectedCount - selectedVisible.length;
    elements.bulkSelectedCount.textContent = "已选择 " + selectedCount + " 项" + (hiddenCount > 0 ? "，其中 " + hiddenCount + " 项不在当前筛选中" : "");
    elements.bulkBar.dataset.selection = selectedCount ? "selected" : "empty";
    elements.selectAllVisible.checked = manageable.length > 0 && selectedVisible.length === manageable.length;
    elements.selectAllVisible.indeterminate =
      selectedVisible.length > 0 && selectedVisible.length < manageable.length;
    elements.selectAllVisible.disabled = manageable.length === 0;
    elements.bulkSetPublic.disabled = selectedCount === 0;
    elements.bulkSetPrivate.disabled = selectedCount === 0;
    elements.clearBulkSelection.disabled = selectedCount === 0;
    ["bulkSetCategory", "bulkAddTags", "bulkRemoveTags"].forEach(function (id) {
      var button = document.getElementById(id);
      if (button) button.disabled = selectedCount === 0;
    });
  }

  function renderUseCaseMark(mark, item) {
    if (!mark) {
      return;
    }

    mark.hidden = !item.useCase;
    mark.textContent = item.useCase ? "用途：" + item.useCase : "";
  }

  function isBulkManageable(item) {
    return Boolean(state.adminToken && item && item.source === "remote" && (item.type === "link" || item.type === "note"));
  }

  function getItemKey(item) {
    return (item.type === "note" ? "note" : "link") + ":" + item.id;
  }


  function renderCardTags(container, item) {
    container.replaceChildren();
    var tags = item.tags || [];
    var defaultTags = tags.slice(0, 4);
    if (state.tag && tags.indexOf(state.tag) >= 4) defaultTags[3] = state.tag;
    tags.forEach(function (tag) {
      var button = document.createElement("button");
      button.className = "card-tag";
      button.type = "button";
      button.dataset.filterValue = tag;
      button.dataset.tagsDefaultVisible = String(defaultTags.includes(tag));
      button.textContent = "#" + tag;
      button.addEventListener("click", function () {
        state.tag = tag;
        renderCollection();
        restoreFilterFocus(elements.tagList, tag);
      });
      container.append(button);
    });
    if (tags.length > 4) {
      var toggle = document.createElement("button");
      toggle.className = "card-tags-toggle";
      toggle.type = "button";
      toggle.addEventListener("click", function () {
        setCardTagsExpanded(container, container.dataset.expanded !== "true");
      });
      container.append(toggle);
    }
    setCardTagsExpanded(container, false);
  }

  function setCardTagsExpanded(container, expanded) {
    var toggle = container.querySelector(".card-tags-toggle");
    var chips = Array.from(container.querySelectorAll(".card-tag"));
    var hiddenCount = chips.filter(function (chip) { return chip.dataset.tagsDefaultVisible !== "true"; }).length;
    var isExpanded = Boolean(expanded && toggle);
    var focused = document.activeElement;
    var hideFocused = !isExpanded && chips.some(function (chip) {
      return chip === focused && chip.dataset.tagsDefaultVisible !== "true";
    });
    container.dataset.expanded = String(isExpanded);
    chips.forEach(function (chip) {
      chip.hidden = !isExpanded && chip.dataset.tagsDefaultVisible !== "true";
    });
    if (toggle) {
      toggle.setAttribute("aria-expanded", String(isExpanded));
      toggle.textContent = isExpanded ? "收起标签" : "其余 " + hiddenCount + " 个标签";
      if (hideFocused) toggle.focus({ preventScroll: true });
    }
  }

  function renderCardNote(container, link) {
    container.replaceChildren();
    container.hidden = !link.note;
    if (!link.note) {
      return;
    }

    var body = document.createElement("div");
    body.className = "note-preview";
    renderMarkdownElement(body, link.note);

    container.append(body);
  }

  function getCardPreviewText(value, limit) {
    var text = String(value || "").trim();
    var characters = Array.from(text);
    if (characters.length <= limit) return text;
    var ranges = getHighlightRanges(text, compileSearch(state.query));
    var match = ranges.length ? Array.from(text.slice(0, ranges[0][0])).length : 0;
    var start = Math.max(0, match - 24);
    var end = Math.min(characters.length, start + limit);
    return (start ? "…" : "") + characters.slice(start, end).join("") + (end < characters.length ? "…" : "");
  }

  function renderCardExcerpt(container) {
    var text = container.textContent.trim();
    if (text.length <= 240) return;
    var details = document.createElement("details");
    details.className = "card-excerpt";
    var summary = document.createElement("summary");
    summary.setAttribute("aria-label", "展开完整备注");
    var snippet = document.createElement("span");
    snippet.className = "card-excerpt-snippet";
    snippet.textContent = getCardPreviewText(text, 160);
    applySearchHighlight(snippet, snippet.textContent);
    var action = document.createElement("span");
    action.className = "card-excerpt-action";
    action.textContent = "展开备注";
    summary.append(snippet, action);
    var content = document.createElement("div");
    content.className = "card-excerpt-content";
    while (container.firstChild) content.append(container.firstChild);
    details.append(summary, content);
    details.addEventListener("toggle", function () {
      action.textContent = details.open ? "收起备注" : "展开备注";
      summary.setAttribute("aria-label", details.open ? "收起完整备注" : "展开完整备注");
    });
    container.append(details);
  }

  function renderCardMedia(media, image, placeholder, link) {
    var imageUrl = link.imageUrl || link.faviconUrl;
    media.classList.remove("is-placeholder", "has-cover", "has-favicon");
    placeholder.textContent = getPlaceholderText(link);

    if (!imageUrl) {
      image.hidden = true;
      media.classList.add("is-placeholder");
      return;
    }

    image.src = imageUrl;
    image.alt = link.title;
    image.loading = "lazy";
    image.decoding = "async";
    media.classList.add(link.imageUrl ? "has-cover" : "has-favicon");
    image.addEventListener("error", function () {
      image.hidden = true;
      media.classList.remove("has-cover", "has-favicon");
      media.classList.add("is-placeholder");
      placeholder.hidden = false;
    });
    placeholder.hidden = true;
  }

  function getPlaceholderText(link) {
    var host = getHostname(link.url);
    return (link.title || host || "AI").slice(0, 2).toUpperCase();
  }

  function getCollectionCounts() {
    return countCollectionFacets(getAllItems(), {
      category: state.category, tag: state.tag, allCategory: ALL_CATEGORY,
      matchesBase: function (item) {
        return matchesQuery(item) && matchesUseCaseFilter(item, state.useCase) && matchesVisibilityFilter(item) && matchesReadingListFilter(item);
      }
    });
  }

  function countCategory(category, counts) {
    if (counts) return category === ALL_CATEGORY ? counts.categoryTotal : counts.categories.get(category) || 0;
    return getAllItems().filter(function (item) {
      return (
        matchesQuery(item) &&
        matchesTagFilter(item, state.tag) &&
        matchesUseCaseFilter(item, state.useCase) &&
        matchesVisibilityFilter(item) &&
        matchesReadingListFilter(item) &&
        matchesCategoryFilter(item, category)
      );
    }).length;
  }

  function countTag(tag, counts) {
    if (counts) return tag ? counts.tags.get(tag) || 0 : counts.tagTotal;
    return getAllItems().filter(function (item) {
      return (
        matchesQuery(item) &&
        matchesCategoryFilter(item, state.category) &&
        matchesUseCaseFilter(item, state.useCase) &&
        matchesVisibilityFilter(item) &&
        matchesReadingListFilter(item) &&
        matchesTagFilter(item, tag)
      );
    }).length;
  }

  function countCategoryAll(category) {
    if (category === ALL_CATEGORY) {
      return getAllItems().length;
    }

    return getAllItems().filter(function (item) {
      return item.category === category;
    }).length;
  }

  function countTagAll(tag) {
    return getAllItems().filter(function (item) {
      return item.tags.includes(tag);
    }).length;
  }

  function copyText(text, message) {
    if (navigator.clipboard && window.isSecureContext) {
      navigator.clipboard.writeText(text).then(
        function () {
          showToast(message || "已复制。");
        },
        function () {
          fallbackCopy(text, message);
        }
      );
      return;
    }

    fallbackCopy(text, message);
  }

  function fallbackCopy(text, message) {
    var input = document.createElement("textarea");
    input.value = text;
    input.setAttribute("readonly", "");
    input.style.position = "fixed";
    input.style.left = "-9999px";
    document.body.append(input);
    input.select();

    try {
      document.execCommand("copy");
      showToast(message || "已复制。");
    } catch (error) {
      showToast(text);
    } finally {
      input.remove();
    }
  }

  function showToast(message, duration, action) {
    var text = String(message || "").trim();
    var hideDuration = Number(duration);
    var hasAction = Boolean(action && action.label && typeof action.onClick === "function");
    if (!Number.isFinite(hideDuration) || hideDuration <= 0) {
      hideDuration = hasAction ? 6000 : 2600;
    }

    if (!text) {
      return;
    }

    var now = Date.now();
    if (showToast.lastMessage === text && now - (showToast.lastMessageAt || 0) < 900) {
      return;
    }

    if (elements.toastMessage) {
      elements.toastMessage.textContent = text;
    } else {
      elements.toast.textContent = text;
    }
    if (elements.toastAction) {
      elements.toastAction.hidden = !hasAction;
      if (hasAction) {
        elements.toastAction.textContent = String(action.label);
        elements.toastAction.onclick = function () {
          elements.toast.hidden = true;
          window.clearTimeout(showToast.timer);
          action.onClick();
        };
      } else {
        elements.toastAction.onclick = null;
      }
    }
    elements.toast.hidden = false;
    window.clearTimeout(showToast.timer);
    showToast.timer = window.setTimeout(function () {
      elements.toast.hidden = true;
    }, hideDuration);
    showToast.lastMessage = text;
    showToast.lastMessageAt = now;
  }

  const {
    getFriendlyErrorMessage,
    requestJson,
    isLikelyNetworkError
  } = createApiClient({
    state,
    API_REQUEST_TIMEOUT_MS,
    REQUEST_TIMEOUT_MESSAGE,
    REQUEST_CANCELED_MESSAGE,
    OFFLINE_MESSAGE,
    NETWORK_ERROR_MESSAGE,
    REQUEST_RATE_LIMIT_MESSAGE,
    REQUEST_FORBIDDEN_MESSAGE,
    BACKEND_UNAVAILABLE_MESSAGE,
    DEFAULT_REQUEST_FAILED_MESSAGE
  });

  function renderUrlChangePreview() {
    if (!elements.urlChangePreview || !elements.form || !elements.form.elements.url) {
      return;
    }

    var editing = state.editingLink;
    var nextUrl = String(elements.form.elements.url.value || "").trim();
    if (!editing || !editing.url || !nextUrl || editing.url === nextUrl) {
      elements.urlChangePreview.hidden = true;
      elements.urlChangePreview.textContent = "";
      return;
    }

    elements.urlChangePreview.hidden = false;
    elements.urlChangePreview.textContent =
      "网址将从 " + getDisplayUrl(editing.url) + " 改为 " + getDisplayUrl(nextUrl);
  }

  function openDialog(link, options) {
    if (elements.dialog.open) { closeDialog(); if (elements.dialog.open) return; }
    var editing = link ? normalizeLink(link) : null;
    if (!editing && !ensureAdminMode("手动添加会保存到云端，请先输入管理员口令。")) {
      return;
    }

    state.editingLink = editing;
    editorDraftIds.link = editing ? editing.id : options && options.draftId || "";
    editorGenerations.link += 1;
    setEditorBusy("link", false);
    state.linkTitleAutofilled = !editing;
    elements.form.reset();
    elements.dialogTitle.textContent = editing ? "编辑链接" : "手动添加链接";
    elements.linkSubmitButton.textContent = editing ? "保存修改" : "保存到云端";
    elements.deleteLinkButton.hidden = !editing;
    elements.form.elements.url.readOnly = false;
    setNoteImportStatus("", "");
    elements.form.elements.url.removeAttribute("aria-invalid");
    var urlError = document.getElementById("linkUrlError");
    if (urlError) { urlError.hidden = true; urlError.textContent = ""; }

    if (editing) {
      elements.form.elements.title.value = editing.title;
      elements.form.elements.url.value = editing.url;
      setCategoryControl(elements.categorySelect, elements.categoryCustomInput, editing.category);
      elements.form.elements.tags.value = editing.tags.join(", ");
      elements.form.elements.useCase.value = editing.useCase;
      elements.form.elements.description.value = editing.description;
      elements.noteTextarea.value = editing.note;
      elements.form.elements.visibility.value = editing.visibility;
      elements.form.elements.favorite.checked = editing.favorite;
    } else {
      elements.form.elements.visibility.value = VISIBILITY_PRIVATE;
      elements.form.elements.useCase.value = state.useCase || "";
      elements.noteTextarea.value = "";
      setCategoryControl(elements.categorySelect, elements.categoryCustomInput, "");
    }

    if (!editing && state.category !== ALL_CATEGORY) {
      setCategoryControl(elements.categorySelect, elements.categoryCustomInput, state.category);
    }
    renderUrlChangePreview();
    openModal(elements.dialog);
    editorBaselines.link = JSON.stringify(getFormDraftFields(elements.form, "link"));
    var storedDraft = options && options.prefill ? null : readEditorDraft("link", editorDraftIds.link);
    if (storedDraft) restoreFormDraft(elements.form, "link", storedDraft);
    elements.form.querySelector('[name="title"]').focus();
  }

  function closeDialog(saved) {
    if (!finishFormDraft("link", saved === true)) {
      return;
    }
    state.editingLink = null;
    editorGenerations.link += 1;
    state.linkTitleAutofilled = false;
    renderUrlChangePreview();
    closeModal(elements.dialog);
  }

  function autofillLinkTitleFromUrl() {
    if (state.editingLink) {
      return;
    }
    if (!state.linkTitleAutofilled) {
      return;
    }
    var urlField = elements.form && elements.form.elements.url;
    var titleField = elements.form && elements.form.elements.title;
    if (!urlField || !titleField) {
      return;
    }
    var url = String(urlField.value || "").trim();
    titleField.value = getSiteLabel(url);
  }

  function markLinkTitleEdited() {
    if (state.editingLink) {
      return;
    }
    if (!elements.form || !elements.form.elements.title) {
      return;
    }
    state.linkTitleAutofilled = false;
  }

  function openNoteDialog(noteItem, options) {
    if (elements.noteDialog.open) { closeNoteDialog(); if (elements.noteDialog.open) return; }
    var prefill = Boolean(options && options.prefill);
    var draft = noteItem ? normalizeStandaloneNote(noteItem) : null;
    var editing = draft && !prefill ? draft : null;
    if (!editing && !ensureAdminMode("写笔记会保存到云端，请先输入管理员口令。")) {
      return;
    }

    state.editingNote = editing;
    editorDraftIds.note = editing ? editing.id : options && options.draftId || "";
    editorGenerations.note += 1;
    setEditorBusy("note", false);
    elements.noteForm.reset();
    elements.noteDialogTitle.textContent = editing ? "编辑笔记" : "写笔记";
    elements.noteSubmitButton.textContent = editing ? "保存修改" : "保存笔记";
    elements.deleteNoteButton.hidden = !editing;

    if (draft) {
      elements.noteForm.elements.title.value = draft.title;
      setCategoryControl(elements.noteCategorySelect, elements.noteCategoryCustomInput, draft.category);
      elements.noteForm.elements.tags.value = draft.tags.join(", ");
      elements.noteForm.elements.useCase.value = draft.useCase;
      elements.noteForm.elements.content.value = draft.content;
      elements.noteForm.elements.visibility.value = draft.visibility;
      elements.noteForm.elements.favorite.checked = draft.favorite;
    } else {
      elements.noteForm.elements.visibility.value = VISIBILITY_PRIVATE;
      elements.noteForm.elements.useCase.value = state.useCase || "";
      setCategoryControl(elements.noteCategorySelect, elements.noteCategoryCustomInput, "");
    }

    if (!draft && state.category !== ALL_CATEGORY) {
      setCategoryControl(elements.noteCategorySelect, elements.noteCategoryCustomInput, state.category);
    }

    openModal(elements.noteDialog);
    editorBaselines.note = prefill ? "" : JSON.stringify(getFormDraftFields(elements.noteForm, "note"));
    var storedDraft = prefill ? null : readEditorDraft("note", editorDraftIds.note);
    if (storedDraft) restoreFormDraft(elements.noteForm, "note", storedDraft);
    if (prefill) captureFormDraft("note");
    elements.noteForm.querySelector('[name="title"]').focus();
  }

  function closeNoteDialog(saved) {
    if (!finishFormDraft("note", saved === true)) {
      return;
    }
    stopNoteVoiceInput();
    state.editingNote = null;
    editorGenerations.note += 1;
    closeModal(elements.noteDialog);
  }

  const {
    bindNoteVoiceInput,
    stopNoteVoiceInput
  } = createNoteVoiceController({
    elements,
    showToast,
    captureFormDraft: function (mode) { return captureFormDraft(mode); }
  });

  function setCategoryControl(select, customInput, category) {
    var value = normalizeName(category);
    populateCategorySelect(select, value);

    if (value && !state.taxonomy.categories.includes(value)) {
      select.value = NEW_CATEGORY_VALUE;
      customInput.value = value;
      customInput.hidden = false;
      customInput.required = true;
      return;
    }

    select.value = value;
    customInput.value = "";
    customInput.hidden = true;
    customInput.required = false;
  }

  function handleCategoryControlChange(select, customInput) {
    var isNew = select.value === NEW_CATEGORY_VALUE;
    customInput.hidden = !isNew;
    customInput.required = isNew;
    if (isNew) {
      customInput.focus();
    } else {
      customInput.value = "";
    }
  }

  function getSelectedCategory(select, customInput) {
    if (select.value === NEW_CATEGORY_VALUE) {
      return normalizeName(customInput.value) || UNCATEGORIZED;
    }

    return normalizeName(select.value) || UNCATEGORIZED;
  }

  function requireTaxonomyAdmin() {
    if (state.adminToken) {
      return true;
    }

    closeModal(elements.manageDialog);
    showToast("进入管理员模式后才能管理分类和标签。");
    return false;
  }

  function openManageDialog(focusTarget) {
    if (!requireTaxonomyAdmin()) {
      return;
    }

    openModal(elements.manageDialog);
    if (focusTarget === "tag") {
      elements.tagNameInput.focus();
      return;
    }

    elements.categoryNameInput.focus();
  }

  function closeManageDialog() {
    closeModal(elements.manageDialog);
    stopTotpUpdater();
    if (elements.totpManagerSection) {
      elements.totpManagerSection.hidden = true;
    }
  }

  function resetDialogScroll(dialog) {
    var scrollTargets = [dialog];
    for (var index = 0; index < dialog.children.length; index += 1) {
      var child = dialog.children[index];
      if (child.tagName === "FORM" || (child.classList && child.classList.contains("dialog-panel"))) {
        scrollTargets.push(child);
      }
    }
    scrollTargets.forEach(function (target) {
      target.scrollTop = 0;
    });
  }

  function openModal(dialog) {
    if (!dialog) {
      return;
    }
    if (!dialog.open) {
      var activeElement = document.activeElement;
      if (activeElement && activeElement !== document.body && activeElement !== dialog) {
        var cardMenu = activeElement.closest(".card-more");
        modalReturnFocus.set(dialog, cardMenu ? cardMenu.querySelector("summary") : activeElement);
      }
      resetDialogScroll(dialog);
    }
    if (typeof dialog.showModal === "function") {
      dialog.showModal();
      return;
    }

    dialog.setAttribute("open", "");
  }

  function closeModal(dialog) {
    if (!dialog) {
      return;
    }
    if (typeof dialog.close === "function" && dialog.open) {
      dialog.close();
    } else {
      dialog.removeAttribute("open");
    }

    var returnFocus = modalReturnFocus.get(dialog);
    modalReturnFocus.delete(dialog);
    if (returnFocus && !returnFocus.isConnected && returnFocus.matches(".read-note-button, .note-title")) {
      var previousCard = returnFocus.closest(".note-card");
      var currentCard = Array.from(elements.linkGrid.children).find(function (card) {
        return card.dataset.type === "note" && card.dataset.id === previousCard?.dataset.id;
      });
      returnFocus = currentCard?.querySelector(returnFocus.matches(".read-note-button") ? ".read-note-button" : ".note-title") || elements.resultsTitle;
      if (returnFocus === elements.resultsTitle) returnFocus.tabIndex = -1;
    }
    var ownerDialog = returnFocus && returnFocus.closest ? returnFocus.closest("dialog") : null;
    if (
      returnFocus &&
      returnFocus.isConnected &&
      typeof returnFocus.focus === "function" &&
      (!ownerDialog || ownerDialog.open)
    ) {
      window.setTimeout(function () {
        returnFocus.focus();
      }, 0);
    }
  }

  function bindDialogBackdropClose(dialog, closeHandler) {
    if (!dialog) {
      return;
    }
    var startedOnBackdrop = false;
    function isOutsideDialog(event) {
      var bounds = dialog.getBoundingClientRect();
      return event.clientX < bounds.left || event.clientX > bounds.right ||
        event.clientY < bounds.top || event.clientY > bounds.bottom;
    }
    dialog.addEventListener("pointerdown", function (event) {
      startedOnBackdrop = event.button === 0 && event.target === dialog && isOutsideDialog(event);
    });
    dialog.addEventListener("pointercancel", function () {
      startedOnBackdrop = false;
    });
    dialog.addEventListener("click", function (event) {
      var shouldClose = startedOnBackdrop && event.target === dialog && isOutsideDialog(event);
      startedOnBackdrop = false;
      if (shouldClose) {
        closeHandler();
      }
    });
  }

  function bindDialogCancel(dialog, closeHandler) {
    if (!dialog) {
      return;
    }
    dialog.addEventListener("cancel", function (event) {
      event.preventDefault();
      closeHandler();
    });
  }

  function openActionDialog(options) {
    if (!elements.actionDialog) {
      return Promise.resolve({ confirmed: false, value: "" });
    }

    var settings = Object.assign(
      {
        title: "确认操作",
        message: "",
        details: [],
        confirmText: "确认",
        cancelText: "取消",
        showCancel: true,
        danger: false,
        input: false,
        inputLabel: "名称",
        inputType: "text",
        defaultValue: ""
      },
      options || {}
    );

    elements.actionDialog.dataset.privateNoteReader = settings.privateNoteReader ? "true" : "false";
    elements.actionDialogTitle.textContent = settings.title;
    if (settings.markdown && typeof window.setMarkdown === "function") {
      elements.actionDialogMessage.classList.add("markdown-body");
      window.setMarkdown(elements.actionDialogMessage, settings.message || "");
    } else {
      elements.actionDialogMessage.classList.remove("markdown-body");
      elements.actionDialogMessage.textContent = settings.message;
    }
    elements.actionDialogConfirm.textContent = settings.confirmText;
    elements.actionDialogCancel.textContent = settings.cancelText;
    elements.actionDialogCancel.hidden = settings.showCancel === false;
    elements.actionDialogConfirm.classList.toggle("danger-button", Boolean(settings.danger));
    renderActionDialogDetails(settings.details);

    elements.actionDialogInputWrap.hidden = !settings.input;
    elements.actionDialogInputLabel.textContent = settings.inputLabel;
    elements.actionDialogInput.type = settings.inputType === "password" ? "password" : "text";
    elements.actionDialogInput.autocomplete = settings.inputType === "password" ? "new-password" : "off";
    elements.actionDialogInput.value = settings.defaultValue || "";

    return new Promise(function (resolve) {
      actionDialogResolve = resolve;
      openModal(elements.actionDialog);
      window.setTimeout(function () {
        if (settings.input) {
          elements.actionDialogInput.focus();
          elements.actionDialogInput.select();
        } else {
          elements.actionDialogConfirm.focus();
        }
      }, 0);
    });
  }

  function renderActionDialogDetails(details) {
    elements.actionDialogDetails.replaceChildren();
    var rows = Array.isArray(details) ? details.filter(Boolean) : [];
    elements.actionDialogDetails.hidden = rows.length === 0;
    rows.forEach(function (row) {
      var item = document.createElement("div");
      item.className = "action-dialog-detail";
      var label = document.createElement("span");
      var value = document.createElement("strong");
      label.textContent = row.label || "";
      value.textContent = row.value || "";
      item.append(label, value);
      elements.actionDialogDetails.append(item);
    });
  }

  function resolveActionDialog(result) {
    if (!actionDialogResolve) {
      closeModal(elements.actionDialog);
      return;
    }

    var resolve = actionDialogResolve;
    actionDialogResolve = null;
    closeModal(elements.actionDialog);
    resolve(result || { confirmed: false, value: "" });
  }

  function confirmActionDialog(options) {
    return openActionDialog(options).then(function (result) {
      return Boolean(result && result.confirmed);
    });
  }

  function promptActionDialog(options) {
    return openActionDialog(Object.assign({}, options || {}, { input: true })).then(function (result) {
      if (!result || !result.confirmed) {
        return null;
      }
      return result.value;
    });
  }

  function getDeleteDetails(item) {
    return [
      { label: "标题", value: item.title || "未命名" },
      { label: "分类", value: item.category || UNCATEGORIZED },
      { label: "可见范围", value: item.visibility === VISIBILITY_PRIVATE ? "私有" : "公开" },
      item.url ? { label: "网址", value: getDisplayUrl(item.url) } : null
    ];
  }

  function buildPageUrl(path, token) {
    var params = new URLSearchParams();
    params.set("limit", String(INITIAL_PAGE_LIMIT));
    if (typeof token === "string" && token) {
      params.set("cursor", token);
    } else if (Number.isFinite(token)) {
      params.set("offset", String(token));
    }
    return path + "?" + params.toString();
  }

  function hasPageToken(token) {
    return (typeof token === "string" && token.length > 0) || Number.isFinite(token);
  }

  async function fetchLinksPage(requestOptions, token) {
    var body = await requestJson(buildPageUrl("/api/links", token), requestOptions);
    if (!Array.isArray(body.links)) {
      throw new Error("云端收藏返回格式不正确。");
    }

    return {
      items: body.links.map(function (link) {
        return normalizeLink(Object.assign({}, link, { source: "remote" }));
      }),
      hasMore: Boolean(body.pagination && body.pagination.hasMore),
      nextCursor:
        body.pagination && typeof body.pagination.nextCursor === "string" && body.pagination.nextCursor
          ? body.pagination.nextCursor
          : null,
      nextOffset:
        body.pagination && Number.isFinite(Number(body.pagination.nextOffset))
          ? Number(body.pagination.nextOffset)
          : null
    };
  }

  async function fetchNotesPage(requestOptions, token) {
    var body = await requestJson(buildPageUrl("/api/notes", token), requestOptions);
    if (!Array.isArray(body.notes)) {
      throw new Error("云端笔记返回格式不正确。");
    }

    return {
      items: body.notes.map(function (note) {
        return normalizeStandaloneNote(Object.assign({}, note, { source: "remote" }));
      }),
      hasMore: Boolean(body.pagination && body.pagination.hasMore),
      nextCursor:
        body.pagination && typeof body.pagination.nextCursor === "string" && body.pagination.nextCursor
          ? body.pagination.nextCursor
          : null,
      nextOffset:
        body.pagination && Number.isFinite(Number(body.pagination.nextOffset))
          ? Number(body.pagination.nextOffset)
          : null
    };
  }

  async function loadRemoteLinks(options) {
    var allowAuthRetry = !options || options.allowAuthRetry !== false;
    var forceAnonymous = Boolean(options && options.forceAnonymous);
    state.remoteCollectionComplete = false;
    state.loadingRemote = true;
    state.remoteSyncing = false;
    state.remoteFailure = "";
    state.remoteLoadGeneration += 1;
    var generation = state.remoteLoadGeneration;
    state.remoteFullLoad = null;
    state.offlineCacheMode = false;
    render();

    try {
      var requestOptions = state.adminToken && !forceAnonymous
        ? {
            headers: adminHeaders()
          }
        : forceAnonymous
          ? {
              credentials: "omit"
            }
          : undefined;
      var results = await Promise.allSettled([
        fetchLinksPage(requestOptions, null),
        fetchNotesPage(requestOptions, null)
      ]);
      if (generation !== state.remoteLoadGeneration) return;
      var linkResult = results[0];
      var noteResult = results[1];

      if (
        allowAuthRetry &&
        ((linkResult.status === "rejected" && isAdminAuthError(linkResult.reason)) ||
          (noteResult.status === "rejected" && isAdminAuthError(noteResult.reason)))
      ) {
        var hadLocalAdminState = Boolean(state.adminToken);
        clearInvalidAdminToken();
        if (hadLocalAdminState) {
          showToast(TOAST_ADMIN_TOKEN_INVALID);
        }
        await loadRemoteLinks({ allowAuthRetry: false, forceAnonymous: true });
        return;
      }

      var failures = [];
      var recordFailureMessage = function (messages, error, fallback) {
        var message = String((error && error.message) || fallback || "").trim();
        if (!message) {
          return;
        }
        if (messages.indexOf(message) === -1) {
          messages.push(message);
        }
      };

      if (linkResult.status === "fulfilled") {
        state.remoteLinks = linkResult.value.items;
      } else {
        recordFailureMessage(failures, linkResult.reason, getFriendlyErrorMessage(linkResult.reason, "云端收藏暂不可用。"));
      }

      if (noteResult.status === "fulfilled") {
        state.notes = noteResult.value.items;
      } else {
        recordFailureMessage(
          failures,
          noteResult.reason,
          getFriendlyErrorMessage(noteResult.reason, "云端笔记暂不可用。")
        );
      }

      if (linkResult.status === "rejected" && noteResult.status === "rejected") {
        var snapshot = loadCloudSnapshot();
        if (snapshot && (snapshot.links.length || snapshot.notes.length)) {
          state.remoteLinks = snapshot.links;
          state.notes = snapshot.notes;
          state.offlineCacheMode = true;
          state.offlineSavedAtLabel = snapshot.label;
          failures = [];
        } else if (typeof navigator === "undefined" || !navigator.onLine) {
          failures.push(OFFLINE_NO_CACHE_MESSAGE);
        }
      }

      state.cloudAvailable = linkResult.status === "fulfilled" || noteResult.status === "fulfilled" || state.remoteLinks.length > 0 || state.notes.length > 0;
      rebuildVisibleLinks();
      state.selectedItems.clear();
      rebuildTaxonomy();

      if (failures.length && window.location.protocol !== "file:") {
        showToast(TOAST_PARTIAL_REMOTE_UNAVAILABLE + failures.join("；"));
      }
      if (state.offlineCacheMode && window.location.protocol !== "file:") {
        showToast(TOAST_OFFLINE_CACHE_MODE, 3600);
      }
      state.remoteFailure = failures.join("；");

      var bothFirstPageLoaded = linkResult.status === "fulfilled" && noteResult.status === "fulfilled";
      var linksNext =
        linkResult.status === "fulfilled" && linkResult.value.hasMore
          ? linkResult.value.nextCursor || linkResult.value.nextOffset
          : null;
      var notesNext =
        noteResult.status === "fulfilled" && noteResult.value.hasMore
          ? noteResult.value.nextCursor || noteResult.value.nextOffset
          : null;
      if (hasPageToken(linksNext) || hasPageToken(notesNext)) {
        var generation = state.remoteLoadGeneration;
        state.remoteSyncing = true;
        state.remoteFullLoad = loadRemainingRemote(requestOptions, linksNext, notesNext, bothFirstPageLoaded).finally(function () {
          if (generation === state.remoteLoadGeneration) {
            state.remoteSyncing = false;
            render();
          }
        });
      } else if (bothFirstPageLoaded) {
        migrateCompletedReadingList();
        saveCloudSnapshot();
      }
    } catch (error) {
      state.remoteFailure = getFriendlyErrorMessage(error, TOAST_REMOTE_FALLBACK_LOCAL);
      state.cloudAvailable = state.remoteLinks.length > 0 || state.notes.length > 0;
      rebuildVisibleLinks();
      rebuildTaxonomy();
      if (window.location.protocol !== "file:") {
        showToast(getFriendlyErrorMessage(error, TOAST_REMOTE_FALLBACK_LOCAL));
      }
      state.offlineCacheMode = false;
    } finally {
      if (generation === state.remoteLoadGeneration) {
        state.loadingRemote = false;
        render();
      }
    }
  }

  const {
    loadTotpSecrets,
    startTotpUpdater,
    stopTotpUpdater,
    generateTotpSecret,
    base32Decode,
    getTotpRemainingSeconds,
    getTotpProgress,
    renderTotpManager,
    generateTotpCodeSync,
    renderTotpCodes,
    formatTotpCode,
    copyTotpCode,
    handleTotpSubmit
  } = createAdminTotpController({
    state,
    elements,
    requestJson,
    adminHeaders,
    normalizeName,
    showToast,
    openActionDialog
  });

  function appendRemotePage(collection, items, keyOf) {
    var seen = new Set(collection.map(keyOf));
    items.forEach(function (item) {
      var key = keyOf(item);
      if (key && !seen.has(key)) {
        seen.add(key);
        collection.push(item);
      }
    });
  }

  async function loadRemainingRemote(requestOptions, linksCursor, notesCursor, firstPageComplete) {
    var generation = state.remoteLoadGeneration;
    var safety = 0;
    var hasSyncFailure = firstPageComplete === false;
    while (
      generation === state.remoteLoadGeneration &&
      safety < 100 &&
      (hasPageToken(linksCursor) || hasPageToken(notesCursor))
    ) {
      safety += 1;
      var pages = await Promise.allSettled([
        hasPageToken(linksCursor) ? fetchLinksPage(requestOptions, linksCursor) : Promise.resolve(null),
        hasPageToken(notesCursor) ? fetchNotesPage(requestOptions, notesCursor) : Promise.resolve(null)
      ]);
      if (generation !== state.remoteLoadGeneration) return;

      var nextLinksCursor = null;
      var nextNotesCursor = null;
      if (pages[0].status === "fulfilled" && pages[0].value) {
        appendRemotePage(state.remoteLinks, pages[0].value.items, function (link) {
          return canonicalUrlKey(link.url);
        });
        nextLinksCursor = pages[0].value.hasMore
          ? pages[0].value.nextCursor || pages[0].value.nextOffset
          : null;
      }
      if (pages[1].status === "fulfilled" && pages[1].value) {
        appendRemotePage(state.notes, pages[1].value.items, function (note) {
          return String(note.id || "");
        });
        nextNotesCursor = pages[1].value.hasMore
          ? pages[1].value.nextCursor || pages[1].value.nextOffset
          : null;
      }

      linksCursor = nextLinksCursor;
      notesCursor = nextNotesCursor;
      rebuildVisibleLinks();
      rebuildTaxonomy();
      render();

      if (pages[0].status === "rejected" && pages[1].status === "rejected") {
        hasSyncFailure = true;
        if (window.location.protocol !== "file:") {
          showToast(TOAST_SYNC_INTERRUPTED);
        }
        break;
      }
      if (pages[0].status === "rejected" || pages[1].status === "rejected") {
        hasSyncFailure = true;
      }
    }
    if (generation === state.remoteLoadGeneration) {
      if (hasSyncFailure) {
        state.remoteFailure = TOAST_SYNC_INTERRUPTED;
      } else {
        if (!hasPageToken(linksCursor) && !hasPageToken(notesCursor)) migrateCompletedReadingList();
        saveCloudSnapshot();
      }
    }
  }

  async function ensureRemoteComplete() {
    if (state.remoteFullLoad && typeof state.remoteFullLoad.then === "function") {
      await state.remoteFullLoad.catch(function () {
        return null;
      });
    }
  }

  const {
    saveCloudSnapshot,
    loadCloudSnapshot,
    clearUnsavedDraft,
    readEditorDraft,
    storeEditorDraft,
    discardEditorDraft,
    captureFormDraft,
    setEditorBusy,
    getFormDraftFields,
    saveUnsavedDraft,
    finishFormDraft,
    restoreFormDraft,
    renderDraftBanner,
    restoreUnsavedDraft
  } = createSnapshotAndDraftController({
    state,
    elements,
    editorBaselines,
    editorDraftIds,
    CLOUD_CACHE_KEY,
    CLOUD_CACHE_TTL_MS,
    VISIBILITY_PRIVATE,
    UNSAVED_DRAFT_KEY,
    EDITOR_DRAFTS_KEY,
    NEW_CATEGORY_VALUE,
    normalizeLink,
    normalizeStandaloneNote,
    showToast,
    stopNoteVoiceInput,
    setCategoryControl,
    renderUrlChangePreview,
    loadLazyFeature,
    getAllItems,
    openDialog,
    openNoteDialog
  });

  const {
    clearSharePayload,
    handleSharedPayload,
    handleStartupEntry,
    syncInstallButton,
    handleInstallPrompt,
    registerServiceWorker,
    handleServiceWorkerVersion
  } = createPwaShareController({
    state,
    elements,
    SHARE_DB_NAME,
    SHARE_STORE_NAME,
    SHARE_PAYLOAD_TTL_MS,
    VISIBILITY_PRIVATE,
    SW_VERSION_KEY,
    loadLazyFeature,
    openSmartDialog,
    openNoteDialog,
    openQuickLauncher,
    showToast,
    saveUnsavedDraft
  });

  function adminHeaders() {
    var headers = { "Content-Type": "application/json" };
    if (state.adminToken && state.adminToken !== SESSION_ADMIN_MARKER) {
      headers.Authorization = "Bearer " + state.adminToken;
    }
    return headers;
  }

  function ensureAdminMode(message) {
    if (state.adminToken) {
      return true;
    }

    var token = window.prompt(message || "请输入管理员口令");
    if (!token || !token.trim()) {
      showToast("需要管理员口令才能保存到云端。");
      return false;
    }

    saveAdminToken(token);
    state.adminAuthenticated = true;
    void establishAdminSession(token, false);
    showToast("管理员模式已开启。");
    return true;
  }

  function clearInvalidAdminToken() {
    void clearAdminSession();
    saveAdminToken("");
    state.adminAuthenticated = false;
    resetAdminOnlyFilters({ preserveDrafts: true });
    render();
  }

  function resetAdminOnlyFilters(options) {
    state.visibilityFilter = VISIBILITY_ALL;
    state.showLocalData = false;
    state.selectedItems.clear();
    if (!state.adminToken) {
      if (elements.actionDialog.dataset.privateNoteReader === "true") {
        resolveActionDialog({ confirmed: false, value: "" });
        elements.actionDialogTitle.textContent = "";
        elements.actionDialogMessage.replaceChildren();
        elements.actionDialogDetails.replaceChildren();
        elements.actionDialogInput.value = "";
        delete elements.actionDialog.dataset.privateNoteReader;
      }
      closeModal(document.getElementById("filterViewsDialog"));
      ["link", "note"].forEach(function (mode) { editorGenerations[mode] += 1; });
      state.editingLink = null;
      state.editingNote = null;
      stopNoteVoiceInput();
      closeModal(elements.dialog);
      closeModal(elements.noteDialog);
      closeModal(document.getElementById("readingDialog"));
      elements.form.reset();
      elements.noteForm.reset();
      var readingForm = document.getElementById("readingForm");
      if (readingForm) readingForm.reset();
      if (!(options && options.preserveDrafts)) {
        try { sessionStorage.removeItem(UNSAVED_DRAFT_KEY); sessionStorage.removeItem(EDITOR_DRAFTS_KEY); } catch (error) { /* optional storage */ }
      }
      renderDraftBanner();
      state.remoteLoadGeneration += 1;
      state.loadingRemote = false;
      state.remoteSyncing = false;
      state.remoteFullLoad = null;
      state.remoteLinks = state.remoteLinks.filter(function (link) { return link.visibility !== VISIBILITY_PRIVATE; });
      state.notes = state.notes.filter(function (note) { return note.visibility !== VISIBILITY_PRIVATE; });
      state.totpSecrets = [];
      state.editingTotp = null;
      stopTotpUpdater();
      if (elements.totpManagerList) elements.totpManagerList.replaceChildren();
    }
    if (elements.visibilityFilter) {
      elements.visibilityFilter.value = VISIBILITY_ALL;
    }
    if (elements.includeLocalToggle) {
      elements.includeLocalToggle.checked = false;
    }
    rebuildVisibleLinks();
    rebuildTaxonomy();
    resetUnavailableTaxonomyFilters();
  }

  function isAdminAuthError(error) {
    return error && (error.status === 401 || error.status === 403);
  }

  function promptForAdminRetry(message) {
    clearInvalidAdminToken();
    return ensureAdminMode(message || "管理员口令不正确，请重新输入。");
  }

  function toggleAdminMode() {
    if (state.adminToken) {
      void clearAdminSession();
      saveAdminToken("");
      state.adminAuthenticated = false;
      resetAdminOnlyFilters();
      loadRemoteLinks();
      showToast("已退出管理员模式，只显示公开链接。");
      return;
    }

    if (ensureAdminMode("输入管理员口令后，可以查看和编辑私有链接。")) {
      loadRemoteLinks();
    }
  }

  const {
    beginRemoteItemMutation,
    finishRemoteItemMutation,
    addTaxonomyForItem,
    handleTaxonomySubmit,
    renameTaxonomy,
    deleteTaxonomy,
    toggleRemoteVisibility,
    toggleNoteVisibility,
    handleBulkVisibility,
    handleBulkOrganize,
    renderAdminHealth
  } = createAdminOrganizationController({
    state,
    elements,
    remoteItemMutations,
    editorBaselines,
    ALL_CATEGORY,
    UNCATEGORIZED,
    VISIBILITY_PUBLIC,
    VISIBILITY_PRIVATE,
    requireTaxonomyAdmin,
    ensureAdminMode,
    normalizeName,
    sortByChinese,
    unique,
    getHostname,
    countCategoryAll,
    countTagAll,
    getDuplicateGroups,
    loadLastBackupAt,
    isBackupStale,
    saveTaxonomy,
    saveAll,
    rebuildVisibleLinks,
    rebuildTaxonomy,
    render,
    loadRemoteLinks,
    requestJson,
    adminHeaders,
    isAdminAuthError,
    promptForAdminRetry,
    getFriendlyErrorMessage,
    confirmActionDialog,
    promptActionDialog,
    captureFormDraft,
    showToast
  });

  const {
    isValidUrl,
    handleFormSubmit,
    saveRemoteLink,
    updateRemoteLink,
    removeLocalLink,
    removeRemoteLink,
    handleDialogDelete,
    rememberDeletedItem,
    undoDeletedItem,
    renderDeletedItems
  } = createLinkCrudController({
    state,
    elements,
    editorGenerations,
    editorDraftIds,
    UNCATEGORIZED,
    VISIBILITY_PRIVATE,
    getAutoLinkTitle,
    normalizeLink,
    normalizeStandaloneNote,
    getSelectedCategory,
    getDisplayUrl,
    mergeLinks,
    ensureAdminMode,
    isAdminAuthError,
    promptForAdminRetry,
    requestJson,
    adminHeaders,
    getFriendlyErrorMessage,
    confirmActionDialog,
    getDeleteDetails,
    openDialog,
    closeDialog,
    getFormDraftFields,
    captureFormDraft,
    setEditorBusy,
    discardEditorDraft,
    beginRemoteItemMutation,
    finishRemoteItemMutation,
    addTaxonomyForItem,
    rebuildVisibleLinks,
    rebuildTaxonomy,
    saveTaxonomy,
    saveLocalLinks,
    saveAll,
    saveDeletedItems,
    loadRemoteLinks,
    render,
    showToast,
    saveRemoteNote: function (note) { return saveRemoteNote(note); }
  });

  const {
    handleNoteFormSubmit,
    saveRemoteNote,
    updateRemoteNote,
    handleNoteImport,
    setNoteImportStatus,
    removeRemoteNote,
    handleNoteDialogDelete
  } = createNoteCrudController({
    state,
    elements,
    editorGenerations,
    editorDraftIds,
    MAX_NOTE_LENGTH,
    VISIBILITY_PRIVATE,
    ensureAdminMode,
    normalizeStandaloneNote,
    normalizeNote,
    getSelectedCategory,
    getItemKey,
    getFormDraftFields,
    captureFormDraft,
    setEditorBusy,
    discardEditorDraft,
    closeNoteDialog,
    beginRemoteItemMutation,
    finishRemoteItemMutation,
    addTaxonomyForItem,
    rebuildTaxonomy,
    saveTaxonomy,
    requestJson,
    adminHeaders,
    isAdminAuthError,
    promptForAdminRetry,
    confirmActionDialog,
    getDeleteDetails,
    rememberDeletedItem,
    undoDeletedItem,
    render,
    showToast
  });

  function resetFilters() {
    state.query = "";
    state.category = ALL_CATEGORY;
    state.tag = "";
    state.useCase = "";
    state.visibilityFilter = VISIBILITY_ALL;
    state.readingListOnly = false;
    elements.searchInput.value = "";
    if (elements.useCaseFilter) {
      elements.useCaseFilter.value = "";
    }
    if (elements.visibilityFilter) {
      elements.visibilityFilter.value = VISIBILITY_ALL;
    }
    render();
  }

  function syncTopbarMoreMenuState() {
    if (!elements.topbarMoreMenu) {
      return;
    }

    var isOpen = Boolean(elements.topbarMoreMenu.open);
    var summary = elements.topbarMoreMenu.querySelector("summary");
    elements.topbarMoreMenu.classList.toggle("is-open", isOpen);
    if (summary) {
      summary.setAttribute("aria-expanded", String(isOpen));
    }
  }

  function closeTopbarMoreMenu() {
    if (!elements.topbarMoreMenu) {
      return;
    }

    elements.topbarMoreMenu.open = false;
    syncTopbarMoreMenuState();
  }

  function handleTopbarMoreOutsideClick(event) {
    if (!elements.topbarMoreMenu || !elements.topbarMoreMenu.open) {
      return;
    }

    if (elements.topbarMoreMenu.contains(event.target)) {
      return;
    }

    closeTopbarMoreMenu();
  }

  function handleTopbarMoreKeydown(event) {
    if (event.key === "Escape") {
      closeTopbarMoreMenu();
    }
  }

  function handleTopbarMoreMenuClick(event) {
    if (!elements.topbarMoreMenu) {
      return;
    }

    if (event.target.closest("select, option, label.export-mode")) {
      return;
    }

    if (event.target.closest("button, a")) {
      window.setTimeout(closeTopbarMoreMenu, 0);
    }
  }

  function bindTopbarMoreMenu() {
    if (!elements.topbarMoreMenu) {
      return;
    }

    elements.topbarMoreMenu.addEventListener("toggle", syncTopbarMoreMenuState);
    elements.topbarMoreMenu.addEventListener("click", handleTopbarMoreMenuClick);
    document.addEventListener("click", handleTopbarMoreOutsideClick);
    document.addEventListener("keydown", handleTopbarMoreKeydown);
    syncTopbarMoreMenuState();
  }

  function bindActionDialog() {
    if (!elements.actionDialog) {
      return;
    }

    elements.actionDialogConfirm.addEventListener("click", function () {
      resolveActionDialog({
        confirmed: true,
        value: elements.actionDialogInput.value
      });
    });
    elements.actionDialogCancel.addEventListener("click", function () {
      resolveActionDialog({ confirmed: false, value: "" });
    });
    elements.actionDialogClose.addEventListener("click", function () {
      resolveActionDialog({ confirmed: false, value: "" });
    });
    bindDialogBackdropClose(elements.actionDialog, function () {
      resolveActionDialog({ confirmed: false, value: "" });
    });
    elements.actionDialog.addEventListener("cancel", function (event) {
      event.preventDefault();
      resolveActionDialog({ confirmed: false, value: "" });
    });
    elements.actionDialogInput.addEventListener("keydown", function (event) {
      if (event.key === "Enter") {
        event.preventDefault();
        resolveActionDialog({
          confirmed: true,
          value: elements.actionDialogInput.value
        });
      }
    });
  }


  function bindEvents() {
    closeCollectionContextMenu = bindCollectionContextMenu(runtime);
    bindTagLookup();
    bindTopbarMoreMenu();
    bindActionDialog();
    var loadMore = document.getElementById("loadMoreResults");
    if (loadMore) loadMore.addEventListener("click", loadMoreCollectionResults);
    var viewsDialog = document.getElementById("filterViewsDialog");
    if (viewsDialog) {
      document.getElementById("manageFilterViewsButton").addEventListener("click", function () { renderFilterViewsManager(); openModal(viewsDialog); });
      document.getElementById("closeFilterViewsDialog").addEventListener("click", function () { closeModal(viewsDialog); });
      bindDialogCancel(viewsDialog, function () { closeModal(viewsDialog); });
      bindDialogBackdropClose(viewsDialog, function () { closeModal(viewsDialog); });
    }
    elements.linkGrid.addEventListener("toggle", function (event) {
      if (!event.target.matches(".card-more") || !event.target.open) return;
      elements.linkGrid.querySelectorAll(".card-more[open]").forEach(function (menu) { if (menu !== event.target) menu.open = false; });
    }, true);
    elements.linkGrid.addEventListener("keydown", function (event) {
      var menu = event.target.closest(".card-more");
      if (menu && menu.open && event.key === "Escape") { menu.open = false; menu.querySelector("summary").focus(); event.stopPropagation(); }
    });
    elements.linkGrid.addEventListener("click", function (event) {
      var menu = event.target.closest(".card-more");
      if (menu && event.target.closest("button")) {
        menu.open = false;
        if (!document.querySelector("dialog[open]")) menu.querySelector("summary").focus({ preventScroll: true });
      }
    });
    document.addEventListener("click", function (event) {
      elements.linkGrid.querySelectorAll(".card-more[open]").forEach(function (menu) { if (!menu.contains(event.target)) menu.open = false; });
    });
    document.querySelectorAll("[data-search-example]").forEach(function (button) {
      button.addEventListener("click", function () {
        elements.searchInput.value = button.dataset.searchExample;
        state.query = elements.searchInput.value;
        renderCollection();
        var guide = document.getElementById("searchGuide");
        if (guide) guide.open = false;
        elements.searchInput.focus();
      });
    });
    var guide = document.getElementById("searchGuide");
    if (guide) {
      document.addEventListener("pointerdown", function (event) { if (guide.open && !guide.contains(event.target)) guide.open = false; });
      guide.addEventListener("keydown", function (event) {
        if (event.key === "Escape") { guide.open = false; guide.querySelector("summary").focus(); event.stopPropagation(); }
      });
    }
    var emptyClear = document.getElementById("emptyClearFilters");
    if (emptyClear) emptyClear.addEventListener("click", function () { resetFilters(); elements.searchInput.focus(); });
    elements.form.elements.url.addEventListener("input", function () {
      elements.form.elements.url.removeAttribute("aria-invalid");
      var urlError = document.getElementById("linkUrlError");
      if (urlError) { urlError.hidden = true; urlError.textContent = ""; }
    });
    ["link", "note"].forEach(function (mode) {
      var form = mode === "link" ? elements.form : elements.noteForm;
      ["input", "change"].forEach(function (type) { form.addEventListener(type, function () { captureFormDraft(mode); }); });
    });
    var retryButton = document.getElementById("retryPreferencesButton");
    if (retryButton) retryButton.addEventListener("click", function () { void adminPreferencesSync.retry(); });
    [["bulkSetCategory", "category"], ["bulkAddTags", "addTags"], ["bulkRemoveTags", "removeTags"]].forEach(function (entry) {
      var button = document.getElementById(entry[0]);
      if (button) button.addEventListener("click", function () { void handleBulkOrganize(entry[1]); });
    });
    window.addEventListener("beforeunload", function (event) {
      if (!saveUnsavedDraft()) {
        event.preventDefault();
        event.returnValue = "";
      }
    });

    if (elements.mobileBottomNav) {
      elements.mobileBottomNav.addEventListener("click", function (event) {
        var button = event.target.closest("[data-mobile-action]");
        if (button) {
          handleMobileNavigation(button.dataset.mobileAction);
        }
      });
    }

    elements.clearSearchButton.addEventListener("click", function () {
      if (!state.query) {
        return;
      }
      state.query = "";
      elements.searchInput.value = "";
      renderCollection();
      elements.searchInput.focus();
    });
    elements.emptyAddLink.addEventListener("click", function () {
      openSmartDialog("url");
    });
    elements.emptyWriteNote.addEventListener("click", function () {
      openNoteDialog();
    });
    elements.searchInput.addEventListener("input", function (event) {
      if (event.isComposing) return;
      state.query = event.target.value;
      renderCollection();
    });
    elements.searchInput.addEventListener("compositionend", function (event) {
      state.query = event.target.value;
      renderCollection();
    });

    elements.sortSelect.addEventListener("change", function (event) {
      state.sort = event.target.value;
      renderCollection();
    });

    elements.useCaseFilter.addEventListener("change", function (event) {
      state.useCase = normalizeUseCase(event.target.value);
      state.selectedItems.clear();
      render();
    });

    elements.visibilityFilter.addEventListener("change", function (event) {
      state.visibilityFilter = normalizeVisibilityFilter(event.target.value);
      state.selectedItems.clear();
      render();
    });

    elements.includeLocalToggle.addEventListener("change", function (event) {
      state.showLocalData = Boolean(event.target.checked);
      state.selectedItems.clear();
      rebuildVisibleLinks();
      rebuildTaxonomy();
      render();
    });

    elements.clearFilters.addEventListener("click", resetFilters);
    elements.densityToggleButton.addEventListener("click", toggleResultDensity);
    elements.saveFilterViewButton.addEventListener("click", saveCurrentFilterView);
    elements.savedViewSelect.addEventListener("change", function (event) {
      applySavedFilterView(event.target.value);
    });
    elements.themeToggleButton.addEventListener("click", toggleTheme);
    if (elements.mobileThemeToggle) {
      elements.mobileThemeToggle.addEventListener("click", toggleTheme);
    }
    bindSystemThemeListener();
    elements.openQuickLauncher.addEventListener("click", openQuickLauncher);
    if (elements.heroSearchButton) {
      elements.heroSearchButton.addEventListener("click", openQuickLauncher);
    }
    if (elements.heroSmartAddButton) {
      elements.heroSmartAddButton.addEventListener("click", function () {
        openSmartDialog();
      });
    }
    if (elements.heroNoteButton) {
      elements.heroNoteButton.addEventListener("click", function () {
        openNoteDialog();
      });
    }
    if (elements.retryRemoteButton) {
      elements.retryRemoteButton.addEventListener("click", loadRemoteLinks);
    }
    elements.openDailyRadarButton.addEventListener("click", function () {
      openDailyRadar();
    });
    elements.openToolboxButton.addEventListener("click", function () {
      openToolboxPanel();
    });
    elements.installAppButton.addEventListener("click", handleInstallPrompt);
    elements.randomPickButton.addEventListener("click", openRandomItem);
    if (elements.readingListFilterButton) {
      elements.readingListFilterButton.addEventListener("click", function () {
        state.readingListOnly = !state.readingListOnly;
        render();
      });
    }
    if (elements.checkLinksButton) {
      elements.checkLinksButton.addEventListener("click", runDeadLinkCheck);
    }
    if (elements.updateReloadButton) {
      elements.updateReloadButton.addEventListener("click", function () {
        if (!saveUnsavedDraft()) {
          return;
        }
        window.location.reload();
      });
    }
    if (elements.restoreDraftButton) {
      elements.restoreDraftButton.addEventListener("click", restoreUnsavedDraft);
    }
    if (elements.dismissDraftButton) {
      elements.dismissDraftButton.addEventListener("click", clearUnsavedDraft);
    }
    elements.clearRecentButton.addEventListener("click", clearRecentOpens);
    elements.dailySearchForm.addEventListener("submit", handleDailySearch);
    elements.dailyTopicChips.addEventListener("click", function (event) {
      var button = event.target.closest("[data-topic]");
      if (!button) {
        return;
      }
      state.dailyTopic = normalizeDailyTopicInput(button.dataset.topic);
      elements.dailyTopicInput.value = state.dailyTopic;
      loadDailyRadar(false);
    });
    elements.dailyTopicHistory.addEventListener("click", function (event) {
      var button = event.target.closest("[data-topic]");
      if (!button) {
        return;
      }
      state.dailyTopic = normalizeDailyTopicInput(button.dataset.topic);
      elements.dailyTopicInput.value = state.dailyTopic;
      loadDailyRadar(false);
    });
    elements.dailyRefreshButton.addEventListener("click", refreshDailyRadar);
    elements.dailyWordLevel.addEventListener("change", function (event) {
      state.dailyWordLevel = event.target.value === "cet6" ? "cet6" : "cet4";
      saveDailyWordLevel();
      ensureDailyWordSession(true);
      renderDailyWords();
      renderQuickLauncher();
    });
    elements.dailyChangeBatch.addEventListener("click", changeDailyWordBatch);
    elements.adminModeButton.addEventListener("click", toggleAdminMode);
    elements.openSmartDialog.addEventListener("click", openSmartDialog);
    elements.closeSmartDialog.addEventListener("click", closeSmartDialog);
    elements.cancelSmartDialog.addEventListener("click", closeSmartDialog);
    elements.smartUrlModeButton.addEventListener("click", function () {
      setSmartImageMode("url");
    });
    elements.smartImageModeButton.addEventListener("click", function () {
      setSmartImageMode("image");
    });
    elements.smartAnalyzeForm.addEventListener("submit", handleSmartAnalyze);
    elements.clearProviderApiKey.addEventListener("click", clearProviderApiKey);
    elements.smartImagePasteZone.addEventListener("click", function () {
      elements.smartImageInput.click();
    });
    elements.smartImagePasteZone.addEventListener("dragover", function (event) {
      event.preventDefault();
      elements.smartImagePasteZone.classList.add("is-dragover");
    });
    elements.smartImagePasteZone.addEventListener("dragleave", function () {
      elements.smartImagePasteZone.classList.remove("is-dragover");
    });
    elements.smartImagePasteZone.addEventListener("drop", handleSmartImageDrop);
    elements.smartImageInput.addEventListener("change", handleSmartImageFileChange);
    elements.smartImageAnalyzeButton.addEventListener("click", handleSmartImageImport);
    elements.smartImageSaveSelected.addEventListener("click", saveSelectedImageCandidates);
    elements.smartImageCandidateList.addEventListener("change", function () {
      updateSmartImageCandidatesFromDom();
    });
    elements.smartPreviewForm.addEventListener("submit", handleSmartSave);
    elements.smartPreviewImage.addEventListener("error", function () {
      elements.smartPreviewImage.hidden = true;
      elements.smartPreviewPlaceholder.hidden = false;
      elements.smartPreviewMedia.classList.remove("has-cover", "has-favicon");
      elements.smartPreviewMedia.classList.add("is-placeholder");
    });
    elements.openAddDialog.addEventListener("click", function () {
      openDialog();
    });
    elements.linkSubmitButton.addEventListener("click", function () {
      if (elements.form.elements.title.value.trim() === "" && elements.form.elements.url.value.trim() !== "") {
        elements.form.elements.title.value = getAutoLinkTitle(elements.form.elements.url.value);
      }
    });
    elements.openNoteDialog.addEventListener("click", function () {
      openNoteDialog();
    });
    elements.closeDialog.addEventListener("click", closeDialog);
    elements.cancelDialog.addEventListener("click", closeDialog);
    elements.form.addEventListener("submit", handleFormSubmit);
    elements.form.elements.url.addEventListener("input", function () {
      elements.form.elements.url.removeAttribute("aria-invalid");
      renderUrlChangePreview();
      autofillLinkTitleFromUrl();
    });
    elements.form.elements.title.addEventListener("input", markLinkTitleEdited);
    elements.deleteLinkButton.addEventListener("click", handleDialogDelete);
    elements.closeNoteDialog.addEventListener("click", closeNoteDialog);
    elements.cancelNoteDialog.addEventListener("click", closeNoteDialog);
    bindNoteVoiceInput();
    elements.noteForm.addEventListener("submit", function (event) {
      event.preventDefault();
      stopNoteVoiceInput();
      handleNoteFormSubmit(event);
    });
    elements.deleteNoteButton.addEventListener("click", handleNoteDialogDelete);
    elements.categorySelect.addEventListener("change", function () {
      handleCategoryControlChange(elements.categorySelect, elements.categoryCustomInput);
    });
    elements.smartCategorySelect.addEventListener("change", function () {
      handleCategoryControlChange(elements.smartCategorySelect, elements.smartCategoryCustomInput);
    });
    elements.noteCategorySelect.addEventListener("change", function () {
      handleCategoryControlChange(elements.noteCategorySelect, elements.noteCategoryCustomInput);
    });
    elements.importNoteButton.addEventListener("click", function () {
      elements.noteImportInput.click();
    });
    elements.noteImportInput.addEventListener("change", function (event) {
      handleNoteImport(event.target.files[0]);
    });
    elements.closeQuickLauncher.addEventListener("click", closeQuickLauncher);
    elements.openShortcutsDialog.addEventListener("click", openShortcutsDialog);
    elements.closeShortcutsDialog.addEventListener("click", closeShortcutsDialog);
    elements.closeDailyRadar.addEventListener("click", closeDailyRadar);
    elements.closeToolboxDialog.addEventListener("click", closeToolboxDialog);
    if (elements.closeQrDialog) {
      elements.closeQrDialog.addEventListener("click", closeQrDialog);
    }
    if (elements.qrDialogCopy) {
      elements.qrDialogCopy.addEventListener("click", function () {
        loadLazyFeature("qr").then(function (module) {
          var payload = module.getQrDialogPayload();
          if (payload && payload.content) {
            copyText(payload.content);
          }
        });
      });
    }
    if (elements.qrDialogDownload) {
      elements.qrDialogDownload.addEventListener("click", function () {
        downloadQrCanvas(elements.qrCanvas, "obsession-qrcode.png");
      });
    }
    elements.exportButton.addEventListener("click", function () {
      ensureLazyFeature("import-export", elements.exportButton, exportLinks);
    });
    elements.backupButton.addEventListener("click", function () {
      ensureLazyFeature("import-export", elements.backupButton, exportFullBackup);
    });
    if (elements.exportCategoryButton) {
      elements.exportCategoryButton.addEventListener("click", function () {
        ensureLazyFeature("import-export", elements.exportCategoryButton, exportCategoryDialog);
      });
    }
    elements.openDuplicatesDialog.addEventListener("click", openDuplicatesDialog);
    elements.closeBackupPreview.addEventListener("click", function () {
      state.pendingBackupImport = null;
      closeModal(elements.backupPreviewDialog);
    });
    elements.cancelBackupImport.addEventListener("click", function () {
      state.pendingBackupImport = null;
      closeModal(elements.backupPreviewDialog);
    });
    elements.confirmBackupImport.addEventListener("click", confirmBackupImport);
    elements.retryBackupImport.addEventListener("click", retryFailedBackupImport);
    elements.importButton.addEventListener("click", function () {
      ensureLazyFeature("import-export", elements.importButton, function () {
        elements.importInput.click();
      });
    });
    elements.importInput.addEventListener("change", function (event) {
      ensureLazyFeature("import-export", elements.importButton, function () {
        importLinks(event.target.files[0]);
      });
    });
    elements.selectAllVisible.addEventListener("change", function (event) {
      var visibleItems = getFilteredLinks().filter(isBulkManageable);
      visibleItems.forEach(function (item) {
        var key = getItemKey(item);
        if (event.target.checked) {
          state.selectedItems.add(key);
        } else {
          state.selectedItems.delete(key);
        }
      });
      refreshBulkSelection();
    });
    elements.clearBulkSelection.addEventListener("click", function () {
      state.selectedItems.clear();
      refreshBulkSelection();
      elements.selectAllVisible.focus({ preventScroll: true });
    });
    elements.bulkSetPublic.addEventListener("click", function () {
      handleBulkVisibility(VISIBILITY_PUBLIC);
    });
    elements.bulkSetPrivate.addEventListener("click", function () {
      handleBulkVisibility(VISIBILITY_PRIVATE);
    });
    elements.openManageDialog.addEventListener("click", function () {
      openManageDialog("category");
    });
    elements.manageCategoriesButton.addEventListener("click", function () {
      openManageDialog("category");
    });
    if (elements.exportCurrentCategory) {
      elements.exportCurrentCategory.addEventListener("click", function () {
        ensureLazyFeature("import-export", elements.exportCurrentCategory, function () {
          return loadLazyFeature("import-export").then(function (module) {
            var wanted = state.category === ALL_CATEGORY ? "" : state.category;
            return module.exportCategory(wanted);
          });
        });
      });
    }
    elements.manageTagsButton.addEventListener("click", function () {
      openManageDialog("tag");
    });
    elements.closeManageDialog.addEventListener("click", closeManageDialog);
    elements.closeDuplicatesDialog.addEventListener("click", closeDuplicatesDialog);
    elements.categoryForm.addEventListener("submit", function (event) {
      event.preventDefault();
      handleTaxonomySubmit("category", elements.categoryNameInput);
    });
    elements.tagForm.addEventListener("submit", function (event) {
      event.preventDefault();
      handleTaxonomySubmit("tag", elements.tagNameInput);
    });

    if (elements.totpForm) {
      elements.totpForm.addEventListener("submit", function (event) {
        event.preventDefault();
        handleTotpSubmit();
      });
    }
    if (elements.generateTotpSecretButton) {
      elements.generateTotpSecretButton.addEventListener("click", function () {
        elements.totpSecretInput.value = generateTotpSecret();
        elements.totpSecretInput.focus();
      });
    }

    bindDialogBackdropClose(elements.dialog, closeDialog);
    bindDialogBackdropClose(elements.noteDialog, closeNoteDialog);
    bindDialogBackdropClose(elements.smartDialog, closeSmartDialog);
    elements.smartDialog.addEventListener("paste", handleSmartImagePaste);
    bindDialogBackdropClose(elements.quickLauncherDialog, closeQuickLauncher);
    bindDialogBackdropClose(elements.shortcutsDialog, closeShortcutsDialog);
    bindDialogBackdropClose(elements.dailyRadarDialog, closeDailyRadar);
    bindDialogBackdropClose(elements.toolboxDialog, closeToolboxDialog);
    bindDialogBackdropClose(elements.manageDialog, closeManageDialog);
    bindDialogBackdropClose(elements.duplicatesDialog, closeDuplicatesDialog);
    bindDialogCancel(elements.dialog, closeDialog);
    bindDialogCancel(elements.noteDialog, closeNoteDialog);
    bindDialogCancel(elements.smartDialog, closeSmartDialog);
    bindDialogCancel(elements.quickLauncherDialog, closeQuickLauncher);
    bindDialogCancel(elements.shortcutsDialog, closeShortcutsDialog);
    bindDialogCancel(elements.dailyRadarDialog, closeDailyRadar);
    bindDialogCancel(elements.toolboxDialog, closeToolboxDialog);
    bindDialogCancel(elements.qrDialog, closeQrDialog);
    bindDialogCancel(elements.manageDialog, closeManageDialog);
    bindDialogCancel(elements.duplicatesDialog, closeDuplicatesDialog);
    bindDialogCancel(elements.backupPreviewDialog, function () {
      state.pendingBackupImport = null;
      closeModal(elements.backupPreviewDialog);
    });
    document.addEventListener("keydown", function (event) {
      if ((event.ctrlKey || event.metaKey) && event.key.toLowerCase() === "k") {
        event.preventDefault();
        openQuickLauncher();
        return;
      }
      if (event.ctrlKey || event.metaKey || event.altKey || event.isComposing) {
        return;
      }
      var target = event.target;
      var isEditable = Boolean(
        target && target.closest && target.closest("input, textarea, select, [contenteditable='true']")
      );
      var isShortcutHelp = event.key === "?" || (event.key === "/" && event.shiftKey);
      if (isShortcutHelp && !isEditable && !document.querySelector("dialog[open]")) {
        event.preventDefault();
        openShortcutsDialog();
        return;
      }
      if (event.key === "/" && !isEditable && !document.querySelector("dialog[open]")) {
        event.preventDefault();
        elements.searchInput.focus();
        if (typeof elements.searchInput.select === "function") {
          elements.searchInput.select();
        }
        return;
      }
      if (event.key === "Escape" && document.activeElement === elements.searchInput && state.query) {
        state.query = "";
        elements.searchInput.value = "";
        renderCollection();
      }
    });
  }


var runtime = null;

function getCurrentSessionWords() {
  return state.dailyWordSession && Array.isArray(state.dailyWordSession.words)
    ? state.dailyWordSession.words
    : [];
}

function getDuplicateKeys() {
  return new Set();
}

function getDuplicateGroups() {
  return [];
}

function renderDuplicateManager() {}
function renderDuplicatesDialog() {}
function closeDuplicatesDialog() {
  closeModal(elements.duplicatesDialog);
}

function openToolboxPanel() {
  if (!state.lazyFeatures.toolbox) {
    return ensureLazyFeature("toolbox", elements.openToolboxButton, openToolboxPanel);
  }
  return loadLazyFeature("toolbox").then(function (module) {
    return module.openToolboxPanel();
  });
}

function openToolboxTool(id) {
  return openToolboxPanel().then(function () {
    return loadLazyFeature("toolbox").then(function (module) {
      return module.openToolboxTool(id);
    });
  });
}

function closeToolboxDialog() {
  return loadLazyFeature("toolbox").then(function (module) {
    return module.closeToolboxDialog();
  });
}

function openDailyRadar() {
  if (!state.lazyFeatures.radar) {
    return ensureLazyFeature("radar", elements.openDailyRadarButton, openDailyRadar);
  }
  return loadLazyFeature("radar").then(function (module) {
    return module.openDailyRadar();
  });
}

function closeDailyRadar() {
  return loadLazyFeature("radar").then(function (module) {
    return module.closeDailyRadar();
  });
}

function handleDailySearch(event) {
  return loadLazyFeature("radar").then(function (module) {
    return module.handleDailySearch(event);
  });
}

function refreshDailyRadar() {
  return loadLazyFeature("radar").then(function (module) {
    return module.refreshDailyRadar();
  });
}

function renderDailyWords() {
  return loadLazyFeature("radar").then(function (module) {
    return module.renderDailyWords();
  });
}

function changeDailyWordBatch() {
  return loadLazyFeature("radar").then(function (module) {
    return module.changeDailyWordBatch();
  });
}

function loadDailyRadar(force) {
  return loadLazyFeature("radar").then(function (module) {
    return module.loadDailyRadar(force);
  });
}

function ensureDailyWordSession(force, offset) {
  return loadLazyFeature("radar").then(function (module) {
    return module.ensureDailyWordSession(force, offset);
  });
}

function renderDailyRadar() {
  if (!state.lazyFeatures.radar) {
    return;
  }
  return loadLazyFeature("radar").then(function (module) {
    return module.renderDailyRadar();
  });
}

function handleMobileNavigation(action) {
  const buttons = elements.mobileBottomNav
    ? elements.mobileBottomNav.querySelectorAll("[data-mobile-action]")
    : [];
  Array.from(buttons).forEach(function (button) {
    button.setAttribute("aria-current", button.dataset.mobileAction === action ? "page" : "false");
  });
  if (action === "home") {
    document.querySelector(".results-panel")?.scrollIntoView({ behavior: "smooth", block: "start" });
  } else if (action === "search") {
    openQuickLauncher();
  } else if (action === "add") {
    openSmartDialog("url");
  } else if (action === "tools") {
    openToolboxPanel();
  }
}

function runDeadLinkCheck() {
  return ensureLazyFeature("link-check", elements.checkLinksButton, function () {
    return loadLazyFeature("link-check").then(function (module) {
      return module.runDeadLinkCheck();
    });
  });
}

function openSmartDialog(mode) {
  if (!state.lazyFeatures["image-import"]) {
    return ensureLazyFeature("image-import", elements.openSmartDialog, function () {
      return openSmartDialog(mode);
    });
  }
  return loadLazyFeature("image-import").then(function (module) {
    return module.openSmartDialog(mode);
  });
}

function closeSmartDialog() {
  return loadLazyFeature("image-import").then(function (module) {
    return module.closeSmartDialog();
  });
}

function setSmartImageMode(mode) {
  return loadLazyFeature("image-import").then(function (module) {
    return module.setSmartImageMode(mode);
  });
}

function handleSmartAnalyze(event) {
  return loadLazyFeature("image-import").then(function (module) {
    return module.handleSmartAnalyze(event);
  });
}

function handleSmartImageFileChange() {
  return loadLazyFeature("image-import").then(function (module) {
    return module.handleSmartImageFileChange();
  });
}

function handleSmartImagePaste(event) {
  return loadLazyFeature("image-import").then(function (module) {
    return module.handleSmartImagePaste(event);
  });
}

function handleSmartImageDrop(event) {
  return loadLazyFeature("image-import").then(function (module) {
    return module.handleSmartImageDrop(event);
  });
}

function handleSmartImageImport() {
  return loadLazyFeature("image-import").then(function (module) {
    return module.handleSmartImageImport();
  });
}

function saveSelectedImageCandidates() {
  return loadLazyFeature("image-import").then(function (module) {
    return module.saveSelectedImageCandidates();
  });
}

function handleSmartSave(event) {
  return loadLazyFeature("image-import").then(function (module) {
    return module.handleSmartSave(event);
  });
}

function updateSmartImageCandidatesFromDom() {
  return loadLazyFeature("image-import").then(function (module) {
    return module.updateSmartImageCandidatesFromDom();
  });
}

function exportLinks() {
  return ensureLazyFeature("import-export", elements.exportButton, function () {
    return loadLazyFeature("import-export").then(function (module) {
      return module.exportLinks();
    });
  });
}

function exportCategoryDialog() {
  return ensureLazyFeature("import-export", elements.exportCategoryButton, function () {
    return loadLazyFeature("import-export").then(function (module) {
      return module.exportCategoryDialog();
    });
  });
}


function exportFullBackup() {
  return ensureLazyFeature("import-export", elements.backupButton, function () {
    return loadLazyFeature("import-export").then(function (module) {
      return module.exportFullBackup();
    });
  });
}

function importLinks(file) {
  return ensureLazyFeature("import-export", elements.importButton, function () {
    return loadLazyFeature("import-export").then(function (module) {
      return module.importLinks(file);
    });
  });
}

function confirmBackupImport() {
  return loadLazyFeature("import-export").then(function (module) {
    return module.confirmBackupImport();
  });
}

function retryFailedBackupImport() {
  return loadLazyFeature("import-export").then(function (module) {
    return module.retryFailedBackupImport();
  });
}

function openDuplicatesDialog() {
  return ensureLazyFeature("duplicates", elements.openDuplicatesDialog, function () {
    return loadLazyFeature("duplicates").then(function (module) {
      return module.openDuplicatesDialog();
    });
  });
}

function openQrDialog(label, content) {
  return ensureLazyFeature("qr", elements.qrDialog, function () {
    return loadLazyFeature("qr").then(function (module) {
      return module.openQrDialog(runtime, label, content);
    });
  });
}

function closeQrDialog() {
  return loadLazyFeature("qr").then(function (module) {
    return module.closeQrDialog(runtime);
  });
}

function downloadQrCanvas(canvas, filename) {
  return loadLazyFeature("qr").then(function (module) {
    return module.downloadQrCanvas(runtime, canvas, filename);
  });
}

function startCore() {
  if (startCore.started) {
    return;
  }
  startCore.started = true;
  if (state.adminToken) void startAdminPreferencesSync();
  window.addEventListener("online", function () {
    if (state.adminToken) void startAdminPreferencesSync();
  });
  var lastPreferencesFocus = 0;
  window.addEventListener("focus", function () {
    if (state.adminToken && Date.now() - lastPreferencesFocus > 30000) {
      lastPreferencesFocus = Date.now();
      void startAdminPreferencesSync();
    }
  });
  bindEvents();
  registerServiceWorker();
  renderDraftBanner();
  render();
  loadRemoteLinks();
  void restoreAdminSession();
  void handleStartupEntry();
}


runtime = {
  state,
  elements,
  TOOLBOX_2FA_KEY,
  ALL_CATEGORY,
  UNCATEGORIZED,
  VISIBILITY_PRIVATE,
  NEW_CATEGORY_VALUE,
  THEME_OBSESSION,
  THEME_CLASSIC,
  THEME_NIGHT,
  THEME_SYSTEM,
  WORD_SESSION_SIZE,
  EXPORT_MODE_SHARE,
  EXPORT_MODE_BACKUP,
  SHARE_FORMAT,
  BACKUP_FORMAT,
  ENCRYPTED_BACKUP_FORMAT,
  DENSITY_COMPACT,
  DAILY_TOPIC_HISTORY_LIMIT,
  SMART_IMAGE_MAX_EDGE,
  SMART_IMAGE_QUALITY,
  SMART_IMAGE_IMPORT_TIMEOUT_MS,
  SESSION_ADMIN_MARKER,
  CLOUD_CACHE_KEY,
  TOOLBOX_TOOLS,
  LAUNCHER_RECENT_LIMIT,
  loadLazyFeature,
  ensureLazyFeature,
  clearSharePayload,
  handleSharedPayload,
  establishAdminSession,
  saveAdminToken,
  saveTheme,
  saveTimerSettings,
  normalizeTimerSettings,
  saveDailyChecklist,
  saveToolCountdowns,
  getNextCountdownDate,
  getCountdownDaysLeft,
  saveReadingList,
  saveDailyWordSession,
  saveDailyTopicHistory,
  saveSavedFilterViews,
  saveLastBackupAt,
  saveProviderSettings,
  fillProviderSettings,
  normalizeProviderSettings,
  saveAll,
  rebuildVisibleLinks,
  mergeLinks,
  normalizeLink,
  normalizeStandaloneNote,
  normalizeNote,
  normalizeUseCase,
  normalizeVisibility,
  getEmptyDailyRadar,
  normalizeDailyRadar,
  normalizeDailyTopicInput,
  normalizeName,
  clampNumber,
  unique,
  sortByChinese,
  getHostname,
  getDisplayUrl,
  buildTaxonomy,
  getAllItems,
  matchesQuery,
  sortLinks,
  render,
  renderCollection,
  toggleResultDensity,
  renderSavedFilterViews,
  toggleTheme,
  recordToolOpen,
  openItem,
  openRandomItem,
  openQuickLauncher,
  closeQuickLauncher,
  renderQuickLauncher,
  toToolItem,
  getToolById,
  setToolStatus,
  appendOption,
  renderMarkdownElement,
  renderTextWithMarks,
  getItemKey,
  getPlaceholderText,
  copyText,
  showToast,
  getFriendlyErrorMessage,
  openDialog,
  closeDialog,
  markLinkTitleEdited,
  openNoteDialog,
  closeNoteDialog,
  setCategoryControl,
  getSelectedCategory,
  openManageDialog,
  openModal,
  closeModal,
  confirmActionDialog,
  promptActionDialog,
  loadRemoteLinks,
  loadTotpSecrets,
  base32Decode,
  getTotpRemainingSeconds,
  getTotpProgress,
  renderTotpManager,
  generateTotpCodeSync,
  renderTotpCodes,
  formatTotpCode,
  copyTotpCode,
  loadRemainingRemote,
  ensureRemoteComplete,
  handleServiceWorkerVersion,
  requestJson,
  adminHeaders,
  ensureAdminMode,
  clearInvalidAdminToken,
  isAdminAuthError,
  promptForAdminRetry,
  toggleAdminMode,
  handleFormSubmit,
  saveRemoteLink,
  updateRemoteLink,
  handleNoteFormSubmit,
  saveRemoteNote,
  updateRemoteNote,
  isValidUrl,
  renameTaxonomy,
  deleteTaxonomy,
  removeRemoteLink,
  handleDialogDelete,
  removeRemoteNote,
  handleNoteDialogDelete,
  toggleRemoteVisibility,
  toggleNoteVisibility,
  closeTopbarMoreMenu,
  saveLauncherRecent,
  openShortcutsDialog,
  exportCategoryDialog,
  openDuplicatesDialog,
  openSmartDialog,
  closeSmartDialog,
  openQrDialog,
  closeQrDialog,
  openToolboxPanel,
  openToolboxTool,
  openDailyRadar,
  getCurrentSessionWords,
  startAdminPreferencesSync,
  storeEditorDraft,
  readEditorDraft,
  discardEditorDraft,
  renderDraftBanner
};

globalThis.__sparkboxRuntime = runtime;

export function getRuntime() { return runtime; }

export { startCore };
