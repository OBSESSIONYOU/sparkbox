import { getRuntime } from "../core/runtime.js";
import { compileSearch, searchScore } from "../core/search.js";
import { canonicalUrlKey } from "../core/url-key.js";

const runtime = getRuntime();

const {
  DENSITY_COMPACT,
  LAUNCHER_RECENT_LIMIT,
  THEME_CLASSIC,
  THEME_NIGHT,
  THEME_OBSESSION,
  THEME_SYSTEM,
  TOOLBOX_TOOLS,
  VISIBILITY_PRIVATE,
  closeModal,
  copyText,
  elements,
  exportCategoryDialog,
  getAllItems,
  getCurrentSessionWords,
  matchesQuery,
  openDailyRadar,
  openDialog,
  openDuplicatesDialog,
  openItem,
  openManageDialog,
  openModal,
  openNoteDialog,
  openRandomItem,
  openShortcutsDialog,
  openSmartDialog,
  openToolboxPanel,
  openToolboxTool,
  render,
  saveLauncherRecent,
  saveTheme,
  sortLinks,
  state,
  toToolItem,
  toggleNoteVisibility,
  toggleRemoteVisibility,
  toggleResultDensity,
  toggleTheme
} = runtime;

var LAUNCHER_RESULT_LIMIT = 20;
var launcherEventsBound = false;

function bindQuickLauncherInputEvents() {
  if (launcherEventsBound || !elements.quickLauncherInput) {
    return;
  }
  launcherEventsBound = true;
  elements.quickLauncherInput.addEventListener("input", function (event) {
    state.launcherQuery = event.target.value;
    state.launcherActiveIndex = 0;
    renderQuickLauncher();
  });
  elements.quickLauncherInput.addEventListener("keydown", function (event) {
    if (event.isComposing || event.keyCode === 229) {
      return;
    }
    if (event.key === "ArrowDown" || event.key === "ArrowUp" || event.key === "Home" || event.key === "End") {
      event.preventDefault();
      var rows = elements.quickLauncherResults
        ? elements.quickLauncherResults.querySelectorAll(".launcher-item")
        : [];
      if (!rows.length) {
        return;
      }
      if (event.key === "ArrowDown") {
        setLauncherActive(state.launcherActiveIndex + 1);
      } else if (event.key === "ArrowUp") {
        setLauncherActive(state.launcherActiveIndex - 1);
      } else if (event.key === "Home") {
        setLauncherActive(0);
      } else {
        setLauncherActive(rows.length - 1);
      }
      return;
    }
    if (event.key !== "Enter") {
      return;
    }
    event.preventDefault();
    activateLauncherSelection();
  });
}

function openQuickLauncher() {
  bindQuickLauncherInputEvents();
  state.launcherQuery = "";
  state.launcherActiveIndex = 0;
  elements.quickLauncherInput.value = "";
  renderQuickLauncher();
  openModal(elements.quickLauncherDialog);
  elements.quickLauncherInput.setAttribute("aria-expanded", "true");
  elements.quickLauncherInput.focus();
}

function closeQuickLauncher() {
  elements.quickLauncherInput.setAttribute("aria-expanded", "false");
  elements.quickLauncherInput.setAttribute("aria-activedescendant", "");
  closeModal(elements.quickLauncherDialog);
}

function getLauncherGroup(item) {
  if (item.type === "command") {
    return "命令";
  }
  if (item.type === "category-filter" || item.type === "tag-filter") {
    return "分类与标签";
  }
  if (item.type === "note") {
    return "笔记";
  }
  if (
    item.type === "tool" ||
    item.type === "smart-image" ||
    String(item.type || "").indexOf("daily-") === 0
  ) {
    return "功能";
  }
  return "收藏";
}

// Content first, then actions, then tools and filters, so an empty palette
// still leads with the collection instead of a wall of commands.
function getLauncherRank(item) {
  if (item.type === "note") {
    return 1;
  }
  if (item.type === "command") {
    return 2;
  }
  if (
    item.type === "tool" ||
    item.type === "smart-image" ||
    String(item.type || "").indexOf("daily-") === 0
  ) {
    return 3;
  }
  if (item.type === "category-filter" || item.type === "tag-filter") {
    return 4;
  }
  return 0;
}

