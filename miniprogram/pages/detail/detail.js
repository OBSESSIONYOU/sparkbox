const mock = require("../../data/links");
const { prepare } = require("../../utils/format");

const THEME_KEY = "sparkbox-mini.theme";

Page({
  data: {
    theme: "light",
    item: null
  },

  onLoad: function (options) {
    const stored = wx.getStorageSync(THEME_KEY);
    const theme = stored === "night" ? "night" : "light";
    wx.setNavigationBarColor({
      frontColor: theme === "night" ? "#ffffff" : "#000000",
      backgroundColor: theme === "night" ? "#0a0f14" : "#fbf7e7"
    });

    const id = options && options.id ? decodeURIComponent(options.id) : "";
    const loaded = getApp().globalData.items || [];
    let item = null;
    for (let index = 0; index < loaded.length; index += 1) {
      if (loaded[index].id === id) {
        item = loaded[index];
        break;
      }
    }
    if (!item) {
      for (let index = 0; index < mock.links.length; index += 1) {
        if (mock.links[index].id === id) {
          item = prepare(mock.links[index], index);
          break;
        }
      }
    }
    if (!item) {
      wx.showToast({ title: "内容不存在", icon: "none" });
    }
    this.setData({ theme: theme, item: item });
  },

  openWeb: function () {
    const item = this.data.item;
    if (!item || !item.url) {
      return;
    }
    wx.navigateTo({
      url:
        "/pages/web/web?url=" +
        encodeURIComponent(item.url) +
        "&title=" +
        encodeURIComponent(item.title || "")
    });
  },

  copyLink: function () {
    const item = this.data.item;
    if (!item || !item.url) {
      return;
    }
    wx.setClipboardData({
      data: item.url,
      success: function () {
        wx.showToast({ title: "链接已复制", icon: "none" });
      }
    });
  },

  goHome: function () {
    const pages = getCurrentPages();
    if (pages.length > 1) {
      wx.navigateBack({ delta: 1 });
    } else {
      wx.reLaunch({ url: "/pages/index/index" });
    }
  },

  onShareAppMessage: function () {
    const item = this.data.item;
    return {
      title: item ? item.title : "SparkBox",
      path: "/pages/index/index"
    };
  }
});
