// 将 baseUrl 改成你自己部署的 SparkBox Cloudflare Pages 域名即可读取线上收藏。
// 未修改默认占位域名或将 useRemote 设为 false 时，会自动使用内置演示数据，开箱即可预览。
const TOKEN_KEY = "sparkbox-mini.admin-token";

module.exports = {
  useRemote: true,
  baseUrl: "https://your-sparkbox.pages.dev",
  tokenKey: TOKEN_KEY,
  // 管理员口令只保存在本机 Storage，不写入代码也不上传仓库。
  getToken: function () {
    try {
      return String(wx.getStorageSync(TOKEN_KEY) || "").trim();
    } catch (error) {
      return "";
    }
  },
  setToken: function (token) {
    const value = String(token || "").trim();
    if (value) {
      wx.setStorageSync(TOKEN_KEY, value);
    } else {
      wx.removeStorageSync(TOKEN_KEY);
    }
    return value;
  },
  hasToken: function () {
    return Boolean(this.getToken());
  }
};
