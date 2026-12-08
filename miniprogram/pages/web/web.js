const THEME_KEY = "sparkbox-mini.theme";

Page({
  data: {
    theme: "light",
    mode: "guide",
    url: "",
    title: "",
    host: "",
    navTitle: "打开链接"
  },

  onLoad: function (options) {
    const stored = wx.getStorageSync(THEME_KEY);
    const theme = stored === "night" ? "night" : "light";
    wx.setNavigationBarColor({
      frontColor: theme === "night" ? "#ffffff" : "#000000",
      backgroundColor: theme === "night" ? "#0a0f14" : "#fbf7e7"
    });

    const rawUrl = options && options.url ? decodeURIComponent(options.url) : "";
    const rawTitle = options && options.title ? decodeURIComponent(options.title) : "";
    let host = "";
    if (rawUrl) {
      const match = rawUrl.match(/^https?:\/\/([^/?#]+)/i);
      host = match ? match[1] : "";
    }
    if (rawTitle) {
      wx.setNavigationBarTitle({ title: rawTitle.slice(0, 20) });
    }
    this.setData({
      theme: theme,
      url: rawUrl,
      title: rawTitle,
      host: host
    });
  },

  // 小程序里没有拉起系统浏览器的接口，能“点了就看到网页”的路径是用 web-view；
  // 真机要求该域名在小程序后台的「业务域名」白名单里，开发者工具关闭域名校验即可预览。
  openWebView: function () {
    if (!this.data.url) {
      return;
    }
    this.setData({ mode: "web" });
  },

  onWebError: function () {
    this.setData({ mode: "guide" });
    wx.showToast({ title: "网页视图加载失败，先复制链接", icon: "none" });
  },

  copyLink: function () {
    const url = this.data.url;
    if (!url) {
      return;
    }
    wx.setClipboardData({
      data: url,
      success: function () {
        wx.showToast({ title: "已复制，去浏览器粘贴", icon: "none" });
      }
    });
  },

  back: function () {
    const pages = getCurrentPages();
    if (pages.length > 1) {
      wx.navigateBack({ delta: 1 });
    } else {
      wx.reLaunch({ url: "/pages/index/index" });
    }
  },

  onShareAppMessage: function () {
    return {
      title: this.data.title || "SparkBox 收藏",
      path: "/pages/index/index"
    };
  }
});
