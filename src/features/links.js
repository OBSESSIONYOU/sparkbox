export const featureName = "links";

export function createPwaShareController(ctx) {
  const {
    state,
    elements,
    SHARE_DB_NAME,
    SHARE_STORE_NAME,
    SHARE_PAYLOAD_TTL_MS,
    VISIBILITY_PRIVATE,
    SW_VERSION_KEY,
    loadLazyFeature,
    openSmartDialog,
    openNoteDialog,
    openQuickLauncher,
    showToast,
    saveUnsavedDraft
  } = ctx;

  var deferredInstallPrompt = null;

  function openShareInbox() {
    return new Promise(function (resolve, reject) {
      if (!window.indexedDB) {
        resolve(null);
        return;
      }
      var request = window.indexedDB.open(SHARE_DB_NAME, 1);
      request.onupgradeneeded = function () {
        if (!request.result.objectStoreNames.contains(SHARE_STORE_NAME)) {
          request.result.createObjectStore(SHARE_STORE_NAME, { keyPath: "id" });
        }
      };
      request.onsuccess = function () {
        resolve(request.result);
      };
      request.onerror = function () {
        reject(request.error || new Error("分享收件箱不可用。"));
      };
    });
  }

  async function clearSharePayload(id) {
    if (!id || !window.indexedDB) {
      return;
    }
    var db = await openShareInbox();
    if (!db) {
      return;
    }
    await new Promise(function (resolve, reject) {
      var transaction = db.transaction(SHARE_STORE_NAME, "readwrite");
      transaction.objectStore(SHARE_STORE_NAME).delete(id);
      transaction.oncomplete = resolve;
      transaction.onerror = function () {
        reject(transaction.error || new Error("分享内容清理失败。"));
      };
    }).catch(function () {
      return null;
    });
    db.close();
  }

  async function consumeSharePayload() {
    var db = await openShareInbox();
    if (!db) {
      return null;
    }
    var now = Date.now();
    var payloads = await new Promise(function (resolve, reject) {
      var transaction = db.transaction(SHARE_STORE_NAME, "readwrite");
      var store = transaction.objectStore(SHARE_STORE_NAME);
      var values = [];
      var request = store.openCursor();
      request.onsuccess = function () {
        var cursor = request.result;
        if (!cursor) {
          return;
        }
        var payload = cursor.value;
        if (now - Number(payload.createdAt) > SHARE_PAYLOAD_TTL_MS) {
          cursor.delete();
        } else {
          values.push(payload);
        }
        cursor.continue();
      };
      request.onerror = function () {
        reject(request.error || new Error("分享内容读取失败。"));
      };
      transaction.oncomplete = function () {
        resolve(values);
      };
      transaction.onerror = function () {
        reject(transaction.error || new Error("分享内容读取失败。"));
      };
    }).catch(function () {
      return [];
    });
    var payload = payloads.sort(function (left, right) {
      return Number(right.createdAt) - Number(left.createdAt);
    })[0] || null;
    if (payload) {
      await clearSharePayload(payload.id);
    }
    db.close();
    return payload;
  }

  function extractSharedUrl(value) {
    var matches = String(value || "").match(/https?:\/\/[^\s<>"']+/gi) || [];
    for (var index = 0; index < matches.length; index += 1) {
      var candidate = matches[index].replace(/[),.;!?\u3002\uff0c\uff1b\uff01\uff1f]+$/g, "");
      try {
        var parsed = new URL(candidate);
        if (parsed.protocol === "http:" || parsed.protocol === "https:") {
          return parsed.href;
        }
      } catch (error) {
        // Try the next URL-like fragment.
      }
    }
    return "";
  }

  async function handleSharedPayload(payload) {
    if (!payload) {
      return;
    }
    state.sharePayloadId = payload.id || "";
    if (payload.image && payload.image.blob) {
      var sharedFile = new File([payload.image.blob], payload.image.name || "shared-image", {
        type: payload.image.type || "image/png"
      });
      await openSmartDialog("image");
      var smartImageModule = await loadLazyFeature("image-import");
      await smartImageModule.setSmartImageFile(sharedFile, "shared");
      smartImageModule.setSmartStatus("已收到系统分享的截图，可开始识别。", "success");
      return;
    }

    var sharedUrl = extractSharedUrl(payload.url) || extractSharedUrl(payload.text);
    if (sharedUrl) {
      await openSmartDialog("url");
      var smartUrlModule = await loadLazyFeature("image-import");
      elements.smartUrlInput.value = sharedUrl;
      state.sharedTitle = String(payload.title || "").trim();
      smartUrlModule.setSmartStatus("已填入系统分享的网址，确认后再保存。", "success");
      return;
    }

    var sharedText = String(payload.text || "").trim();
    var sharedTitle = String(payload.title || "").trim();
    if (sharedText || sharedTitle) {
      state.sharePayloadId = "";
      openNoteDialog(buildSharedNoteDraft(sharedTitle, sharedText), { prefill: true });
      showToast("已收到分享文字，确认后保存为私有笔记。", 4200);
      return;
    }

    await openSmartDialog("url");
    var smartFallbackModule = await loadLazyFeature("image-import");
    smartFallbackModule.setSmartStatus("已打开智能添加，请填写要收藏的网址。", "error");
  }

  function buildSharedNoteDraft(title, text) {
    var firstLine = text.split("\n").map(function (line) {
      return line.trim();
    }).find(Boolean);
    return {
      type: "note",
      title: title || (firstLine ? firstLine.slice(0, 40) : "分享笔记"),
      content: text,
      category: "分享",
      tags: ["分享"],
      visibility: VISIBILITY_PRIVATE
    };
  }

  async function handleStartupEntry() {
    var params = new URLSearchParams(window.location.search);
    var action = params.get("action");
    var shareError = params.get("share-error");
    if (params.get("share") === "1") {
      try {
        await handleSharedPayload(await consumeSharePayload());
      } catch (error) {
        showToast("系统分享内容读取失败，请重新分享。", 4200);
      }
    } else if (action === "search") {
      openQuickLauncher();
    } else if (action === "add") {
      openSmartDialog("url");
    } else if (action === "image-import") {
      openSmartDialog("image");
    }
    if (shareError) {
      showToast(
        shareError === "image"
          ? "分享图片格式不支持或超过 4MB。"
          : shareError === "unsupported"
            ? "分享功能还没就绪：请先打开一次 Obsession 应用再分享。"
            : "系统分享暂时不可用，请重试。",
        4200
      );
    }
    if (action || params.get("share") || shareError) {
      window.history.replaceState({}, document.title, window.location.pathname + window.location.hash);
    }
  }

  function syncInstallButton() {
    if (!elements.installAppButton) {
      return;
    }

    elements.installAppButton.hidden = Boolean(window.matchMedia && window.matchMedia("(display-mode: standalone)").matches);
  }

  function openInstallHelp() {
    showToast("请在 Chrome 或 Edge 菜单中选择“添加到主屏幕”安装 Obsession。", 5200);
  }

  async function handleInstallPrompt() {
    if (!deferredInstallPrompt) {
      openInstallHelp();
      return;
    }

    var promptEvent = deferredInstallPrompt;
    deferredInstallPrompt = null;
    await promptEvent.prompt();
    await promptEvent.userChoice.catch(function () {
      return null;
    });
    syncInstallButton();
  }

  function registerServiceWorker() {
    syncInstallButton();

    window.addEventListener("beforeinstallprompt", function (event) {
      event.preventDefault();
      deferredInstallPrompt = event;
      syncInstallButton();
    });
    window.addEventListener("appinstalled", function () {
      deferredInstallPrompt = null;
      syncInstallButton();
      showToast("Obsession 已安装到手机。", 3600);
    });

    if ("serviceWorker" in navigator && window.location.protocol !== "file:") {
      navigator.serviceWorker.register("/service-worker.js").catch(function () {
        // The site remains usable when the browser blocks service workers.
      });
      navigator.serviceWorker.addEventListener("message", function (event) {
        if (event.data && event.data.type === "sw-updated") {
          handleServiceWorkerVersion(event.data.version);
        }
      });
    }
  }

  function handleServiceWorkerVersion(version) {
    if (!version) {
      return;
    }
    var previous = "";
    try {
      previous = localStorage.getItem(SW_VERSION_KEY) || "";
    } catch (error) {
      return;
    }
    if (!previous) {
      try {
        localStorage.setItem(SW_VERSION_KEY, version);
      } catch (error) {
        // 忽略隐私模式下写不进 localStorage 的情况。
      }
      return;
    }
    if (previous === version) {
      return;
    }
    try {
      localStorage.setItem(SW_VERSION_KEY, version);
    } catch (error) {
      // 同上。
    }
    if (elements.updateBanner) {
      if ((elements.dialog && elements.dialog.open) || (elements.noteDialog && elements.noteDialog.open)) {
        saveUnsavedDraft();
      }
      elements.updateBanner.hidden = false;
    }
  }

  return {
    openShareInbox,
    clearSharePayload,
    consumeSharePayload,
    extractSharedUrl,
    handleSharedPayload,
    buildSharedNoteDraft,
    handleStartupEntry,
    syncInstallButton,
    openInstallHelp,
    handleInstallPrompt,
    registerServiceWorker,
    handleServiceWorkerVersion
  };
}

export function createLinkCrudController(ctx) {
  const {
    state,
    elements,
    editorGenerations,
    editorDraftIds,
    UNCATEGORIZED,
    VISIBILITY_PRIVATE,
    getAutoLinkTitle,
    normalizeLink,
    normalizeStandaloneNote,
    getSelectedCategory,
    getDisplayUrl,
    mergeLinks,
    ensureAdminMode,
    isAdminAuthError,
    promptForAdminRetry,
    requestJson,
    adminHeaders,
    getFriendlyErrorMessage,
    confirmActionDialog,
    getDeleteDetails,
    openDialog,
    closeDialog,
    getFormDraftFields,
    captureFormDraft,
    setEditorBusy,
    discardEditorDraft,
    beginRemoteItemMutation,
    finishRemoteItemMutation,
    addTaxonomyForItem,
    rebuildVisibleLinks,
    rebuildTaxonomy,
    saveTaxonomy,
    saveLocalLinks,
    saveAll,
    saveDeletedItems,
    loadRemoteLinks,
    render,
    showToast,
    saveRemoteNote
  } = ctx;

  function cleanBackupLink(link) {
    return {
      id: link.id,
      title: link.title,
      url: link.url,
      category: link.category,
      tags: Array.isArray(link.tags) ? link.tags.slice() : [],
      useCase: link.useCase || "",
      description: link.description || "",
      note: link.note || "",
      favorite: Boolean(link.favorite),
      addedAt: link.addedAt || ""
    };
  }

  function cleanBackupNote(note) {
    return {
      id: note.id,
      title: note.title,
      content: note.content || "",
      category: note.category,
      tags: Array.isArray(note.tags) ? note.tags.slice() : [],
      useCase: note.useCase || "",
      favorite: Boolean(note.favorite),
      addedAt: note.addedAt || "",
      updatedAt: note.updatedAt || ""
    };
  }

  function isValidUrl(url) {
    try {
      var parsed = new URL(url);
      return parsed.protocol === "http:" || parsed.protocol === "https:";
    } catch (error) {
      return false;
    }
  }

  function renderDeletedItems() {
    if (!elements.deletedUndoList) {
      return;
    }

    elements.deletedUndoList.replaceChildren();
    if (!state.adminToken) {
      return;
    }

    if (!state.deletedItems.length) {
      var empty = document.createElement("p");
      empty.className = "manager-empty";
      empty.textContent = "最近没有可撤销的删除。";
      elements.deletedUndoList.append(empty);
      return;
    }

    state.deletedItems.forEach(function (entry) {
      var row = document.createElement("div");
      row.className = "deleted-undo-item";
      var main = document.createElement("div");
      main.innerHTML = "<strong></strong><span></span>";
      main.querySelector("strong").textContent = entry.title || "未命名";
      main.querySelector("span").textContent = [
        entry.type === "note" ? "笔记" : "网站",
        entry.category || UNCATEGORIZED,
        entry.deletedAt ? new Date(entry.deletedAt).toLocaleString() : ""
      ]
        .filter(Boolean)
        .join(" · ");
      var button = document.createElement("button");
      button.className = "button subtle";
      button.type = "button";
      button.textContent = "撤销";
      button.addEventListener("click", function () {
        undoDeletedItem(entry);
      });
      row.append(main, button);
      elements.deletedUndoList.append(row);
    });
  }

  async function handleFormSubmit(event) {
    event.preventDefault();

    if (elements.linkSubmitButton.disabled) {
      return;
    }

    if (elements.form.elements.title.value.trim() === "" && elements.form.elements.url.value.trim() !== "") {
      elements.form.elements.title.value = getAutoLinkTitle(elements.form.elements.url.value);
    }

    var formData = new FormData(elements.form);

    var editing = state.editingLink;
    var link = normalizeLink({
      id: editing ? editing.id : "link-" + Date.now(),
      title: formData.get("title"),
      url: formData.get("url"),
      category: getSelectedCategory(elements.categorySelect, elements.categoryCustomInput),
      tags: formData.get("tags"),
      useCase: formData.get("useCase"),
      description: formData.get("description"),
      note: formData.get("note"),
      favorite: formData.get("favorite") === "on",
      visibility: formData.get("visibility"),
      imageUrl: editing && editing.imageUrl,
      faviconUrl: editing && editing.faviconUrl,
      addedAt: editing ? editing.addedAt : new Date().toISOString().slice(0, 10),
      source: editing ? editing.source : "remote"
    });

    if (!isValidUrl(link.url)) {
      elements.form.elements.url.setAttribute("aria-invalid", "true");
      var urlError = document.getElementById("linkUrlError");
      if (urlError) { urlError.textContent = "请输入以 http:// 或 https:// 开头的完整网址。"; urlError.hidden = false; }
      elements.form.elements.url.focus();
      showToast("网址格式不正确，请输入以 http:// 或 https:// 开头的网址。");
      return;
    }

    if (editing && editing.source === "local" && !state.adminToken) {
      replaceLocalLink(link);
      closeDialog(true);
      render();
      showToast("本地链接已更新。");
      return;
    }

    if (!ensureAdminMode("保存到云端需要管理员口令。")) {
      return;
    }

    var submitLabel = editing ? "保存修改" : "保存到云端";
    var editorGeneration = editorGenerations.link;
    var submittedDraftId = editorDraftIds.link;
    var submittedFields = getFormDraftFields(elements.form, "link");
    captureFormDraft("link");
    setEditorBusy("link", true);
    elements.linkSubmitButton.textContent = "保存中…";
    elements.form.setAttribute("aria-busy", "true");
    try {
      var saved =
        editing && editing.source === "remote"
          ? await updateRemoteLink(Object.assign({}, link, { source: "remote" }))
          : await saveRemoteLink(Object.assign({}, link, { source: "remote" }));
      discardEditorDraft("link", submittedDraftId, submittedFields);
      if (editorGeneration === editorGenerations.link) closeDialog(true);
      if (editing && editing.source === "remote") {
        await loadRemoteLinks();
      } else {
        render();
      }
      showToast(
        saved.visibility === VISIBILITY_PRIVATE
          ? "已保存为仅自己可见：" + getDisplayUrl(saved.url)
          : "已保存为公开：" + getDisplayUrl(saved.url)
      );
    } catch (error) {
      if (error.stale) return;
      showToast(getFriendlyErrorMessage(error, "保存失败。"));
      if (error.status === 409 && error.existingId && editorGeneration === editorGenerations.link) {
        var existing = state.remoteLinks.find(function (item) { return item.id === error.existingId; });
        if (existing && await confirmActionDialog({ title: "这个网址已收藏", message: "原收藏已保留。是否打开原记录编辑？当前输入会暂存为草稿。", confirmText: "编辑原收藏" })) {
          if (editorGeneration === editorGenerations.link && state.adminToken) openDialog(existing);
        }
      }
    } finally {
      if (editorGeneration === editorGenerations.link) {
        setEditorBusy("link", false);
        elements.linkSubmitButton.textContent = submitLabel;
      }
    }
  }

  async function saveRemoteLink(link) {
    var body;
    try {
      body = await postRemoteLink(link);
    } catch (error) {
      if (!isAdminAuthError(error) || !promptForAdminRetry("管理员口令不正确，请重新输入后继续保存。")) {
        throw error;
      }
      body = await postRemoteLink(link);
    }
    var saved = normalizeLink(Object.assign({}, body.link, { source: "remote" }));
    state.remoteLinks = mergeLinks(
      state.remoteLinks.filter(function (item) {
        return item.id !== saved.id;
      }),
      [saved]
    );
    rebuildVisibleLinks();
    rebuildTaxonomy();
    addTaxonomyForItem(saved);
    saveTaxonomy();
    return saved;
  }

  function postRemoteLink(link) {
    return requestJson("/api/links", {
      method: "POST",
      headers: adminHeaders(),
      body: JSON.stringify(link)
    });
  }

  async function updateRemoteLink(link) {
    var mutation = beginRemoteItemMutation("link", link.id);
    try {
      var body;
      try {
        body = await putRemoteLink(link);
      } catch (error) {
        if (!isAdminAuthError(error) || !promptForAdminRetry("管理员口令不正确，请重新输入后继续保存。")) {
          throw error;
        }
        body = await putRemoteLink(link);
      }
      var saved = normalizeLink(Object.assign({}, body.link, { source: "remote" }));
      state.remoteLinks = mergeLinks(
        state.remoteLinks.filter(function (item) {
          return item.id !== saved.id;
        }),
        [saved]
      );
      rebuildVisibleLinks();
      rebuildTaxonomy();
      addTaxonomyForItem(saved);
      saveTaxonomy();
      return saved;
    } finally {
      finishRemoteItemMutation(mutation);
    }
  }

  function putRemoteLink(link) {
    return requestJson("/api/links/" + encodeURIComponent(link.id), {
      method: "PUT",
      headers: adminHeaders(),
      body: JSON.stringify(link)
    });
  }

  function replaceLocalLink(link) {
    var updated = normalizeLink(Object.assign({}, link, { source: "local" }));
    state.localLinks = state.localLinks.map(function (item) {
      return item.id === updated.id ? updated : item;
    });
    rebuildVisibleLinks();
    rebuildTaxonomy();
    addTaxonomyForItem(updated);
    saveAll();
  }

  function rememberDeletedItem(item) {
    var snapshot =
      item.type === "note"
        ? Object.assign({ type: "note" }, cleanBackupNote(item))
        : Object.assign({ type: "link" }, cleanBackupLink(item));
    snapshot.url = item.url || "";
    snapshot.visibility = item.visibility || VISIBILITY_PRIVATE;
    snapshot.category = item.category || UNCATEGORIZED;
    snapshot.tags = Array.isArray(item.tags) ? item.tags.slice() : [];
    snapshot.deletedFrom = "cloud";
    if (item.source === "local") {
      snapshot.deletedFrom = "local";
    }
    snapshot.deletedAt = new Date().toISOString();
    state.deletedItems = [snapshot]
      .concat(
        state.deletedItems.filter(function (entry) {
          return !(entry.type === snapshot.type && entry.id === snapshot.id);
        })
      )
      .slice(0, 20);
    saveDeletedItems();
    return snapshot;
  }

  async function undoDeletedItem(entry) {
    if (!ensureAdminMode("恢复最近删除需要管理员口令。")) {
      return;
    }

    try {
      if (entry.type === "note") {
        await saveRemoteNote(normalizeStandaloneNote(Object.assign({}, entry, { source: "remote" })));
      } else {
        await saveRemoteLink(normalizeLink(Object.assign({}, entry, { source: "remote" })));
      }
      state.deletedItems = state.deletedItems.filter(function (item) {
        return !(item.type === entry.type && item.id === entry.id);
      });
      saveDeletedItems();
      await loadRemoteLinks();
      render();
      showToast("已恢复最近删除项。");
    } catch (error) {
      showToast(error.message || "恢复失败。");
    }
  }

  async function removeLocalLink(link) {
    var confirmed = await confirmActionDialog({
      title: "移除本地收藏",
      message: "这只会移除当前浏览器里的本地收藏，不会影响云端数据。",
      details: getDeleteDetails(link),
      confirmText: "移除",
      danger: true
    });
    if (!confirmed) {
      return false;
    }

    state.localLinks = state.localLinks.filter(function (item) {
      return item.id !== link.id;
    });
    rebuildVisibleLinks();
    rebuildTaxonomy();
    saveLocalLinks(state.localLinks);
    render();
    showToast("本地收藏已移除。");
    return true;
  }

  async function removeRemoteLink(link) {
    var confirmed = await confirmActionDialog({
      title: "删除云端收藏",
      message: "删除后会先放入本机最近删除；可在提示条里立即撤销，或在管理员面板里稍后恢复。",
      details: getDeleteDetails(link),
      confirmText: "删除",
      danger: true
    });
    if (!confirmed) {
      return false;
    }

    try {
      try {
        await deleteRemoteLink(link);
      } catch (error) {
        if (!isAdminAuthError(error) || !promptForAdminRetry("管理员口令不正确，请重新输入后继续删除。")) {
          throw error;
        }
        await deleteRemoteLink(link);
      }
      state.remoteLinks = state.remoteLinks.filter(function (item) {
        return item.id !== link.id;
      });
      var deletedSnapshot = rememberDeletedItem(link);
      rebuildVisibleLinks();
      rebuildTaxonomy();
      render();
      showToast("云端收藏已删除。", 6000, {
        label: "撤销",
        onClick: function () {
          void undoDeletedItem(deletedSnapshot);
        }
      });
      return true;
    } catch (error) {
      showToast(error.message || "删除失败。");
      return false;
    }
  }

  async function handleDialogDelete() {
    var editing = state.editingLink;
    if (!editing) {
      return;
    }

    var editorGeneration = editorGenerations.link;
    var draftId = editorDraftIds.link;
    var draftFields = getFormDraftFields(elements.form, "link");
    var removed = editing.source === "remote" ? await removeRemoteLink(editing) : await removeLocalLink(editing);
    if (removed) {
      if (editorGeneration === editorGenerations.link) closeDialog(true);
      else if (!state.editingLink || editorDraftIds.link !== draftId) discardEditorDraft("link", draftId, draftFields);
    }
  }

  function deleteRemoteLink(link) {
    return requestJson("/api/links/" + encodeURIComponent(link.id), {
      method: "DELETE",
      headers: adminHeaders()
    });
  }

  return {
    isValidUrl,
    handleFormSubmit,
    saveRemoteLink,
    updateRemoteLink,
    removeLocalLink,
    removeRemoteLink,
    handleDialogDelete,
    rememberDeletedItem,
    undoDeletedItem,
    renderDeletedItems
  };
}
