const DEFAULT_SITE_ORIGIN = "https://your-sparkbox.pages.dev";
const PLACEHOLDER_HOST = "your-sparkbox.pages.dev";
const STORAGE_KEY = "siteOrigin";
const CAPTURE_PATH = "/offline";

function normalizeOrigin(value) {
  let parsed;
  try {
    parsed = new URL(String(value || "").trim());
  } catch {
    return "";
  }
  if ((parsed.protocol !== "https:" && parsed.protocol !== "http:") || parsed.username || parsed.password) {
    return "";
  }
  return parsed.origin;
}

function isPlaceholderOrigin(origin) {
  try {
    return new URL(origin).hostname.toLowerCase() === PLACEHOLDER_HOST;
  } catch {
    return true;
  }
}

async function resolveSiteOrigin() {
  try {
    const stored = await chrome.storage.local.get(STORAGE_KEY);
    const normalized = normalizeOrigin(stored?.[STORAGE_KEY]);
    if (normalized) return normalized;
  } catch {
    // Fall back to default origin if storage is unavailable.
  }
  return DEFAULT_SITE_ORIGIN;
}

chrome.runtime.onMessage.addListener((message, sender, respond) => {
  if (sender.url !== chrome.runtime.getURL("popup.html")) return;
  const { action, page, windowId } = message;

  if (action === "get-config") {
    resolveSiteOrigin().then(
      (siteOrigin) => respond({ status: 200, siteOrigin, configured: !isPlaceholderOrigin(siteOrigin) }),
      () => respond({ status: 500 })
    );
    return true;
  }

  if (action === "set-config") {
    const nextOrigin = normalizeOrigin(page?.origin);
    if (!nextOrigin || isPlaceholderOrigin(nextOrigin)) {
      respond({ status: 400 });
      return true;
    }
    chrome.storage.local.set({ [STORAGE_KEY]: nextOrigin }).then(
      () => respond({ status: 200, siteOrigin: nextOrigin, configured: true }),
      () => respond({ status: 500 })
    );
    return true;
  }

  if (action === "login") {
    resolveSiteOrigin().then((siteOrigin) => {
      if (isPlaceholderOrigin(siteOrigin)) return respond({ status: 412, unconfigured: true });
      return chrome.tabs.create({ url: siteOrigin + "/", windowId }).then(
        () => respond({ status: 200 }),
        () => respond({ status: 503 })
      );
    }, () => respond({ status: 503 }));
    return true;
  }

  if (action !== "categories" && action !== "save") return;
  resolveSiteOrigin().then((siteOrigin) => {
    if (isPlaceholderOrigin(siteOrigin)) return { status: 412, unconfigured: true };
    return runOnSparkBox(siteOrigin, action, page, windowId);
  }).then(respond, () => respond({ status: 503 }));
  return true;
});

async function runOnSparkBox(siteOrigin, action, page, windowId) {
  const capturePage = siteOrigin + CAPTURE_PATH;
  // The existing session cookie authenticates writes made from SparkBox's own origin.
  const tab = await chrome.tabs.create({ url: capturePage, active: false, windowId });
  try {
    await waitForPage(tab.id, capturePage);
    const [{ result }] = await chrome.scripting.executeScript({
      target: { tabId: tab.id },
      func: requestOnSparkBox,
      args: [siteOrigin, CAPTURE_PATH, action, page ?? null]
    });
    return result;
  } finally {
    await chrome.tabs.remove(tab.id).catch(() => {});
  }
}

