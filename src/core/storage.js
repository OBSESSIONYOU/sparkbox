export function readJson(key, fallback = null) {
  try {
    const value = localStorage.getItem(key);
    return value ? JSON.parse(value) : fallback;
  } catch (error) {
    return fallback;
  }
}

export function writeJson(key, value) {
  localStorage.setItem(key, JSON.stringify(value));
}

export function createSnapshotAndDraftController(ctx) {
  const {
    state,
    elements,
    editorBaselines,
    editorDraftIds,
    CLOUD_CACHE_KEY,
    CLOUD_CACHE_TTL_MS,
    VISIBILITY_PRIVATE,
    UNSAVED_DRAFT_KEY,
    EDITOR_DRAFTS_KEY,
    NEW_CATEGORY_VALUE,
    normalizeLink,
    normalizeStandaloneNote,
    showToast,
    stopNoteVoiceInput,
    setCategoryControl,
    renderUrlChangePreview,
    loadLazyFeature,
    getAllItems,
    openDialog,
    openNoteDialog
  } = ctx;

  function saveCloudSnapshot() {
    try {
      var publicLinks = state.remoteLinks.filter(function (link) {
        return link.visibility !== VISIBILITY_PRIVATE;
      });
      var publicNotes = state.notes.filter(function (note) {
        return note.visibility !== VISIBILITY_PRIVATE;
      });
      localStorage.setItem(
        CLOUD_CACHE_KEY,
        JSON.stringify({ links: publicLinks, notes: publicNotes, savedAt: new Date().toISOString() })
      );
    } catch (error) {
      // Offline cache is best-effort; quota or privacy-mode failures are safe to ignore.
    }
  }

  function loadCloudSnapshot() {
    try {
      var raw = localStorage.getItem(CLOUD_CACHE_KEY);
      if (!raw) {
        return null;
      }
      var snapshot = JSON.parse(raw);
      if (!snapshot || !Array.isArray(snapshot.links) || !Array.isArray(snapshot.notes)) {
        localStorage.removeItem(CLOUD_CACHE_KEY);
        return null;
      }
      var savedAt = new Date(snapshot.savedAt || "");
      var ageMs = Date.now() - Number(savedAt.getTime());
      if (!Number.isFinite(ageMs) || ageMs > CLOUD_CACHE_TTL_MS || ageMs < 0) {
        localStorage.removeItem(CLOUD_CACHE_KEY);
        return null;
      }
      return {
        links: snapshot.links.map(function (link) {
          return normalizeLink(Object.assign({}, link, { source: "remote" }));
        }),
        notes: snapshot.notes.map(function (note) {
          return normalizeStandaloneNote(Object.assign({}, note, { source: "remote" }));
        }),
        label: Number.isFinite(savedAt.getTime()) ? savedAt.toLocaleDateString() : "最近一次"
      };
    } catch (error) {
      localStorage.removeItem(CLOUD_CACHE_KEY);
      return null;
    }
  }

  function clearUnsavedDraft() {
    var draft = readUnsavedDraft();
    if (draft) discardEditorDraft(draft.mode, draft.editingId);
  }

  function readUnsavedDraft() {
    try {
      var drafts = readEditorDrafts();
      var selected = document.getElementById("draftSelect");
      if (selected && drafts[selected.value]) return drafts[selected.value];
      var raw = sessionStorage.getItem(UNSAVED_DRAFT_KEY);
      if (!raw) {
        return Object.values(drafts).sort(function (a, b) { return b.savedAt - a.savedAt; })[0] || null;
      }
      var draft = JSON.parse(raw);
      if (!draft || draft.version !== 1 || !["link", "note", "reading"].includes(draft.mode) ||
          !draft.fields || typeof draft.fields !== "object" || Array.isArray(draft.fields)) {
        sessionStorage.removeItem(UNSAVED_DRAFT_KEY);
        return null;
      }
      return draft;
    } catch (error) {
      return null;
    }
  }

  function editorDraftKey(mode, editingId) { return mode + ":" + (editingId || "new"); }

  function readEditorDrafts() {
    try {
      var value = JSON.parse(sessionStorage.getItem(EDITOR_DRAFTS_KEY) || "{}");
      return value && typeof value === "object" && !Array.isArray(value) ? value : {};
    } catch (error) { return {}; }
  }

  function readEditorDraft(mode, editingId) {
    var key = editorDraftKey(mode, editingId);
    var value = readEditorDrafts()[key];
    if (!value) {
      try {
        var legacy = JSON.parse(sessionStorage.getItem(UNSAVED_DRAFT_KEY) || "null");
        if (legacy && editorDraftKey(legacy.mode, legacy.editingId) === key) value = legacy;
      } catch (error) { /* An unreadable draft does not block the editor. */ }
    }
    return value && value.version === 1 && value.fields && typeof value.fields === "object" ? value : null;
  }

  function storeEditorDraft(mode, editingId, fields, editing) {
    if (!state.adminToken) return true;
    var names = mode === "reading" ? ["title", "url", "text", "annotation", "fetchedAt"] :
      Object.keys(getFormDraftFields(mode === "link" ? elements.form : elements.noteForm, mode));
    var safeFields = {};
    names.forEach(function (name) { safeFields[name] = name === "favorite" ? Boolean(fields[name]) : String(fields[name] || ""); });
    var draft = { version: 1, mode: mode, editingId: editingId || "", fields: safeFields, savedAt: Date.now(),
      editing: editing ? { id: editing.id, source: editing.source, url: editing.url, addedAt: editing.addedAt, imageUrl: editing.imageUrl, faviconUrl: editing.faviconUrl } : null };
    try {
      var drafts = readEditorDrafts();
      drafts[editorDraftKey(mode, editingId)] = draft;
      sessionStorage.setItem(EDITOR_DRAFTS_KEY, JSON.stringify(drafts));
      sessionStorage.setItem(UNSAVED_DRAFT_KEY, JSON.stringify(draft));
      renderDraftBanner();
      return true;
    } catch (error) {
      showToast("当前标签页无法暂存草稿，请先复制未保存内容。", 5200);
      return false;
    }
  }

  function discardEditorDraft(mode, editingId, expectedFields) {
    var current = readEditorDraft(mode, editingId);
    if (expectedFields && current && JSON.stringify(current.fields) !== JSON.stringify(expectedFields)) return;
    try {
      var drafts = readEditorDrafts();
      delete drafts[editorDraftKey(mode, editingId)];
      sessionStorage.setItem(EDITOR_DRAFTS_KEY, JSON.stringify(drafts));
      var latest = Object.values(drafts).sort(function (a, b) { return b.savedAt - a.savedAt; })[0];
      if (latest) sessionStorage.setItem(UNSAVED_DRAFT_KEY, JSON.stringify(latest));
      else sessionStorage.removeItem(UNSAVED_DRAFT_KEY);
    } catch (error) { /* Saving remains available when storage is disabled. */ }
    renderDraftBanner();
  }

  function captureFormDraft(mode) {
    var form = mode === "link" ? elements.form : elements.noteForm;
    var editing = mode === "link" ? state.editingLink : state.editingNote;
    var fields = getFormDraftFields(form, mode);
    if (JSON.stringify(fields) === editorBaselines[mode]) {
      discardEditorDraft(mode, editorDraftIds[mode]);
      return true;
    }
    return storeEditorDraft(mode, editorDraftIds[mode], fields, editing);
  }

  function setEditorBusy(mode, busy) {
    var form = mode === "link" ? elements.form : elements.noteForm;
    if (busy && mode === "note") stopNoteVoiceInput();
    form.querySelectorAll("input, textarea, select, button").forEach(function (control) {
      if (!["closeDialog", "cancelDialog", "closeNoteDialog", "cancelNoteDialog"].includes(control.id)) control.disabled = busy;
    });
    var submit = mode === "link" ? elements.linkSubmitButton : elements.noteSubmitButton;
    submit.disabled = busy;
    if (busy) form.setAttribute("aria-busy", "true");
    else form.removeAttribute("aria-busy");
    var status = document.getElementById(mode === "link" ? "linkSaveStatus" : "noteSaveStatus");
    if (status) { status.hidden = !busy; status.textContent = busy ? "正在保存，请稍候…" : ""; }
  }

  function getFormDraftFields(form, mode) {
    var names = mode === "link"
      ? ["title", "url", "tags", "useCase", "description", "note", "visibility"]
      : ["title", "tags", "useCase", "content", "visibility"];
    var fields = {};
    names.forEach(function (name) {
      fields[name] = String((form.elements[name] && form.elements[name].value) || "");
    });
    fields.categorySelect = String((form.elements.categorySelect && form.elements.categorySelect.value) || "");
    fields.categoryCustom = String((form.elements.categoryCustom && form.elements.categoryCustom.value) || "");
    fields.favorite = Boolean(form.elements.favorite && form.elements.favorite.checked);
    return fields;
  }

  function saveUnsavedDraft() {
    var mode = elements.dialog && elements.dialog.open ? "link" : elements.noteDialog && elements.noteDialog.open ? "note" : "";
    if (!mode) {
      return true;
    }
    return captureFormDraft(mode);
  }

  function finishFormDraft(mode, saved) {
    if (saved) {
      discardEditorDraft(mode, editorDraftIds[mode]);
      return true;
    }
    return captureFormDraft(mode);
  }

  function restoreCategoryDraft(select, customInput, fields) {
    if (fields.categorySelect === NEW_CATEGORY_VALUE) {
      setCategoryControl(select, customInput, fields.categoryCustom);
      select.value = NEW_CATEGORY_VALUE;
      customInput.value = fields.categoryCustom;
      customInput.hidden = false;
      customInput.required = true;
      return;
    }
    setCategoryControl(select, customInput, fields.categorySelect);
  }

  function restoreFormDraft(form, mode, draft) {
    var fields = draft.fields;
    Object.keys(getFormDraftFields(form, mode)).forEach(function (name) {
      var control = form.elements[name];
      if (!control || name === "categorySelect" || name === "categoryCustom" || name === "favorite") {
        return;
      }
      control.value = typeof fields[name] === "string" ? fields[name] : "";
    });
    if (form.elements.favorite) {
      form.elements.favorite.checked = Boolean(fields.favorite);
    }
    restoreCategoryDraft(
      mode === "link" ? elements.categorySelect : elements.noteCategorySelect,
      mode === "link" ? elements.categoryCustomInput : elements.noteCategoryCustomInput,
      fields
    );
    if (mode === "link") {
      state.linkTitleAutofilled = false;
      renderUrlChangePreview();
    }
  }

  function renderDraftBanner() {
    var draft = readUnsavedDraft();
    if (!elements.draftBanner) {
      return;
    }
    elements.draftBanner.hidden = !draft || !state.adminToken;
    var select = document.getElementById("draftSelect");
    if (select) {
      var selected = select.value;
      var drafts = Object.values(readEditorDrafts());
      if (draft && !drafts.some(function (item) { return editorDraftKey(item.mode, item.editingId) === editorDraftKey(draft.mode, draft.editingId); })) drafts.push(draft);
      select.replaceChildren();
      drafts.sort(function (a, b) { return b.savedAt - a.savedAt; }).forEach(function (item) {
        var option = document.createElement("option");
        option.value = editorDraftKey(item.mode, item.editingId);
        option.textContent = (item.mode === "link" ? "链接" : item.mode === "note" ? "笔记" : "阅读") + "：" + (item.fields.title || item.fields.url || "未命名").slice(0, 45);
        select.append(option);
      });
      if (drafts.some(function (item) { return editorDraftKey(item.mode, item.editingId) === selected; })) select.value = selected;
      select.hidden = drafts.length < 2;
    }
    if (draft) {
      elements.draftBannerText.textContent = "发现未完成内容，仅保存在当前标签页，可选择恢复。";
    }
  }

  async function restoreUnsavedDraft() {
    var draft = readUnsavedDraft();
    if (!draft) {
      return;
    }
    if (draft.mode === "reading") {
      var draftAuthGeneration = state.authGeneration;
      var reading = await loadLazyFeature("reading");
      if (!state.adminToken || draftAuthGeneration !== state.authGeneration) return;
      reading.openReadingDialog(Object.assign({}, draft.fields, { editingId: draft.editingId }));
      return;
    }
    if (draft.editingId && !String(draft.editingId).startsWith("new:") && !draft.editing) {
      draft.editing = getAllItems().find(function (item) {
        return item.type === draft.mode && item.id === draft.editingId;
      });
      if (!draft.editing) {
        showToast("原编辑对象尚未加载，请重试云端读取后恢复；草稿仍保留。", 5200);
        return;
      }
    }
    if (elements.restoreDraftButton) {
      elements.restoreDraftButton.disabled = true;
    }
    try {
      if (draft.mode === "link") {
        openDialog(draft.editing || undefined, { draftId: draft.editingId });
        if (!elements.dialog.open) {
          return;
        }
        restoreFormDraft(elements.form, "link", draft);
      } else {
        openNoteDialog(draft.editing || undefined, { draftId: draft.editingId });
        if (!elements.noteDialog.open) {
          return;
        }
        restoreFormDraft(elements.noteForm, "note", draft);
      }
      elements.draftBanner.hidden = true;
      showToast("未完成内容已恢复，请检查后再保存。", 4200);
    } finally {
      if (elements.restoreDraftButton) {
        elements.restoreDraftButton.disabled = false;
      }
    }
  }

  return {
    saveCloudSnapshot,
    loadCloudSnapshot,
    clearUnsavedDraft,
    readUnsavedDraft,
    editorDraftKey,
    readEditorDrafts,
    readEditorDraft,
    storeEditorDraft,
    discardEditorDraft,
    captureFormDraft,
    setEditorBusy,
    getFormDraftFields,
    saveUnsavedDraft,
    finishFormDraft,
    restoreCategoryDraft,
    restoreFormDraft,
    renderDraftBanner,
    restoreUnsavedDraft
  };
}
