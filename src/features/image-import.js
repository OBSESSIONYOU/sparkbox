import { getRuntime } from "../core/runtime.js";

const runtime = getRuntime();

const {
  NEW_CATEGORY_VALUE,
  SESSION_ADMIN_MARKER,
  SMART_IMAGE_IMPORT_TIMEOUT_MS,
  SMART_IMAGE_MAX_EDGE,
  SMART_IMAGE_QUALITY,
  UNCATEGORIZED,
  VISIBILITY_PRIVATE,
  adminHeaders,
  appendOption,
  clearSharePayload,
  closeModal,
  elements,
  establishAdminSession,
  fillProviderSettings,
  getAllItems,
  getFriendlyErrorMessage,
  getHostname,
  getPlaceholderText,
  getSelectedCategory,
  isAdminAuthError,
  isValidUrl,
  normalizeLink,
  normalizeName,
  normalizeProviderSettings,
  normalizeUseCase,
  normalizeVisibility,
  openModal,
  promptForAdminRetry,
  render,
  requestJson,
  saveAdminToken,
  saveProviderSettings,
  saveRemoteLink,
  setCategoryControl,
  showToast,
  state,
  unique
} = runtime;

  function openSmartDialog(mode) {
    var initialMode = typeof mode === "string" ? mode : "url";
    state.smartDraft = null;
    state.sharedTitle = "";
    resetSmartImageImport();
    elements.smartAnalyzeForm.reset();
    elements.smartPreviewForm.reset();
    elements.smartPreviewForm.hidden = true;
    setSmartStatus("", "");
    setCategoryControl(elements.smartCategorySelect, elements.smartCategoryCustomInput, "");
    elements.adminTokenInput.value = state.adminToken === SESSION_ADMIN_MARKER ? "" : state.adminToken;
    if (elements.rememberAdminDevice) {
      elements.rememberAdminDevice.checked = false;
    }
    fillProviderSettings();
    setSmartImageMode(initialMode);
    openModal(elements.smartDialog);
    if (state.smartImageMode === "image") {
      elements.smartImagePasteZone.focus();
    } else {
      elements.smartUrlInput.focus();
    }
  }

  function closeSmartDialog() {
    var sharePayloadId = state.sharePayloadId;
    state.sharePayloadId = "";
    state.sharedTitle = "";
    resetSmartImagePreview();
    closeModal(elements.smartDialog);
    void clearSharePayload(sharePayloadId);
  }

  function setSmartImageMode(mode) {
    var imageMode = mode === "image";
    state.smartImageMode = imageMode ? "image" : "url";
    elements.smartUrlModeButton.classList.toggle("is-active", !imageMode);
    elements.smartImageModeButton.classList.toggle("is-active", imageMode);
    elements.smartUrlModeButton.setAttribute("aria-selected", imageMode ? "false" : "true");
    elements.smartImageModeButton.setAttribute("aria-selected", imageMode ? "true" : "false");
    elements.smartUrlPanel.hidden = imageMode;
    elements.smartImageForm.hidden = !imageMode;
    elements.smartUrlInput.required = !imageMode;
    elements.smartPreviewForm.hidden = true;
    if (!imageMode) {
      elements.smartImageCandidates.hidden = true;
    } else {
      renderSmartImageCandidates();
    }
    setSmartStatus("", "");
  }

  function resetSmartImageImport() {
    state.smartImageCandidates = [];
    state.smartImageFile = null;
    if (elements.smartImageInput) {
      elements.smartImageInput.value = "";
    }
    resetSmartImagePreview();
    renderSmartImageCandidates();
  }

  function resetSmartImagePreview() {
    state.smartImageFile = null;
    if (state.smartImagePreviewUrl) {
      URL.revokeObjectURL(state.smartImagePreviewUrl);
      state.smartImagePreviewUrl = "";
    }
    if (elements.smartImagePreview) {
      elements.smartImagePreview.hidden = true;
    }
    if (elements.smartImagePreviewImg) {
      elements.smartImagePreviewImg.onload = null;
      elements.smartImagePreviewImg.onerror = null;
      elements.smartImagePreviewImg.hidden = true;
      elements.smartImagePreviewImg.removeAttribute("src");
      elements.smartImagePreviewImg.alt = "";
    }
    if (elements.smartImagePreviewName) {
      elements.smartImagePreviewName.textContent = "已选择截图";
    }
    if (elements.smartImagePreviewInfo) {
      elements.smartImagePreviewInfo.textContent = "正在加载预览...";
    }
  }

  function getProviderSettingsFromForm() {
    return normalizeProviderSettings({
      baseUrl: elements.providerBaseUrlInput.value,
      model: elements.providerModelInput.value,
      mode: elements.providerModeInput.value,
      apiKey: elements.providerApiKeyInput.value,
      rememberApiKey: elements.rememberProviderApiKey && elements.rememberProviderApiKey.checked
    });
  }

  function getProviderPayload(settings) {
    var payload = {};
    if (settings.baseUrl) {
      payload.baseUrl = settings.baseUrl;
    }
    if (settings.model) {
      payload.model = settings.model;
    }
    if (settings.mode && settings.mode !== "auto") {
      payload.mode = settings.mode;
    }
    if (settings.apiKey) {
      payload.apiKey = settings.apiKey;
    }
    return payload;
  }

  async function handleSmartAnalyze(event) {
    event.preventDefault();

    if (elements.smartAnalyzeButton.disabled) {
      return;
    }

    var token = elements.adminTokenInput.value.trim();
    var sessionToken = state.adminToken === SESSION_ADMIN_MARKER ? "" : state.adminToken;
    var hasSession = state.adminToken === SESSION_ADMIN_MARKER;
    var url = elements.smartUrlInput.value.trim();
    if (!token && !sessionToken && !hasSession) {
      setSmartStatus("请输入管理员口令。", "error");
      elements.adminTokenInput.focus();
      return;
    }

    if (!isValidUrl(url)) {
      setSmartStatus("网址格式不正确。", "error");
      elements.smartUrlInput.focus();
      return;
    }

    var providerSettings = getProviderSettingsFromForm();
    if (providerSettings.baseUrl && !isValidUrl(providerSettings.baseUrl)) {
      setSmartStatus("中转站地址格式不正确，应类似 https://example.com/v1。", "error");
      elements.providerBaseUrlInput.focus();
      return;
    }

    if (token) {
      saveAdminToken(token);
      state.adminAuthenticated = true;
      await establishAdminSession(token, elements.rememberAdminDevice && elements.rememberAdminDevice.checked);
    }
    saveProviderSettings(providerSettings);
    setSmartBusy("正在识别网站");
    elements.smartPreviewForm.hidden = true;

    try {
      var requestBody = { url: url };
      var provider = getProviderPayload(providerSettings);
      if (Object.keys(provider).length) {
        requestBody.provider = provider;
      }

      var body = await requestJson("/api/analyze", {
        method: "POST",
        headers: adminHeaders(),
        body: JSON.stringify(requestBody)
      });
      state.smartDraft = normalizeLink(Object.assign({}, body.draft, { source: "remote" }));
      fillSmartPreview(state.smartDraft);
      if (state.sharedTitle) {
        elements.smartPreviewForm.elements.title.value = state.sharedTitle;
      }
      elements.smartPreviewForm.hidden = false;
      setSmartStatus("识别完成，可以调整后保存。", "success");
      elements.smartPreviewForm.elements.title.focus();
    } catch (error) {
      setSmartStatus(error.message || "识别失败。", "error");
    } finally {
      setSmartBusy("");
      render();
    }
  }

  function handleSmartImageFileChange() {
    var file = elements.smartImageInput.files && elements.smartImageInput.files[0];
    setSmartImageFile(file, "selected");
  }

  async function setSmartImageFile(file, source) {
    if (!file) {
      return false;
    }

    if (!/^image\/(png|jpeg|webp)$/i.test(file.type || "")) {
      setSmartStatus("图片格式不支持，请上传 PNG、JPG 或 WebP。", "error");
      return false;
    }

    resetSmartImagePreview();
    state.smartImageFile = null;
    state.smartImageCandidates = [];
    renderSmartImageCandidates();

    state.smartImagePreviewUrl = URL.createObjectURL(file);
    elements.smartImagePreviewName.textContent = file.name || "剪贴板截图";
    elements.smartImagePreviewInfo.textContent = formatFileSize(file.size) + " · 正在优化截图...";
    elements.smartImagePreviewImg.hidden = true;
    elements.smartImagePreviewImg.alt = "";
    elements.smartImagePreviewImg.onload = function () {
      elements.smartImagePreviewImg.hidden = false;
      elements.smartImagePreviewInfo.textContent = formatFileSize(file.size) + " · 预览已加载，正在优化...";
    };
    elements.smartImagePreviewImg.onerror = function () {
      elements.smartImagePreviewImg.hidden = true;
      elements.smartImagePreviewInfo.textContent = "预览加载失败，但仍可尝试识别。";
    };
    elements.smartImagePreviewImg.src = state.smartImagePreviewUrl;
    elements.smartImagePreview.hidden = false;
    elements.smartImageAnalyzeButton.disabled = true;

    var optimizedFile;
    try {
      optimizedFile = await optimizeSmartImageFile(file);
    } catch (error) {
      optimizedFile = file;
    }

    if (optimizedFile.size > 4 * 1024 * 1024) {
      state.smartImageFile = null;
      elements.smartImageAnalyzeButton.disabled = false;
      setSmartStatus("图片太大，请压缩到 4MB 以内。", "error");
      elements.smartImagePreviewInfo.textContent = "图片超过 4MB，请换一张或手动压缩后再试。";
      return false;
    }

    state.smartImageFile = optimizedFile;
    elements.smartImageAnalyzeButton.disabled = false;
    var optimizedText =
      optimizedFile !== file
        ? "已优化到 " + formatFileSize(optimizedFile.size) + "，可开始识别。"
        : formatFileSize(file.size) + " · 可开始识别。";
    elements.smartImagePreviewInfo.textContent = optimizedText;
    var statusBySource = {
      pasted: "已粘贴截图，已优化，可开始识别。",
      dropped: "已添加拖拽图片，已优化，可开始识别。",
      selected: "图片已选择，已优化，可开始识别。"
    };
    setSmartStatus(statusBySource[source] || "图片已添加，可开始识别。", "success");
    return true;
  }

  async function optimizeSmartImageFile(file) {
    if (!file || !/^image\/(png|jpeg|webp)$/i.test(file.type || "")) {
      return file;
    }

    if (file.size < 900 * 1024) {
      return file;
    }

    var image = await loadImageForOptimization(file);
    var width = image.naturalWidth || image.width;
    var height = image.naturalHeight || image.height;
    if (!width || !height) {
      return file;
    }

    var scale = Math.min(1, SMART_IMAGE_MAX_EDGE / Math.max(width, height));
    if (scale >= 1 && file.size < 1400 * 1024) {
      return file;
    }

    var canvas = document.createElement("canvas");
    canvas.width = Math.max(1, Math.round(width * scale));
    canvas.height = Math.max(1, Math.round(height * scale));
    var context = canvas.getContext("2d");
    if (!context) {
      return file;
    }

    context.fillStyle = "#ffffff";
    context.fillRect(0, 0, canvas.width, canvas.height);
    context.drawImage(image, 0, 0, canvas.width, canvas.height);
    var blob = await canvasToBlob(canvas, "image/jpeg", SMART_IMAGE_QUALITY);
    if (!blob || blob.size >= file.size) {
      return file;
    }

    var name = String(file.name || "screenshot.png").replace(/\.[^.]+$/, "") + "-optimized.jpg";
    try {
      return new File([blob], name, { type: "image/jpeg", lastModified: Date.now() });
    } catch (error) {
      blob.name = name;
      return blob;
    }
  }

  function loadImageForOptimization(file) {
    return new Promise(function (resolve, reject) {
      var url = URL.createObjectURL(file);
      var image = new Image();
      image.onload = function () {
        URL.revokeObjectURL(url);
        resolve(image);
      };
      image.onerror = function () {
        URL.revokeObjectURL(url);
        reject(new Error("Image preview failed."));
      };
      image.src = url;
    });
  }

  function canvasToBlob(canvas, type, quality) {
    return new Promise(function (resolve) {
      canvas.toBlob(resolve, type, quality);
    });
  }

  function formatFileSize(size) {
    var bytes = Number(size) || 0;
    if (bytes < 1024) {
      return bytes + " B";
    }
    if (bytes < 1024 * 1024) {
      return (bytes / 1024).toFixed(1).replace(/\.0$/, "") + " KB";
    }
    return (bytes / (1024 * 1024)).toFixed(1).replace(/\.0$/, "") + " MB";
  }

  function getImageFileFromTransfer(dataTransfer) {
    if (!dataTransfer) {
      return null;
    }

    var items = dataTransfer.items ? Array.from(dataTransfer.items) : [];
    for (var index = 0; index < items.length; index += 1) {
      var item = items[index];
      if (item && item.kind === "file" && /^image\//i.test(item.type || "")) {
        return item.getAsFile();
      }
    }

    var files = dataTransfer.files ? Array.from(dataTransfer.files) : [];
    return (
      files.find(function (candidate) {
        return /^image\//i.test(candidate.type || "");
      }) || null
    );
  }

  function handleSmartImagePaste(event) {
    var file = getImageFileFromTransfer(event.clipboardData);
    if (file) {
      event.preventDefault();
      setSmartImageMode("image");
      setSmartImageFile(file, "pasted");
      return;
    }

    if (state.smartImageMode === "image" && !isEditableTarget(event.target)) {
      setSmartStatus("剪贴板里没有图片，可以复制截图后再按 Ctrl + V。", "error");
    }
  }

  function handleSmartImageDrop(event) {
    event.preventDefault();
    elements.smartImagePasteZone.classList.remove("is-dragover");
    setSmartImageMode("image");
    var file = getImageFileFromTransfer(event.dataTransfer);
    if (!file) {
      setSmartStatus("没有找到可识别的图片，请拖入 PNG、JPG 或 WebP。", "error");
      return;
    }

    setSmartImageFile(file, "dropped");
  }

  function isEditableTarget(target) {
    if (!target || !target.closest) {
      return false;
    }

    return Boolean(target.closest("input, textarea, select, [contenteditable='true']"));
  }

  async function handleSmartImageImport() {
    var token = elements.adminTokenInput.value.trim();
    var file = state.smartImageFile || (elements.smartImageInput.files && elements.smartImageInput.files[0]);

    if (!token && !state.adminToken) {
      setSmartStatus("请输入管理员口令。", "error");
      elements.adminTokenInput.focus();
      return;
    }

    if (!file) {
      setSmartStatus("请先粘贴、拖拽或上传一张截图。", "error");
      elements.smartImagePasteZone.focus();
      return;
    }

    if (!/^image\/(png|jpeg|webp)$/i.test(file.type || "")) {
      setSmartStatus("图片格式不支持，请上传 PNG、JPG 或 WebP。", "error");
      return;
    }

    if (file.size > 4 * 1024 * 1024) {
      setSmartStatus("图片太大，请压缩到 4MB 以内。", "error");
      return;
    }

    var providerSettings = getProviderSettingsFromForm();
    if (providerSettings.baseUrl && !isValidUrl(providerSettings.baseUrl)) {
      setSmartStatus("中转站地址格式不正确，应该类似 https://example.com/v1。", "error");
      elements.providerBaseUrlInput.focus();
      return;
    }

    if (token) {
      saveAdminToken(token);
      state.adminAuthenticated = true;
      await establishAdminSession(token, elements.rememberAdminDevice && elements.rememberAdminDevice.checked);
    }
    saveProviderSettings(providerSettings);
    setSmartBusy("已优化截图，正在识别，通常需要 10-30 秒");
    elements.smartPreviewForm.hidden = true;
    state.smartImageCandidates = [];
    renderSmartImageCandidates();

    try {
      var formData = new FormData();
      formData.append("image", file);
      appendProviderSettingsToFormData(formData, providerSettings);
      var body = await requestSmartImageImport(formData);
      state.smartImageCandidates = markDuplicateImageCandidates(
        (Array.isArray(body.candidates) ? body.candidates : []).map(normalizeSmartImageCandidate)
      );
      renderSmartImageCandidates();
      setSmartStatus(
        state.smartImageCandidates.length
          ? "识别完成，已默认跳过重复网址；可编辑后保存选中项。"
          : "没有识别到可收藏的网站，可以换一张更清晰的截图。",
        state.smartImageCandidates.length ? "success" : "error"
      );
    } catch (error) {
      setSmartStatus(error.message || "图片识别失败。", "error");
    } finally {
      setSmartBusy("");
    }
  }

  function appendProviderSettingsToFormData(formData, settings) {
    if (settings.baseUrl) {
      formData.append("providerBaseUrl", settings.baseUrl);
    }
    if (settings.model) {
      formData.append("providerModel", settings.model);
    }
    if (settings.mode && settings.mode !== "auto") {
      formData.append("providerMode", settings.mode);
    }
    if (settings.apiKey) {
      formData.append("providerApiKey", settings.apiKey);
    }
  }

  async function requestSmartImageImport(formData) {
    var body;
    try {
      body = await postSmartImageImport(formData);
    } catch (error) {
      if (!isAdminAuthError(error) || !promptForAdminRetry("管理员口令不正确，请重新输入后继续识别。")) {
        throw error;
      }
      body = await postSmartImageImport(formData);
    }
    return body;
  }

  async function postSmartImageImport(formData) {
    var controller = new AbortController();
    var timeout = setTimeout(function () {
      controller.abort();
    }, SMART_IMAGE_IMPORT_TIMEOUT_MS);
    var response;
    try {
      var headers = {};
      if (state.adminToken && state.adminToken !== SESSION_ADMIN_MARKER) {
        headers.Authorization = "Bearer " + state.adminToken;
      }
      response = await fetch("/api/image-import", {
        method: "POST",
        headers: headers,
        credentials: "include",
        body: formData,
        signal: controller.signal
      });
    } catch (error) {
      if (error && error.name === "AbortError") {
        throw new Error("图片识别时间较长，已自动停止。可以裁剪截图、减少内容后再试。");
      }
      throw error;
    } finally {
      clearTimeout(timeout);
    }
    var body = await response.json().catch(function () {
      return {};
    });

    if (!response.ok) {
      var error = new Error(body.error || "图片识别失败，请稍后再试。");
      error.status = response.status;
      throw error;
    }

    return body;
  }

  function normalizeSmartImageCandidate(candidate) {
    return {
      id: "image-candidate-" + Date.now() + "-" + Math.random().toString(16).slice(2),
      selected: true,
      duplicate: false,
      title: normalizeName(candidate.title) || getHostname(candidate.url) || "未命名网站",
      url: normalizeCandidateUrl(candidate.url),
      category: normalizeName(candidate.category) || UNCATEGORIZED,
      tags: unique(
        (Array.isArray(candidate.tags) ? candidate.tags : String(candidate.tags || "").split(","))
          .map(normalizeName)
          .filter(Boolean)
      ),
      useCase: normalizeUseCase(candidate.useCase),
      description: String(candidate.description || "").trim(),
      visibility: normalizeVisibility(candidate.visibility, VISIBILITY_PRIVATE),
      confidence: Number(candidate.confidence) || 0,
      sourceText: String(candidate.sourceText || "").trim(),
      imageUrl: String(candidate.imageUrl || "").trim(),
      faviconUrl: String(candidate.faviconUrl || "").trim()
    };
  }

  function normalizeCandidateUrl(value) {
    var text = String(value || "").trim();
    if (text && !/^https?:\/\//i.test(text)) {
      text = "https://" + text.replace(/^\/+/, "");
    }
    return text;
  }

  function markDuplicateImageCandidates(candidates) {
    var existingUrls = new Set(
      getAllItems()
        .filter(function (item) {
          return item.url;
        })
        .map(function (item) {
          return item.url.toLowerCase();
        })
    );

    return candidates.map(function (candidate) {
      var duplicate = existingUrls.has(candidate.url.toLowerCase());
      return Object.assign({}, candidate, {
        duplicate: duplicate,
        selected: !duplicate && isValidUrl(candidate.url)
      });
    });
  }

  function renderSmartImageCandidates() {
    if (!elements.smartImageCandidates || !elements.smartImageCandidateList) {
      return;
    }

    elements.smartImageCandidateList.replaceChildren();
    elements.smartImageCandidates.hidden = !state.smartImageCandidates.length;
    elements.smartImageSaveSelected.disabled = !state.smartImageCandidates.some(function (candidate) {
      return candidate.selected;
    });

    state.smartImageCandidates.forEach(function (candidate, index) {
      elements.smartImageCandidateList.append(createSmartImageCandidateCard(candidate, index));
    });
  }

  function createSmartImageCandidateCard(candidate, index) {
    var card = document.createElement("article");
    card.className = "smart-candidate-card";
    if (candidate.duplicate) {
      card.classList.add("is-duplicate");
    }
    card.dataset.index = String(index);

    var header = document.createElement("div");
    header.className = "smart-candidate-head";

    var checkLabel = document.createElement("label");
    checkLabel.className = "checkbox-line";
    var checkbox = document.createElement("input");
    checkbox.type = "checkbox";
    checkbox.dataset.field = "selected";
    checkbox.checked = Boolean(candidate.selected);
    checkLabel.append(checkbox, document.createTextNode(candidate.duplicate ? " 已收藏，修改请打开原记录" : " 保存"));

    var meta = document.createElement("span");
    meta.className = "smart-candidate-meta";
    meta.textContent = [
      candidate.confidence ? "置信度 " + Math.round(candidate.confidence * 100) + "%" : "",
      candidate.sourceText ? "来源：" + candidate.sourceText : ""
    ]
      .filter(Boolean)
      .join(" · ");

    header.append(checkLabel, meta);

    var grid = document.createElement("div");
    grid.className = "smart-candidate-grid";
    grid.append(
      createCandidateField("标题", "title", candidate.title),
      createCandidateField("网址", "url", candidate.url),
      createCandidateCategoryControl(candidate.category),
      createCandidateField("标签", "tags", candidate.tags.join(", ")),
      createCandidateField("用途", "useCase", candidate.useCase),
      createCandidateTextarea("中文介绍", "description", candidate.description),
      createCandidateSelect(candidate.visibility)
    );

    card.append(header, grid);
    return card;
  }

  function createCandidateField(labelText, field, value) {
    var label = document.createElement("label");
    label.innerHTML = '<span></span><input autocomplete="off">';
    label.querySelector("span").textContent = labelText;
    var input = label.querySelector("input");
    input.dataset.field = field;
    input.value = value || "";
    if (field === "url") {
      input.type = "url";
    }
    return label;
  }

  function createCandidateCategoryControl(value) {
    var label = document.createElement("label");
    label.innerHTML =
      '<span>分类</span><select data-field="category"></select><input data-field="categoryCustom" autocomplete="off" placeholder="输入新分类" hidden>';
    var select = label.querySelector("select");
    var customInput = label.querySelector('[data-field="categoryCustom"]');
    var current = normalizeName(value);
    appendOption(select, "", "选择分类");
    state.taxonomy.categories.forEach(function (category) {
      appendOption(select, category, category);
    });
    if (current && !state.taxonomy.categories.includes(current)) {
      var option = appendOption(select, current, current);
      select.insertBefore(option, select.querySelector('option[value="' + NEW_CATEGORY_VALUE + '"]'));
    }
    appendOption(select, NEW_CATEGORY_VALUE, "新分类...");
    select.value = current || "";
    select.addEventListener("change", function (event) {
      var custom = select.value === NEW_CATEGORY_VALUE;
      customInput.hidden = !custom;
      if (custom) {
        customInput.focus();
      }
      event.stopPropagation();
    });
    return label;
  }

  function createCandidateTextarea(labelText, field, value) {
    var label = document.createElement("label");
    label.className = "full";
    label.innerHTML = '<span></span><textarea rows="3"></textarea>';
    label.querySelector("span").textContent = labelText;
    var textarea = label.querySelector("textarea");
    textarea.dataset.field = field;
    textarea.value = value || "";
    return label;
  }

  function createCandidateSelect(value) {
    var label = document.createElement("label");
    label.innerHTML =
      '<span>可见范围</span><select data-field="visibility"><option value="private">仅自己可见</option><option value="public">公开，朋友可见</option></select>';
    label.querySelector("select").value = normalizeVisibility(value, VISIBILITY_PRIVATE);
    return label;
  }

  function updateSmartImageCandidatesFromDom() {
    state.smartImageCandidates = Array.from(elements.smartImageCandidateList.querySelectorAll(".smart-candidate-card")).map(
      function (card) {
        var current = state.smartImageCandidates[Number(card.dataset.index)] || {};
        var selected = card.querySelector('[data-field="selected"]');
        return Object.assign({}, current, {
          selected: Boolean(selected && selected.checked),
          title: getCandidateCardValue(card, "title"),
          url: normalizeCandidateUrl(getCandidateCardValue(card, "url")),
          category: normalizeName(getCandidateCardValue(card, "category")) || UNCATEGORIZED,
          tags: unique(
            getCandidateCardValue(card, "tags")
              .split(",")
              .map(normalizeName)
              .filter(Boolean)
          ),
          useCase: normalizeUseCase(getCandidateCardValue(card, "useCase")),
          description: getCandidateCardValue(card, "description"),
          visibility: normalizeVisibility(getCandidateCardValue(card, "visibility"), VISIBILITY_PRIVATE)
        });
      }
    );
    renderSmartImageCandidates();
  }

  function getCandidateCardValue(card, field) {
    var input = card.querySelector('[data-field="' + field + '"]');
    if (field === "category" && input && input.value === NEW_CATEGORY_VALUE) {
      var customInput = card.querySelector('[data-field="categoryCustom"]');
      return customInput ? customInput.value.trim() : "";
    }
    return input ? input.value.trim() : "";
  }

  async function saveSelectedImageCandidates() {
    updateSmartImageCandidatesFromDom();
    var selected = state.smartImageCandidates.filter(function (candidate) {
      return candidate.selected;
    });

    if (!selected.length) {
      setSmartStatus("先勾选要保存的网站。", "error");
      return;
    }

    var invalid = selected.find(function (candidate) {
      return !isValidUrl(candidate.url);
    });
    if (invalid) {
      setSmartStatus("候选网址格式不正确：" + invalid.url, "error");
      return;
    }

    setSmartBusy("正在保存选中网站");
    var savedCount = 0;
    try {
      for (var index = 0; index < selected.length; index += 1) {
        var candidate = selected[index];
        await saveRemoteLink(
          normalizeLink({
            title: candidate.title,
            url: candidate.url,
            category: candidate.category,
            tags: candidate.tags,
            useCase: candidate.useCase,
            description: candidate.description,
            imageUrl: candidate.imageUrl,
            faviconUrl: candidate.faviconUrl,
            visibility: candidate.visibility,
            source: "remote"
          })
        );
        savedCount += 1;
        candidate.duplicate = true;
        candidate.selected = false;
      }
      renderSmartImageCandidates();
      render();
      setSmartStatus("已保存 " + savedCount + " 个网站到云端收藏。", "success");
    } catch (error) {
      setSmartStatus(getFriendlyErrorMessage(error, "保存失败。"), "error");
    } finally {
      setSmartBusy("");
    }
  }

  function fillSmartPreview(draft) {
    var form = elements.smartPreviewForm;
    form.elements.title.value = draft.title;
    form.elements.url.value = draft.url;
    setCategoryControl(elements.smartCategorySelect, elements.smartCategoryCustomInput, draft.category);
    form.elements.tags.value = draft.tags.join(", ");
    form.elements.useCase.value = draft.useCase || state.useCase || "";
    form.elements.description.value = draft.description;
    form.elements.imageUrl.value = draft.imageUrl;
    form.elements.faviconUrl.value = draft.faviconUrl;
    form.elements.visibility.value = draft.visibility || VISIBILITY_PRIVATE;
    form.elements.favorite.checked = draft.favorite;
    renderPreviewMedia(draft);
  }

  function renderPreviewMedia(draft) {
    var imageUrl = draft.imageUrl || draft.faviconUrl;
    elements.smartPreviewPlaceholder.textContent = getPlaceholderText(draft);
    elements.smartPreviewImage.hidden = !imageUrl;
    elements.smartPreviewPlaceholder.hidden = Boolean(imageUrl);
    elements.smartPreviewMedia.classList.toggle("has-cover", Boolean(draft.imageUrl));
    elements.smartPreviewMedia.classList.toggle("has-favicon", !draft.imageUrl && Boolean(draft.faviconUrl));
    elements.smartPreviewMedia.classList.toggle("is-placeholder", !imageUrl);

    if (imageUrl) {
      elements.smartPreviewImage.src = imageUrl;
      elements.smartPreviewImage.alt = draft.title;
    }
  }

  async function handleSmartSave(event) {
    event.preventDefault();

    if (elements.smartSaveButton.disabled) {
      return;
    }

    if (!state.adminToken) {
      setSmartStatus("请输入管理员口令。", "error");
      return;
    }

    var formData = new FormData(elements.smartPreviewForm);
    var link = normalizeLink({
      id: state.smartDraft && state.smartDraft.id,
      title: formData.get("title"),
      url: formData.get("url"),
      category: getSelectedCategory(elements.smartCategorySelect, elements.smartCategoryCustomInput),
      tags: formData.get("tags"),
      useCase: formData.get("useCase"),
      description: formData.get("description"),
      imageUrl: formData.get("imageUrl"),
      faviconUrl: formData.get("faviconUrl"),
      favorite: formData.get("favorite") === "on",
      visibility: formData.get("visibility"),
      source: "remote"
    });

    if (!isValidUrl(link.url)) {
      setSmartStatus("网址格式不正确。", "error");
      return;
    }

    setSmartBusy("正在保存");
    try {
      var saved = await saveRemoteLink(link);
      closeSmartDialog();
      render();
      showToast(
        saved.visibility === VISIBILITY_PRIVATE
          ? "云端链接已保存为仅自己可见。"
          : "云端链接已保存，其他访问者刷新后也能看到。"
      );
    } catch (error) {
      setSmartStatus(error.message || "保存失败。", "error");
    } finally {
      setSmartBusy("");
    }
  }

  function setSmartBusy(message) {
    var busy = Boolean(message);
    elements.smartAnalyzeButton.disabled = busy;
    elements.smartSaveButton.disabled = busy;
    elements.smartAnalyzeButton.textContent = busy ? "识别中…" : "识别";
    elements.smartSaveButton.textContent = busy ? "保存中…" : "保存到云端";
    elements.smartImageAnalyzeButton.disabled = busy;
    elements.smartImageSaveSelected.disabled =
      busy ||
      !state.smartImageCandidates.some(function (candidate) {
        return candidate.selected;
      });
    if (message) {
      setSmartStatus(message + "…", "loading");
    }
  }

  function setSmartStatus(message, type) {
    elements.smartStatus.hidden = !message;
    elements.smartStatus.textContent = message;
    elements.smartStatus.dataset.type = type || "";
  }


export { openSmartDialog, closeSmartDialog, setSmartImageMode, setSmartImageFile, setSmartStatus, handleSmartAnalyze, handleSmartImageFileChange, handleSmartImagePaste, handleSmartImageDrop, handleSmartImageImport, saveSelectedImageCandidates, handleSmartSave, updateSmartImageCandidatesFromDom };
