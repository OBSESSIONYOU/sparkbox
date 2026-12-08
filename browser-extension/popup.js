const byId = (id) => document.getElementById(id);
const form = byId("capture");
const category = byId("category");
const customCategory = byId("custom-category");
const save = byId("save");
const retry = byId("retry");
const login = byId("login");
const status = byId("status");
const siteSettings = byId("site-settings");
const siteForm = byId("site-form");
const siteOriginInput = byId("site-origin");
let existingLink;

const [tab] = await chrome.tabs.query({ active: true, currentWindow: true });
const page = getPage(tab);

siteForm.addEventListener("submit", saveSiteOrigin);
const config = await request("get-config");
if (config.status === 200 && config.configured) {
  siteOriginInput.value = config.siteOrigin;
}

if (page) {
  byId("page-title").textContent = page.title;
  byId("page-host").textContent = new URL(page.url).host;
  byId("preview").hidden = false;
  category.addEventListener("change", () => {
    syncCategory();
    if (category.value === "new") customCategory.focus();
  });
  customCategory.addEventListener("input", syncCategory);
  form.addEventListener("submit", savePage);
  retry.addEventListener("click", loadCategories);
  login.addEventListener("click", async () => {
    const res = await request("login");
    if (res.status === 412) {
      promptSiteConfig();
      return;
    }
    if (res.status !== 200) setStatus("无法打开 SparkBox，请重试。", true);
  });
  await loadCategories();
} else {
  if (config.status === 200 && !config.configured) {
    siteSettings.open = true;
  }
  setStatus("请在普通网页中使用收藏按钮。", true);
}

function getPage(source) {
  let url;
  try {
    url = new URL(source?.url);
  } catch {
    return null;
  }
  if (!["http:", "https:"].includes(url.protocol) || url.username || url.password || url.href.length > 8192) return null;
  return { url: url.href, title: (source.title || "").trim().slice(0, 120) || url.hostname };
}

async function request(action, payload) {
  for (let attempt = 0; attempt < 2; attempt += 1) {
    try {
      const response = await chrome.runtime.sendMessage({ action, page: payload, windowId: tab?.windowId });
      if (response) return response;
    } catch {
      if (action === "save") return { status: 503 };
    }
    if (attempt === 0 && action !== "save") {
      await new Promise((resolve) => setTimeout(resolve, 80));
    }
  }
  return { status: 503 };
}

function setStatus(text, error = false) {
  status.textContent = text;
  status.toggleAttribute("data-error", error);
}

function promptSiteConfig() {
  form.hidden = true;
  retry.hidden = true;
  login.hidden = true;
  siteSettings.open = true;
  setStatus("请先填写你自己部署的 SparkBox 网址（例如 https://xxx.pages.dev）。", true);
  siteOriginInput.focus();
}

async function saveSiteOrigin(event) {
  event.preventDefault();
  let parsed;
  try {
    parsed = new URL(siteOriginInput.value.trim());
  } catch {
    setStatus("请输入以 https:// 开头的有效站点地址。", true);
    return;
  }
  if ((parsed.protocol !== "https:" && parsed.protocol !== "http:") || parsed.username || parsed.password) {
    setStatus("站点地址必须使用 http 或 https 协议。", true);
    return;
  }
  const originPattern = `${parsed.origin}/*`;
  if (chrome.permissions?.request && !parsed.hostname.endsWith(".pages.dev")) {
    try {
      const granted = await chrome.permissions.request({ origins: [originPattern] });
      if (!granted) {
        setStatus("需要授予该域名的访问权限后才能同步分类与保存。", true);
        return;
      }
    } catch {
      // Host permission may already be declared statically.
    }
  }
  const saved = await request("set-config", { origin: parsed.origin });
  if (saved.status !== 200) {
    setStatus("保存站点地址失败，请检查网址格式。", true);
    return;
  }
  siteOriginInput.value = saved.siteOrigin;
  siteSettings.open = false;
  if (page) {
    await loadCategories();
  } else {
    setStatus(`已保存站点：${saved.siteOrigin}`);
  }
}

function requireLogin() {
  form.hidden = true;
  login.hidden = false;
  setStatus("请先登录 SparkBox 管理员模式。", true);
  login.focus();
}

async function loadCategories() {
  retry.hidden = true;
  login.hidden = true;
  setStatus("正在读取分类…");
  const result = await request("categories", { url: page.url });
  if (result.status === 412) {
    promptSiteConfig();
    return;
  }
  if (result.status === 401) {
    requireLogin();
    return;
  }
  if (result.status !== 200) {
    setStatus("无法读取分类，请检查网络或站点设置后重试。", true);
    retry.hidden = false;
    retry.focus();
    return;
  }

  existingLink = result.existingLink;
  category.replaceChildren(new Option("选择分类", ""));
  for (const name of result.categories) category.add(new Option(name, `category:${name}`));
  category.add(new Option("新分类…", "new"));
  form.hidden = false;
  syncCategory();
  category.focus();
}

function selectedCategory() {
  return category.value === "new" ? customCategory.value.trim().replace(/\s+/g, " ") : category.value.slice("category:".length);
}

function syncCategory() {
  const isNew = category.value === "new";
  const selected = selectedCategory();
  const reserved = isNew && ["全部", "__new__"].includes(selected);
  byId("new-category").hidden = !isNew;
  customCategory.required = isNew;
  customCategory.setCustomValidity(reserved ? "请使用其他分类名称。" : "");
  save.disabled = !selected || reserved;
  setStatus(reserved ? "请使用其他分类名称。" : "", reserved);
}

async function savePage(event) {
  event.preventDefault();
  const selected = selectedCategory();
  if (!selected || save.disabled) return;
  category.disabled = customCategory.disabled = save.disabled = true;
  setStatus("正在保存…");
  const result = await request("save", { ...page, category: selected });
  if (result.status === 201 || result.status === 409) {
    form.hidden = true;
    if (result.status === 201) {
      setStatus(`已保存到「${result.category}」。`);
    } else if (existingLink?.category && existingLink.id === result.existingId) {
      setStatus(`已收藏在「${existingLink.category}」。`);
    } else {
      setStatus("这个网址已经收藏过了。");
    }
  } else if (result.status === 401) {
    requireLogin();
  } else if (result.status === 412) {
    promptSiteConfig();
  } else {
    category.disabled = customCategory.disabled = save.disabled = false;
    setStatus("未能确认保存，请检查网络后重试。", true);
    save.focus();
  }
}
