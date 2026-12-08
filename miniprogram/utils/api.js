const config = require("../config");

// 公开请求与管理员请求共用一条通道：有口令就带上，没有就是只看公开内容。
function request(path) {
  return new Promise(function (resolve, reject) {
    const token = typeof config.getToken === "function" ? config.getToken() : "";
    const header = {};
    if (token) {
      header.Authorization = "Bearer " + token;
    }
    wx.request({
      url: config.baseUrl + path,
      method: "GET",
      header: header,
      timeout: 12000,
      success: function (response) {
        if (response.statusCode >= 200 && response.statusCode < 300) {
          resolve(response);
          return;
        }
        const error = new Error("HTTP " + response.statusCode);
        error.statusCode = response.statusCode;
        reject(error);
      },
      fail: function (error) {
        reject(error);
      }
    });
  });
}

function pickArray(response, key) {
  const data = response && response.data;
  if (!data) {
    return [];
  }
  if (Array.isArray(data[key])) {
    return data[key];
  }
  // 部分接口直接返回数组。
  return Array.isArray(data) ? data : [];
}

const PAGE_LIMIT = 100;
const MAX_PAGES = 10;

// 单页拉取：优先使用 pagination.nextCursor 游标分页，兼容旧响应的 nextOffset。
function fetchPage(path, key, state) {
  const pageState = state || { cursor: "", offset: 0 };
  const separator = path.indexOf("?") >= 0 ? "&" : "?";
  let url = path + separator + "limit=" + PAGE_LIMIT;
  if (pageState.cursor) {
    url += "&cursor=" + encodeURIComponent(pageState.cursor);
  } else if (pageState.offset) {
    url += "&offset=" + pageState.offset;
  }
  return request(url).then(function (response) {
    const data = (response && response.data) || {};
    const items = pickArray(response, key);
    const pagination = data.pagination || {};
    const nextCursor =
      typeof pagination.nextCursor === "string" && pagination.nextCursor ? pagination.nextCursor : "";
    const cursorStuck = Boolean(nextCursor && nextCursor === pageState.cursor);
    const hasMore = Boolean(pagination.hasMore) && !cursorStuck;
    const nextOffset =
      typeof pagination.nextOffset === "number"
        ? pagination.nextOffset
        : (pageState.offset || 0) + items.length;
    return {
      items: items,
      hasMore: hasMore,
      nextState: nextCursor
        ? { cursor: nextCursor, offset: 0 }
        : { cursor: "", offset: nextOffset }
    };
  });
}

// 分页拉全：优先按游标翻到底，最多拉取 MAX_PAGES 页防止无界请求。
function fetchAll(path, key) {
  const collected = [];
  let pages = 0;
  function step(state) {
    if (pages >= MAX_PAGES) {
      return Promise.resolve({ items: collected, pages: pages, truncated: true });
    }
    return fetchPage(path, key, state).then(function (page) {
      pages += 1;
      page.items.forEach(function (item) {
        collected.push(item);
      });
      if (!page.hasMore || !page.items.length) {
        return { items: collected, pages: pages, truncated: false };
      }
      return step(page.nextState);
    });
  }
  return step({ cursor: "", offset: 0 });
}

function fetchFeed() {
  return Promise.all([fetchAll("/api/links", "links"), fetchAll("/api/notes", "notes")]).then(
    function (results) {
      const links = results[0].items;
      const notes = results[1].items;
      return {
        links: links,
        notes: notes,
        items: links.concat(notes),
        stats: {
          pages: results[0].pages + results[1].pages,
          truncated: Boolean(results[0].truncated || results[1].truncated),
          linkCount: links.length,
          noteCount: notes.length
        }
      };
    }
  );
}

module.exports = { request: request, fetchFeed: fetchFeed, fetchAll: fetchAll };