function getFilteredLauncherItems() {
  var query = state.launcherQuery.trim().toLowerCase();
  var parsedQuery = compileSearch(query);
  return getQuickLauncherItems()
    .filter(function (item) {
      return matchesQuery(item, query);
    })
    .sort(function (a, b) {
      return (
        searchScore(b, parsedQuery) - searchScore(a, parsedQuery) ||
        getLauncherRank(a) - getLauncherRank(b) ||
        sortLinks(a, b)
      );
    });
}

function getLauncherItemKey(item) {
  if (!item) {
    return "";
  }
  if (item.type === "command" || item.type === "tool") {
    return item.type + ":" + item.id;
  }
  if (item.type === "note") {
    return "note:" + item.id;
  }
  if (item.type === "category-filter") {
    return "category:" + item.category;
  }
  if (item.type === "tag-filter") {
    return "tag:" + item.tag;
  }
  if (item.type === "smart-image" || String(item.type || "").indexOf("daily-") === 0) {
    return "feature:" + item.id;
  }
  return item.url ? "link:" + canonicalUrlKey(item.url) : "";
}

function recordLauncherRecent(item) {
  var key = getLauncherItemKey(item);
  if (!key) {
    return;
  }
  state.launcherRecent = [key].concat(
    state.launcherRecent.filter(function (entry) {
      return entry !== key;
    })
  ).slice(0, LAUNCHER_RECENT_LIMIT);
  saveLauncherRecent();
}

function getRecentLauncherItems(items) {
  var byKey = new Map();
  items.forEach(function (item) {
    var key = getLauncherItemKey(item);
    if (key && !byKey.has(key)) {
      byKey.set(key, item);
    }
  });
  return state.launcherRecent
    .map(function (key) {
      return byKey.get(key);
    })
    .filter(Boolean);
}

// "最近使用" leads an empty palette; typing hides it and restores pure search.
// Rendering and Enter share this builder so indexes always agree.
function buildLauncherGroups() {
  var all = getFilteredLauncherItems();
  var groups = [];
  var recent = state.launcherQuery.trim() ? [] : getRecentLauncherItems(all).slice(0, LAUNCHER_RECENT_LIMIT);
  var recentKeys = new Set(recent.map(getLauncherItemKey));
  var remainder = all.filter(function (item) {
    return !recentKeys.has(getLauncherItemKey(item));
  });
  if (recent.length) {
    groups.push({ name: "最近使用", items: recent });
  }
  var grouped = groupLauncherItems(remainder);
  if (!state.launcherQuery.trim()) {
    // Keep the empty palette curated: commands you can type for, not twenty rows.
    grouped.forEach(function (group) {
      if (group.name === "命令") {
        group.items = group.items.slice(0, 6);
      }
    });
  }
  var flat = flattenLauncherGroups(grouped).slice(
    0,
    Math.max(0, LAUNCHER_RESULT_LIMIT - recent.length)
  );
  groupLauncherItems(flat).forEach(function (group) {
    groups.push(group);
  });
  return { all: all, groups: groups };
}

// Sections keep the order in which their best match appears, but items of the
// same kind never repeat a heading. Rendering and Enter both use this order.
function groupLauncherItems(items) {
  var groups = [];
  var groupIndex = {};
  items.forEach(function (item) {
    var group = getLauncherGroup(item);
    if (!Object.prototype.hasOwnProperty.call(groupIndex, group)) {
      groupIndex[group] = groups.length;
      groups.push({ name: group, items: [] });
    }
    groups[groupIndex[group]].items.push(item);
  });
  return groups;
}

function flattenLauncherGroups(groups) {
  return groups.reduce(function (flat, group) {
    return flat.concat(group.items);
  }, []);
}

