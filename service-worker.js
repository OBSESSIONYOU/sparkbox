const STATIC_CACHE = "sparkbox-static-v2";
const PAGE_CACHE = "sparkbox-pages-v1";
const SW_VERSION = "sparkbox-sw-v2026-11-20-reading-flow";
const SHARE_DB_NAME = "sparkbox-mobile.v1";
const SHARE_STORE_NAME = "shareInbox";
const SHARE_PAYLOAD_TTL_MS = 30 * 60 * 1000;
const SHARE_IMAGE_MAX_BYTES = 4 * 1024 * 1024;
const SHARE_IMAGE_TYPES = ["image/png", "image/jpeg", "image/webp"];
const PRECACHE_URLS = [
  "/",
  "/offline.html",
  "/styles.css",
  "/collection-polish.css",
  "/ui-refresh.css",
  "/app.js",
  "/theme-boot.js",
  "/markdown.js",
  "/links-data.js",
  "/manifest.webmanifest",
  "/icon.svg",
  "/icon-192.png",
  "/icon-512.png",
  "/icon-maskable-512.png",
  "/src/main.js",
  "/src/core/runtime.js",
  "/src/core/bootstrap.js",
  "/src/core/lazy-loader.js",
  "/src/core/collection-entry.js",
  "/src/core/context-menu.js",
  "/src/core/search.js",
  "/src/core/collection-counts.js",
  "/src/core/preferences-sync.js",
  "/src/core/url-key.js",
  "/src/core/state.js",
  "/src/core/storage.js",
  "/src/core/dom.js",
  "/src/core/api-client.js",
  "/src/core/markdown.js",
  "/src/features/links.js",
  "/src/features/notes.js",
  "/src/features/admin.js"
];

self.addEventListener("install", function (event) {
  event.waitUntil(
    caches.open(STATIC_CACHE).then(function (cache) {
      return cache.addAll(PRECACHE_URLS);
    }).then(function () {
      return self.skipWaiting();
    })
  );
});

self.addEventListener("activate", function (event) {
  event.waitUntil(
    caches.keys().then(function (keys) {
      return Promise.all(keys.filter(function (key) {
        return key !== STATIC_CACHE && key !== PAGE_CACHE;
      }).map(function (key) {
        return caches.delete(key);
      }));
    }).then(function () {
      return self.clients.claim();
    }).then(function () {
      return self.clients.matchAll().then(function (clients) {
        clients.forEach(function (client) {
          client.postMessage({ type: "sw-updated", version: SW_VERSION });
        });
      });
    })
  );
});

function isBypassRequest(request) {
  var url = new URL(request.url);
  return request.method !== "GET" ||
    url.origin !== self.location.origin ||
    url.pathname.indexOf("/api/") === 0 ||
    url.pathname === "/service-worker.js" ||
    request.headers.has("Authorization");
}

function isNavigationRequest(request) {
  var accept = request.headers.get("accept") || "";
  return request.mode === "navigate" || accept.includes("text/html");
}

function canCacheResponse(response) {
  return Boolean(response && response.ok);
}

function isShareTargetRequest(request) {
  var url = new URL(request.url);
  return request.method === "POST" && url.origin === self.location.origin && url.pathname === "/share-target";
}

function openShareDatabase() {
  return new Promise(function (resolve, reject) {
    var request = indexedDB.open(SHARE_DB_NAME, 1);
    request.onupgradeneeded = function () {
      if (!request.result.objectStoreNames.contains(SHARE_STORE_NAME)) {
        request.result.createObjectStore(SHARE_STORE_NAME, { keyPath: "id" });
      }
    };
    request.onsuccess = function () {
      resolve(request.result);
    };
    request.onerror = function () {
      reject(request.error || new Error("share storage unavailable"));
    };
  });
}

function pruneSharePayloads(db, now) {
  return new Promise(function (resolve, reject) {
    var transaction = db.transaction(SHARE_STORE_NAME, "readwrite");
    var store = transaction.objectStore(SHARE_STORE_NAME);
    var cursorRequest = store.openCursor();
    cursorRequest.onsuccess = function () {
      var cursor = cursorRequest.result;
      if (!cursor) {
        return;
      }
      if (now - Number(cursor.value.createdAt) > SHARE_PAYLOAD_TTL_MS) {
        cursor.delete();
      }
      cursor.continue();
    };
    cursorRequest.onerror = function () {
      reject(cursorRequest.error || new Error("share cleanup failed"));
    };
    transaction.oncomplete = function () {
      resolve();
    };
    transaction.onerror = function () {
      reject(transaction.error || new Error("share cleanup failed"));
    };
  });
}

async function storeSharePayload(request) {
  var formData = await request.formData();
  var now = Date.now();
  var image = formData.get("image");
  var imagePayload = null;
  if (image && typeof image.type === "string" && image.size > 0) {
    if (!SHARE_IMAGE_TYPES.includes(image.type) || image.size > SHARE_IMAGE_MAX_BYTES) {
      throw new Error("image not supported");
    }
    imagePayload = {
      name: image.name || "shared-image",
      type: image.type,
      size: image.size,
      blob: image
    };
  }

  var db = await openShareDatabase();
  await pruneSharePayloads(db, now);
  await new Promise(function (resolve, reject) {
    var transaction = db.transaction(SHARE_STORE_NAME, "readwrite");
    transaction.objectStore(SHARE_STORE_NAME).put({
      id: "share-" + now + "-" + Math.random().toString(16).slice(2),
      createdAt: now,
      title: String(formData.get("title") || "").slice(0, 500),
      text: String(formData.get("text") || "").slice(0, 10000),
      url: String(formData.get("url") || "").slice(0, 4000),
      image: imagePayload
    });
    transaction.oncomplete = resolve;
    transaction.onerror = function () {
      reject(transaction.error || new Error("share storage failed"));
    };
  });
  db.close();
}

async function handleShareTarget(request) {
  try {
    await storeSharePayload(request);
    return Response.redirect("/?share=1", 303);
  } catch (error) {
    return Response.redirect("/?share-error=storage", 303);
  }
}

function networkFirstNavigation(request) {
  return fetch(request).then(function (response) {
    if (canCacheResponse(response)) {
      var copy = response.clone();
      caches.open(PAGE_CACHE).then(function (cache) {
        cache.put(request, copy);
      });
    }
    return response;
  }).catch(function () {
    return caches.match(request).then(function (cached) {
      return cached || caches.match("/offline.html");
    });
  });
}

function networkFirstStatic(request) {
  return fetch(request).then(function (response) {
    if (canCacheResponse(response)) {
      var copy = response.clone();
      caches.open(STATIC_CACHE).then(function (cache) {
        cache.put(request, copy);
      });
    }
    return response;
  }).catch(function () {
    return caches.match(request).then(function (cached) {
      return cached || Response.error();
    });
  });
}

self.addEventListener("fetch", function (event) {
  var request = event.request;
  if (isShareTargetRequest(request)) {
    event.respondWith(handleShareTarget(request));
    return;
  }
  if (isBypassRequest(request)) {
    event.respondWith(fetch(request));
    return;
  }

  event.respondWith(isNavigationRequest(request) ? networkFirstNavigation(request) : networkFirstStatic(request));
});
