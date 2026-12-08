import { getRuntime } from "../core/runtime.js";

const runtime = getRuntime();

const {
  adminHeaders,
  confirmActionDialog,
  copyText,
  ensureRemoteComplete,
  requestJson,
  showToast,
  state
} = runtime;

  async function runDeadLinkCheck() {
    await ensureRemoteComplete();
    var links = state.links.filter(function (item) {
      return item.source === "remote" && item.url && item.type !== "note";
    });
    if (!links.length) {
      showToast("没有可检测的云端收藏。");
      return;
    }
    var confirmed = await confirmActionDialog({
      title: "检测失效链接",
      message: "将逐个检测 " + links.length + " 个云端收藏是否可访问（可能需要一两分钟，取决于网站响应速度）。",
      confirmText: "开始检测"
    });
    if (!confirmed) {
      return;
    }

    var dead = [];
    var batchSize = 20;
    for (var offset = 0; offset < links.length; offset += batchSize) {
      var batch = links.slice(offset, offset + batchSize);
      showToast("正在检测 " + Math.min(offset + batchSize, links.length) + "/" + links.length + "…", 2200);
      try {
        var body = await requestJson("/api/check-links", {
          method: "POST",
          headers: adminHeaders(),
          body: JSON.stringify({ urls: batch.map(function (link) { return link.url; }) })
        });
        (Array.isArray(body.results) ? body.results : []).forEach(function (result) {
          if (!result.ok) {
            var match = batch.find(function (link) { return link.url === result.url; });
            dead.push({ title: match ? match.title : result.url, url: result.url, status: result.status });
          }
        });
      } catch (error) {
        showToast("检测中断：" + (error.message || "请求失败"), 4200);
        return;
      }
    }

    if (!dead.length) {
      showToast("检测完成，" + links.length + " 个收藏全部可正常访问 🎉", 4200);
      return;
    }
    var copyConfirmed = await confirmActionDialog({
      title: "发现 " + dead.length + " 个可能失效的收藏",
      message: "状态 0 表示完全无法连接；403/429 可能只是反爬，不一定是失效。可复制清单后逐个确认处理。",
      details: dead.slice(0, 12).map(function (item) {
        return { label: item.title, value: (item.status || "无法连接") + " · " + item.url };
      }),
      confirmText: "复制清单",
      cancelText: "关闭"
    });
    if (copyConfirmed) {
      copyText(
        dead
          .map(function (item) {
            return item.title + " [" + (item.status || "无法连接") + "] " + item.url;
          })
          .join("\n")
      );
    }
  }

export { runDeadLinkCheck };