function renderQuickLauncher() {
  if (!elements.quickLauncherResults) {
    return;
  }

  elements.quickLauncherResults.replaceChildren();
  var built = buildLauncherGroups();
  var groups = built.groups;
  var visible = flattenLauncherGroups(groups);

  if (elements.quickLauncherStatus) {
    elements.quickLauncherStatus.textContent = state.loadingRemote || state.remoteSyncing
      ? "正在加载云端内容，当前仅搜索已加载内容…"
      : state.remoteFailure
        ? "云端同步不完整，当前仅搜索已加载内容。"
        : built.all.length > LAUNCHER_RESULT_LIMIT
          ? "显示前 " + LAUNCHER_RESULT_LIMIT + " 项，共 " + built.all.length + " 项；可继续输入缩小范围。"
          : built.all.length + " 个匹配项";
  }

  if (!visible.length) {
    state.launcherActiveIndex = 0;
    elements.quickLauncherInput.setAttribute("aria-activedescendant", "");
    var empty = document.createElement("p");
    empty.className = "launcher-empty";
    empty.textContent = state.loadingRemote || state.remoteSyncing
      ? "暂未匹配到内容，仍在加载…"
      : "没有匹配的收藏或功能。";
    elements.quickLauncherResults.append(empty);
    return;
  }

  if (state.launcherActiveIndex > visible.length - 1) {
    state.launcherActiveIndex = visible.length - 1;
  }
  if (state.launcherActiveIndex < 0) {
    state.launcherActiveIndex = 0;
  }

  var flatIndex = 0;
  groups.forEach(function (group) {
    var section = document.createElement("div");
    section.className = "launcher-section";
    section.setAttribute("role", "group");
    section.setAttribute("aria-label", group.name);
    var heading = document.createElement("p");
    heading.className = "launcher-section-title";
    heading.textContent = group.name;
    if (group.name === "最近使用") {
      var head = document.createElement("div");
      head.className = "launcher-section-head";
      var clearRecent = document.createElement("button");
      clearRecent.className = "launcher-clear-recent";
      clearRecent.type = "button";
      clearRecent.textContent = "清空";
      clearRecent.setAttribute("aria-label", "清空最近使用");
      clearRecent.addEventListener("click", function (event) {
        event.stopPropagation();
        state.launcherRecent = [];
        saveLauncherRecent();
        state.launcherActiveIndex = 0;
        renderQuickLauncher();
        elements.quickLauncherInput.focus();
      });
      head.append(heading, clearRecent);
      section.append(head);
    } else {
      section.append(heading);
    }
    group.items.forEach(function (item) {
      section.append(createLauncherItem(item, flatIndex));
      flatIndex += 1;
    });
    elements.quickLauncherResults.append(section);
  });

  setLauncherActive(state.launcherActiveIndex, false);
}

function setLauncherActive(index, scroll) {
  var rows = elements.quickLauncherResults
    ? elements.quickLauncherResults.querySelectorAll(".launcher-item")
    : [];
  if (!rows.length) {
    elements.quickLauncherInput.setAttribute("aria-activedescendant", "");
    return;
  }
  var next = Math.min(Math.max(index, 0), rows.length - 1);
  state.launcherActiveIndex = next;
  Array.prototype.forEach.call(rows, function (row, rowIndex) {
    var isActive = rowIndex === next;
    row.classList.toggle("is-active", isActive);
    row.setAttribute("aria-selected", String(isActive));
  });
  elements.quickLauncherInput.setAttribute("aria-activedescendant", rows[next].id);
  if (scroll !== false && typeof rows[next].scrollIntoView === "function") {
    rows[next].scrollIntoView({ block: "nearest" });
  }
}

function activateLauncherSelection() {
  var groups = buildLauncherGroups().groups;
  var items = flattenLauncherGroups(groups);
  var target = items[state.launcherActiveIndex] || items[0];
  if (!target) {
    return false;
  }
  recordLauncherRecent(target);
  closeQuickLauncher();
  openItem(target);
  return true;
}