function waitForPage(tabId, capturePage) {
  return new Promise((resolve, reject) => {
    const timer = setTimeout(() => finish(new Error("SparkBox did not load")), 12_000);

    function finish(error) {
      clearTimeout(timer);
      chrome.tabs.onUpdated.removeListener(onUpdated);
      chrome.tabs.onRemoved.removeListener(onRemoved);
      if (error) reject(error);
      else resolve();
    }

    function onUpdated(updatedId, change, tab) {
      if (updatedId === tabId && change.status === "complete" && tab.url === capturePage) finish();
    }

    function onRemoved(removedId) {
      if (removedId === tabId) finish(new Error("SparkBox tab was closed"));
    }

    chrome.tabs.onUpdated.addListener(onUpdated);
    chrome.tabs.onRemoved.addListener(onRemoved);
    // The page can finish before tabs.create resolves.
    chrome.tabs.get(tabId).then((tab) => {
      if (tab.status === "complete" && tab.url === capturePage) finish();
    }, finish);
  });
}

// Chrome serializes this function into a SparkBox tab's isolated world.
async function requestOnSparkBox(origin, path, action, page) {
  if (location.origin !== origin || location.pathname !== path) {
    throw new Error("SparkBox capture page changed");
  }

  const signal = AbortSignal.timeout(15_000);
  const request = (endpoint, options) => fetch(origin + endpoint, {
    mode: "same-origin",
    credentials: "same-origin",
    redirect: "error",
    cache: "no-store",
    signal,
    ...options
  });

  if (action === "save") {
    const response = await request("/api/links", {
      method: "POST",
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify({ url: page.url, title: page.title, category: page.category, visibility: "private" })
    });
    if (response.status === 409) {
      const conflict = await response.json().catch(() => ({}));
      return { status: 409, existingId: conflict.existingId };
    }
    if (response.status !== 201) return { status: response.status };
    return { status: 201, category: (await response.json()).link.category };
  }

  const categories = new Set(["未分类"]);
  let existingLink;
  try {
    const taxonomy = JSON.parse(localStorage.getItem("ai-links.taxonomy.v1"));
    if (Array.isArray(taxonomy?.categories)) taxonomy.categories.forEach(addCategory);
  } catch {
    // The site can still populate categories from cloud items.
  }

  const categoryEndpoint = page?.url
    ? `/api/categories?url=${encodeURIComponent(page.url)}`
    : "/api/categories";
  const fastResponse = await request(categoryEndpoint);
  if (fastResponse.status === 401) return { status: 401 };
  if (fastResponse.ok) {
    const data = await fastResponse.json();
    if (Array.isArray(data.categories)) data.categories.forEach(addCategory);
    if (data.existingLink?.id) existingLink = data.existingLink;
    return {
      status: 200,
      categories: [...categories].sort((a, b) => a.localeCompare(b, "zh-Hans-CN")),
      existingLink
    };
  }
  if (fastResponse.status !== 404 && fastResponse.status !== 405) {
    return { status: fastResponse.status };
  }

  const session = await request("/api/admin/session");
  if (!session.ok) return { status: session.status };
  if (!(await session.json()).authenticated) return { status: 401 };

  const listStatuses = await Promise.all(["links", "notes"].map(loadCategories));
  const errorStatus = listStatuses.find((status) => status !== 200);
  if (errorStatus) return { status: errorStatus };
  return { status: 200, categories: [...categories].sort((a, b) => a.localeCompare(b, "zh-Hans-CN")), existingLink };

  function addCategory(category) {
    if (typeof category === "string" && category.trim()) categories.add(category.trim());
  }

  async function loadCategories(resource) {
    const params = new URLSearchParams({ limit: "500" });
    while (true) {
      const response = await request(`/api/${resource}?${params}`);
      if (!response.ok) return response.status;
      const data = await response.json();
      for (const item of data[resource]) {
        addCategory(item.category);
        if (resource === "links" && item.url === page?.url) {
          existingLink = { id: item.id, category: item.category };
        }
      }
      if (!data.pagination?.hasMore) return 200;
      const cursor = data.pagination.nextCursor;
      if (!cursor || cursor === params.get("cursor")) throw new Error("Invalid SparkBox category cursor");
      params.set("cursor", cursor);
    }
  }
}
