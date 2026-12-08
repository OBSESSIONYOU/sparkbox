import test from "node:test";
import assert from "node:assert/strict";
import { createRequire } from "node:module";

const require = createRequire(import.meta.url);

function withMockWx(handler, fn) {
  const previousWx = globalThis.wx;
  const storage = new Map();
  globalThis.wx = {
    getStorageSync(key) {
      return storage.get(key) || "";
    },
    setStorageSync(key, value) {
      storage.set(key, value);
    },
    removeStorageSync(key) {
      storage.delete(key);
    },
    request(options) {
      Promise.resolve()
        .then(() => handler(options))
        .then(
          (response) => options.success && options.success(response),
          (error) => options.fail && options.fail(error)
        );
    }
  };

  delete require.cache[require.resolve("../miniprogram/config.js")];
  delete require.cache[require.resolve("../miniprogram/utils/api.js")];
  const api = require("../miniprogram/utils/api.js");

  return Promise.resolve()
    .then(() => fn(api, storage))
    .finally(() => {
      if (previousWx === undefined) delete globalThis.wx;
      else globalThis.wx = previousWx;
    });
}

test("miniprogram fetchAll prefers nextCursor over deprecated offset pagination", async () => {
  const requestedUrls = [];
  await withMockWx(
    ({ url }) => {
      requestedUrls.push(url);
      const parsed = new URL(url);
      const cursor = parsed.searchParams.get("cursor");
      if (!cursor) {
        return {
          statusCode: 200,
          data: {
            links: [{ id: "link-1" }],
            pagination: { hasMore: true, nextCursor: "cur-page-2", nextOffset: 100 }
          }
        };
      }
      assert.equal(cursor, "cur-page-2");
      assert.equal(parsed.searchParams.has("offset"), false);
      return {
        statusCode: 200,
        data: {
          links: [{ id: "link-2" }],
          pagination: { hasMore: false, nextCursor: null, nextOffset: null }
        }
      };
    },
    async (api) => {
      const result = await api.fetchAll("/api/links", "links");
      assert.deepEqual(result.items.map((item) => item.id), ["link-1", "link-2"]);
      assert.equal(result.pages, 2);
      assert.equal(result.truncated, false);
      assert.equal(requestedUrls.length, 2);
      assert.match(requestedUrls[1], /[?&]cursor=cur-page-2\b/);
      assert.doesNotMatch(requestedUrls[1], /[?&]offset=/);
    }
  );
});

test("miniprogram fetchAll falls back to nextOffset for legacy payloads and stops on stuck cursors", async () => {
  let calls = 0;
  await withMockWx(
    ({ url }) => {
      calls += 1;
      const parsed = new URL(url);
      if (calls === 1) {
        return {
          statusCode: 200,
          data: {
            notes: [{ id: "note-1" }],
            pagination: { hasMore: true, nextOffset: 1 }
          }
        };
      }
      assert.equal(parsed.searchParams.get("offset"), "1");
      return {
        statusCode: 200,
        data: {
          notes: [{ id: "note-2" }],
          pagination: { hasMore: false }
        }
      };
    },
    async (api) => {
      const legacy = await api.fetchAll("/api/notes", "notes");
      assert.deepEqual(legacy.items.map((item) => item.id), ["note-1", "note-2"]);
    }
  );

  await withMockWx(
    () => ({
      statusCode: 200,
      data: {
        links: [{ id: "dup" }],
        pagination: { hasMore: true, nextCursor: "same-cursor" }
      }
    }),
    async (api) => {
      const stuck = await api.fetchAll("/api/links", "links");
      assert.equal(stuck.pages, 2);
      assert.equal(stuck.truncated, false);
    }
  );
});

test("miniprogram index page preserves 401 fallback toast, avoids anonymous 401 loops, and debounces search into single setData", async () => {
  const previousWx = globalThis.wx;
  const previousPage = globalThis.Page;
  const previousGetApp = globalThis.getApp;
  const events = [];
  const storage = new Map([["sparkbox-mini.admin-token", "expired-token"]]);
  let capturedPageDef = null;
  let requestRound = 0;

  globalThis.getApp = () => ({ globalData: {} });
  globalThis.Page = (def) => {
    capturedPageDef = def;
  };
  globalThis.wx = {
    getStorageSync: (key) => storage.get(key) || "",
    setStorageSync: (key, value) => storage.set(key, value),
    removeStorageSync: (key) => storage.delete(key),
    setNavigationBarColor: () => {},
    showLoading: () => events.push("showLoading"),
    hideLoading: () => events.push("hideLoading"),
    showToast: ({ title }) => events.push(`showToast:${title}`),
    stopPullDownRefresh: () => events.push("stopPullDownRefresh"),
    request(options) {
      requestRound += 1;
      Promise.resolve().then(() => {
        // First 2 requests (links + notes) fail with 401; retry also returns 401 to prove anonymous 401 does NOT loop!
        options.success({ statusCode: 401, data: { error: "Unauthorized" } });
      });
    }
  };

  try {
    for (const rel of [
      "../miniprogram/config.js",
      "../miniprogram/utils/api.js",
      "../miniprogram/utils/format.js",
      "../miniprogram/pages/index/index.js"
    ]) {
      delete require.cache[require.resolve(rel)];
    }
    const miniConfig = require("../miniprogram/config.js");
    miniConfig.baseUrl = "https://sparkbox.example.test";
    require("../miniprogram/pages/index/index.js");

    let setDataCalls = 0;
    const instance = Object.assign({}, capturedPageDef, {
      data: JSON.parse(JSON.stringify(capturedPageDef.data)),
      setData(patch, cb) {
        setDataCalls += 1;
        Object.assign(this.data, patch);
        if (cb) cb();
      }
    });

    instance.onLoad();
    await new Promise((resolve) => setTimeout(resolve, 140));

    // hideLoading must happen BEFORE showToast on the 401 round, and anonymous 401 must fall back to local mock instead of looping!
    const toastIdx = events.indexOf("showToast:口令无效，已退回公开视图");
    const firstHideIdx = events.indexOf("hideLoading");
    assert.equal(toastIdx > firstHideIdx && firstHideIdx >= 0, true, `unexpected HUD order: ${events.join(", ")}`);
    assert.equal(requestRound <= 4, true, `expected single retry (<=4 requests), got ${requestRound}`);
    assert.equal(instance.data.items.length > 0, true);

    // Rapid search keystrokes debounce into a single setData call
    const beforeSearchSetData = setDataCalls;
    instance.onSearch({ detail: { value: "c" } });
    instance.onSearch({ detail: { value: "ch" } });
    instance.onSearch({ detail: { value: "chat" } });
    assert.equal(setDataCalls, beforeSearchSetData);
    await new Promise((resolve) => setTimeout(resolve, 150));
    assert.equal(setDataCalls, beforeSearchSetData + 1);
    assert.equal(instance.data.query, "chat");
    instance.onUnload();
  } finally {
    if (previousWx === undefined) delete globalThis.wx;
    else globalThis.wx = previousWx;
    if (previousPage === undefined) delete globalThis.Page;
    else globalThis.Page = previousPage;
    if (previousGetApp === undefined) delete globalThis.getApp;
    else globalThis.getApp = previousGetApp;
  }
});