function createLauncherItem(item, index) {
  var row = document.createElement("div");
  row.className = "launcher-item";
  row.id = "launcher-option-" + index;
  row.dataset.index = String(index);
  row.setAttribute("role", "option");
  row.setAttribute("aria-selected", "false");
  row.tabIndex = -1;
  row.addEventListener("mouseenter", function () {
    setLauncherActive(index, false);
  });

  var main = document.createElement("button");
  main.className = "launcher-main";
  main.type = "button";
  main.innerHTML =
    '<span class="launcher-title"></span><span class="launcher-meta"></span>';
  main.querySelector(".launcher-title").textContent = item.title;
  main.querySelector(".launcher-meta").textContent = [
    getLauncherTypeLabel(item),
    item.category,
    item.useCase ? "用途：" + item.useCase : ""
  ]
    .filter(Boolean)
    .join(" · ");
  main.addEventListener("click", function () {
    recordLauncherRecent(item);
    closeQuickLauncher();
    openItem(item);
  });

  var actions = document.createElement("div");
  actions.className = "launcher-actions";
  if (item.type === "tool") {
    actions.append(createLauncherAction("打开", function () {
      closeQuickLauncher();
      openToolboxTool(item.id);
    }));
  } else if (item.type === "daily-word") {
    actions.append(createLauncherAction("查看", function () {
      closeQuickLauncher();
      openDailyRadar();
    }));
  } else if (item.type === "daily-radar") {
    actions.append(createLauncherAction("打开", function () {
      closeQuickLauncher();
      openDailyRadar();
    }));
  } else if (item.type === "smart-image") {
    actions.append(createLauncherAction("打开", function () {
      closeQuickLauncher();
      openSmartDialog("image");
    }));
  } else if (item.type === "daily-github" || item.type === "daily-paper") {
    actions.append(createLauncherAction("打开", function () {
      window.open(item.url, "_blank", "noopener");
    }));
  } else if (item.type !== "note" && item.type !== "command") {
    actions.append(createLauncherAction("复制", function () {
      copyText(item.url);
    }));
  }
  if (
    state.adminToken &&
    item.type !== "tool" &&
    item.type !== "command" &&
    item.type !== "smart-image" &&
    !String(item.type || "").startsWith("daily-")
  ) {
    actions.append(createLauncherAction("编辑", function () {
      closeQuickLauncher();
      item.type === "note" ? openNoteDialog(item) : openDialog(item);
    }));
    if (item.source === "remote") {
      actions.append(
        createLauncherAction(item.visibility === VISIBILITY_PRIVATE ? "公开" : "私有", function () {
          item.type === "note" ? toggleNoteVisibility(item) : toggleRemoteVisibility(item);
        })
      );
    }
  }

  row.append(main, actions);
  return row;
}

function getLauncherTypeLabel(item) {
  if (item.type === "command") {
    return "命令";
  }
  if (item.type === "tool") {
    return "工具";
  }
  if (item.type === "category-filter") {
    return "分类";
  }
  if (item.type === "tag-filter") {
    return "标签";
  }
  if (item.type === "note") {
    return "笔记";
  }
  if (item.type === "daily-github") {
    return "GitHub 热点";
  }
  if (item.type === "daily-paper") {
    return "论文推荐";
  }
  if (item.type === "daily-word") {
    return "每日单词";
  }
  if (item.type === "daily-radar") {
    return "雷达/学习";
  }
  if (item.type === "smart-image") {
    return "图片识别";
  }
  return "网站";
}

function getSmartImageLauncherItem() {
  return {
    type: "smart-image",
    id: "smart-image-import",
    title: "图片识别收藏",
    category: "智能添加",
    useCase: "收藏",
    tags: ["截图", "识别", "网站"],
    favorite: false,
    addedAt: ""
  };
}

function getQuickLauncherItems() {
  return getAllItems()
    .concat([getSmartImageLauncherItem()])
    .concat(toCommandLauncherItems())
    .concat(toCategoryLauncherItems())
    .concat(toTagLauncherItems())
    .concat(toDailyLauncherItems())
    .concat(
      TOOLBOX_TOOLS.map(function (tool) {
        return toToolItem(tool);
      })
    );
}

