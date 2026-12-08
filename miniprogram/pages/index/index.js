const config = require("../../config");
const api = require("../../utils/api");
const { prepare } = require("../../utils/format");

let mock = { links: [{ id: "demo-chatgpt", title: "ChatGPT", url: "https://chatgpt.com/", category: "AI 工具", tags: ["对话"], description: "AI 对话入口。", favorite: true }] };
let seedLinks = mock.links;
try {
  mock = require("../../data/links");
  seedLinks = require("../../data/seed");
} catch (error) {
  // Keep built-in demo fallback when local miniprogram/data/ is excluded from Git.
}

// 网页版始终显示这批内置基础收藏；合并时云端同网址的条目优先，避免重复。
function mergeSeed(remoteItems) {
  const seen = {};
  remoteItems.forEach(function (item) {
    const key = String(item.url || item.id || "").toLowerCase();
    if (key) {
      seen[key] = true;
    }
  });
  const extra = seedLinks.filter(function (item) {
    return !seen[String(item.url || "").toLowerCase()];
  });
  return extra.concat(remoteItems);
}

const THEME_KEY = "sparkbox-mini.theme";

Page({
  data: {
    theme: "light",
    query: "",
    activeTag: "",
    activeCategory: "",
    tags: [],
    categories: [],
    groups: [],
    items: [],
    filtered: [],
    totalLinks: 0,
    totalNotes: 0,
    sourceLabel: "准备加载",
    loading: false,
    admin: false,
    privateCount: 0,
    feedDetail: "",
    sourceHint: "只显示云端公开收藏；私密收藏需要长按左上角图标输入口令，浏览器里未同步的本地收藏只在网页版可见。",
    statsTruncated: false
  },

  onLoad: function () {
    const stored = wx.getStorageSync(THEME_KEY);
    const theme = stored === "night" ? "night" : "light";
    this.setData({ theme: theme, admin: config.hasToken() });
    this.applyNavigation(theme);
    this.loadItems(false);
  },

  onPullDownRefresh: function () {
    this.loadItems(true);
  },

  onUnload: function () {
    if (this._searchTimer) {
      clearTimeout(this._searchTimer);
      this._searchTimer = null;
    }
    if (this._retryTimer) {
      clearTimeout(this._retryTimer);
      this._retryTimer = null;
    }
  },

  applyNavigation: function (theme) {
    wx.setNavigationBarColor({
      frontColor: theme === "night" ? "#ffffff" : "#000000",
      backgroundColor: theme === "night" ? "#0a0f14" : "#fbf7e7",
      animation: { duration: 200, timingFunc: "easeIn" }
    });
  },

  toggleTheme: function () {
    const theme = this.data.theme === "night" ? "light" : "night";
    wx.setStorageSync(THEME_KEY, theme);
    this.setData({ theme: theme });
    this.applyNavigation(theme);
  },

  loadItems: function (refresh) {
    const that = this;
    const useFallback = function (label) {
      that.applyItems(mock.links, label);
      if (refresh) {
        wx.stopPullDownRefresh();
      }
    };
    if (!config.useRemote || !config.baseUrl || config.baseUrl.indexOf("your-sparkbox.pages.dev") >= 0) {
      useFallback("本地演示数据（在 miniprogram/config.js 填写你的站点域名）");
      return;
    }
    if (this.data.loading) {
      return;
    }
    const admin = config.hasToken();
    let showedFallbackToast = false;
    this.setData({
      loading: true,
      sourceLabel: admin ? "正在加载全部收藏（含私密）…" : "正在加载公开收藏…"
    });
    wx.showLoading({ title: "加载收藏" });
    api
      .fetchFeed()
      .then(function (feed) {
        if (!feed.items.length) {
          useFallback("云端暂无内容 · 本地示例");
          return;
        }
        that.applyItems(
          mergeSeed(feed.items),
          admin ? "来自线上 API + 内置收藏 · 管理员视图" : "来自线上 API + 内置收藏",
          feed.stats
        );
      })
      .catch(function (error) {
        if (admin && error && error.statusCode === 401) {
          // 口令过期或被改过：先关闭 loading 再弹 toast（避免 hideLoading 覆盖同槽位 toast），退回公开视图重拉一次。
          config.setToken("");
          that.setData({ admin: false, privateCount: 0 });
          wx.hideLoading();
          showedFallbackToast = true;
          wx.showToast({ title: "口令无效，已退回公开视图", icon: "none" });
          that._retryTimer = setTimeout(function () {
            that._retryTimer = null;
            that.loadItems(refresh);
          }, 60);
          return;
        }
        useFallback("无法连接云端 · 本地示例");
      })
      .then(function () {
        if (!showedFallbackToast) {
          wx.hideLoading();
        }
        that.setData({ loading: false });
        if (refresh && !showedFallbackToast) {
          wx.stopPullDownRefresh();
        }
      });
  },

  applyItems: function (rawItems, label, stats) {
    const items = rawItems
      .map(function (item, index) {
        return prepare(item, index);
      })
      .filter(function (item) {
        return Boolean(item);
      });
    getApp().globalData.items = items;
    const tagMap = {};
    items.forEach(function (item) {
      item.tags.forEach(function (tag) {
        tagMap[tag] = true;
      });
    });
    const tags = Object.keys(tagMap).sort();
    // 分类按数量降序，数量相同保持首次出现顺序，方便先看内容最多的分类。
    const catCount = {};
    const catOrder = [];
    items.forEach(function (item) {
      if (catCount[item.category] === undefined) {
        catCount[item.category] = 0;
        catOrder.push(item.category);
      }
      catCount[item.category] += 1;
    });
    const categories = catOrder
      .map(function (name) {
        return { name: name, count: catCount[name] };
      })
      .sort(function (a, b) {
        return b.count - a.count || catOrder.indexOf(a.name) - catOrder.indexOf(b.name);
      });
    const totalLinks = items.filter(function (item) {
      return item.type === "link";
    }).length;
    const totalNotes = items.length - totalLinks;
    const privateCount = items.filter(function (item) {
      return item.isPrivate;
    }).length;
    const admin = config.hasToken();
    const feedDetail =
      totalLinks +
      " 条网站收藏 · " +
      totalNotes +
      " 条笔记" +
      (admin ? " · 其中私密 " + privateCount + " 条" : "");
    const sourceHint = admin
      ? "管理员视图：含私密收藏，只读。"
      : "只显示云端公开收藏；私密收藏需要长按左上角图标输入口令，浏览器里未同步的本地收藏只在网页版可见。";
    const that = this;
    this.setData(
      {
        items: items,
        tags: tags,
        categories: categories,
        totalLinks: totalLinks,
        totalNotes: totalNotes,
        privateCount: privateCount,
        feedDetail: feedDetail,
        sourceHint: sourceHint,
        statsTruncated: Boolean(stats && stats.truncated),
        sourceLabel: label,
        activeTag: tags.indexOf(this.data.activeTag) >= 0 ? this.data.activeTag : "",
        activeCategory:
          categories.some(function (entry) {
            return entry.name === that.data.activeCategory;
          })
            ? that.data.activeCategory
            : ""
      },
      function () {
        that.applyFilter();
      }
    );
  },

  applyFilter: function (overrides) {
    const patch = overrides || {};
    const rawQuery = patch.query !== undefined ? patch.query : this.data.query;
    const query = String(rawQuery || "").trim().toLowerCase();
    const activeTag = patch.activeTag !== undefined ? patch.activeTag : this.data.activeTag;
    const activeCategory = patch.activeCategory !== undefined ? patch.activeCategory : this.data.activeCategory;
    const filtered = this.data.items.filter(function (item) {
      if (activeCategory && item.category !== activeCategory) {
        return false;
      }
      if (activeTag && item.tags.indexOf(activeTag) < 0) {
        return false;
      }
      if (!query) {
        return true;
      }
      const haystack = item.searchText || [item.title, item.description, item.category, item.tags.join(" ")].join(" ").toLowerCase();
      return haystack.indexOf(query) >= 0;
    });
    // 结果按分类分组，组顺序沿用分类栏的顺序（数量降序）。
    const orderRank = {};
    this.data.categories.forEach(function (entry, idx) {
      orderRank[entry.name] = idx;
    });
    const bucket = {};
    const groups = [];
    filtered.forEach(function (item) {
      if (!bucket[item.category]) {
        bucket[item.category] = { name: item.category, count: 0, items: [] };
        groups.push(bucket[item.category]);
      }
      bucket[item.category].count += 1;
      bucket[item.category].items.push(item);
    });
    groups.sort(function (a, b) {
      const rankA = orderRank[a.name] !== undefined ? orderRank[a.name] : 999999;
      const rankB = orderRank[b.name] !== undefined ? orderRank[b.name] : 999999;
      return rankA - rankB;
    });
    const nextData = { filtered: filtered, groups: groups };
    if (patch.query !== undefined) nextData.query = patch.query;
    if (patch.activeTag !== undefined) nextData.activeTag = patch.activeTag;
    if (patch.activeCategory !== undefined) nextData.activeCategory = patch.activeCategory;
    this.setData(nextData);
  },

  hasFilter: function () {
    return Boolean(String(this.data.query || "").trim() || this.data.activeTag || this.data.activeCategory);
  },

  onCategoryTap: function (event) {
    const name = event.currentTarget.dataset.category || "";
    this.applyFilter({ activeCategory: name === this.data.activeCategory ? "" : name });
  },

  resetFilters: function () {
    if (this._searchTimer) {
      clearTimeout(this._searchTimer);
      this._searchTimer = null;
    }
    this.applyFilter({ query: "", activeTag: "", activeCategory: "" });
  },

  onSearch: function (event) {
    const value = (event && event.detail && event.detail.value) || "";
    const that = this;
    if (this._searchTimer) {
      clearTimeout(this._searchTimer);
    }
    this._searchTimer = setTimeout(function () {
      that._searchTimer = null;
      that.applyFilter({ query: value });
    }, 120);
  },

  clearSearch: function () {
    if (this._searchTimer) {
      clearTimeout(this._searchTimer);
      this._searchTimer = null;
    }
    this.applyFilter({ query: "" });
  },

  onTagTap: function (event) {
    const tag = event.currentTarget.dataset.tag || "";
    this.applyFilter({ activeTag: tag === this.data.activeTag ? "" : tag });
  },

  openDetail: function (event) {
    const id = event.currentTarget.dataset.id;
    if (!id) {
      return;
    }
    wx.navigateTo({ url: "/pages/detail/detail?id=" + encodeURIComponent(id) });
  },

  // 点“打开”：微信没有拉起系统浏览器的接口，走 pages/web/web 的网页视图（工具内可直接看，
  // 真机需要把域名加进业务域名白名单，否则页面会退回“复制链接”引导）。
  openWeb: function (event) {
    const dataset = event.currentTarget.dataset;
    const url = dataset.url;
    if (!url) {
      return;
    }
    const title = dataset.title || "";
    wx.navigateTo({
      url:
        "/pages/web/web?url=" +
        encodeURIComponent(url) +
        "&title=" +
        encodeURIComponent(title)
    });
  },

  copyLink: function (event) {
    const url = event.currentTarget.dataset.url;
    if (!url) {
      return;
    }
    wx.setClipboardData({
      data: url,
      success: function () {
        wx.showToast({ title: "链接已复制", icon: "none" });
      }
    });
  },

  // 长按左上角图标：输入或清除管理员口令（只读视图，不做写操作）。
  openAdminSheet: function () {
    const that = this;
    if (!config.hasToken()) {
      that.promptAdminToken();
      return;
    }
    wx.showActionSheet({
      itemList: ["重新输入口令", "退出管理员（只看公开）"],
      success: function (result) {
        if (result.tapIndex === 0) {
          that.promptAdminToken();
          return;
        }
        config.setToken("");
        that.setData({ admin: false, privateCount: 0 });
        wx.showToast({ title: "已退出管理员", icon: "none" });
        that.loadItems(false);
      }
    });
  },

  promptAdminToken: function () {
    const that = this;
    wx.showModal({
      title: "管理员口令",
      editable: true,
      placeholderText: "粘贴 ADMIN_TOKEN",
      confirmText: "保存",
      success: function (result) {
        if (!result.confirm) {
          return;
        }
        const token = String(result.content || "").trim();
        if (!token) {
          wx.showToast({ title: "口令为空", icon: "none" });
          return;
        }
        config.setToken(token);
        that.setData({ admin: true });
        wx.showToast({ title: "已切换管理员视图", icon: "none" });
        that.loadItems(false);
      }
    });
  },

  onShareAppMessage: function () {
    return {
      title: "SparkBox 收藏与笔记",
      path: "/pages/index/index"
    };
  }
});