function toCommandLauncherItems() {
  var commands = [
    { id: "write-note", title: "写一篇独立笔记", keywords: ["命令", "笔记", "写作", "新建"], adminOnly: true, run: function () { openNoteDialog(); } },
    { id: "smart-add", title: "智能添加网站", keywords: ["命令", "添加", "识别", "网址"], adminOnly: true, run: function () { openSmartDialog("url"); } },
    { id: "toggle-theme", title: "切换主题", keywords: ["命令", "主题", "夜间", "深色", "电气"], run: function () { toggleTheme(); } },
    { id: "toggle-density", title: state.resultDensity === DENSITY_COMPACT ? "切换舒适视图" : "切换紧凑视图", keywords: ["命令", "视图", "密度", "紧凑", "舒适"], run: function () { toggleResultDensity(); } },
    { id: "open-shortcuts", title: "打开键盘快捷键", keywords: ["命令", "快捷键", "帮助"], run: function () { openShortcutsDialog(); } },
    { id: "open-toolbox", title: "打开百宝箱", keywords: ["命令", "工具", "百宝箱"], run: function () { openToolboxPanel(); } },
    { id: "open-radar", title: "打开雷达 / 学习", keywords: ["命令", "学习", "雷达", "单词"], run: function () { openDailyRadar(); } },
    { id: "random-pick", title: "随机打开一个收藏", keywords: ["命令", "随机", "灵感"], run: function () { openRandomItem(); } },
    { id: "reading-list", title: "只看稍后读", keywords: ["命令", "稍后读", "筛选"], run: function () { elements.readingListFilterButton.click(); } },
    { id: "install-app", title: "安装到手机", keywords: ["命令", "安装", "应用", "PWA"], run: function () { elements.installAppButton.click(); } },
    { id: "theme-system", title: "主题：跟随系统", keywords: ["命令", "主题", "系统", "自动"], run: function () { saveTheme(THEME_SYSTEM); render(); } },
    { id: "theme-classic", title: "主题：经典", keywords: ["命令", "主题", "经典", "浅色"], run: function () { saveTheme(THEME_CLASSIC); render(); } },
    { id: "theme-night", title: "主题：夜间", keywords: ["命令", "主题", "夜间", "深色"], run: function () { saveTheme(THEME_NIGHT); render(); } },
    { id: "theme-obsession", title: "主题：电气", keywords: ["命令", "主题", "电气"], run: function () { saveTheme(THEME_OBSESSION); render(); } },
    { id: "manual-add", title: "手动添加链接", keywords: ["命令", "添加", "链接"], adminOnly: true, run: function () { openDialog(); } },
    { id: "export-data", title: "导出收藏", keywords: ["命令", "导出", "备份"], adminOnly: true, run: function () { elements.exportButton.click(); } },
    { id: "export-category", title: "按分类导出", keywords: ["命令", "导出", "分类", "markdown", "csv"], run: function () { exportCategoryDialog(); } },
    { id: "manage-taxonomy", title: "管理分类与标签", keywords: ["命令", "分类", "标签", "管理"], adminOnly: true, run: function () { openManageDialog(); } },
    { id: "manage-duplicates", title: "查找重复收藏", keywords: ["命令", "重复", "去重"], adminOnly: true, run: function () { openDuplicatesDialog(); } },
    { id: "clear-recents", title: "清空最近使用", keywords: ["命令", "最近", "清空", "历史"], when: function () { return state.launcherRecent.length > 0; }, run: function () { state.launcherRecent = []; saveLauncherRecent(); } }
  ];
  return commands
    .filter(function (command) {
      return (!command.adminOnly || Boolean(state.adminToken)) && (!command.when || command.when());
    })
    .map(function (command) {
      return {
        type: "command",
        id: "command-" + command.id,
        title: command.title,
        tags: command.keywords,
        category: "",
        useCase: "",
        favorite: false,
        addedAt: "",
        run: command.run
      };
    });
}

function toCategoryLauncherItems() {
  return state.taxonomy.categories.map(function (category) {
    return {
      type: "category-filter",
      id: "category-" + category,
      title: "分类：" + category,
      category: category,
      tags: ["分类"],
      useCase: "筛选",
      favorite: false,
      addedAt: ""
    };
  });
}

function toTagLauncherItems() {
  return state.taxonomy.tags.map(function (tag) {
    return {
      type: "tag-filter",
      id: "tag-" + tag,
      title: "标签：#" + tag,
      tag: tag,
      category: "标签",
      tags: [tag],
      useCase: "筛选",
      favorite: false,
      addedAt: ""
    };
  });
}

function toDailyLauncherItems() {
  var words = getCurrentSessionWords().map(function (word) {
    return Object.assign({}, word, {
      type: "daily-word",
      title: word.word + " · " + word.meaning,
      category: state.dailyWordLevel === "cet6" ? "CET-6" : "CET-4",
      level: state.dailyWordLevel,
      useCase: "学习",
      tags: ["单词", "CET"],
      favorite: false,
      addedAt: state.dailyRadar.dateKey || ""
    });
  });

  return [
    {
      type: "daily-radar",
      id: "daily-radar",
      title: "雷达/学习",
      category: "每日雷达",
      useCase: "学习",
      tags: ["GitHub", "论文", "单词", "CET"],
      favorite: false,
      addedAt: state.dailyRadar.dateKey || ""
    }
  ].concat(state.dailyRadar.github, state.dailyRadar.papers, words);
}

function createLauncherAction(label, onClick) {
  var button = document.createElement("button");
  button.className = "text-button launcher-action";
  button.type = "button";
  button.textContent = label;
  button.addEventListener("click", function (event) {
    event.stopPropagation();
    onClick();
  });
  return button;
}

export {
  openQuickLauncher,
  closeQuickLauncher,
  renderQuickLauncher
};
