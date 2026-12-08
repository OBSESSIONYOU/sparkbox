export const featureName = "notes";

export function createNoteVoiceController(ctx) {
  const { elements, showToast, captureFormDraft } = ctx;
  var noteVoiceRecognition = null;

  function getSpeechRecognition() {
    if (typeof window.webkitSpeechRecognition === "function") {
      return window.webkitSpeechRecognition;
    }
    if (typeof window.SpeechRecognition === "function") {
      return window.SpeechRecognition;
    }
    return null;
  }

  function bindNoteVoiceInput() {
    if (!elements.noteVoiceButton) {
      return;
    }
    if (!getSpeechRecognition()) {
      return;
    }
    elements.noteVoiceButton.hidden = false;
    elements.noteVoiceButton.addEventListener("click", function () {
      if (noteVoiceRecognition) {
        stopNoteVoiceInput();
        return;
      }
      startNoteVoiceInput();
    });
  }

  function setNoteVoiceStatus(text) {
    if (elements.noteVoiceStatus) {
      elements.noteVoiceStatus.textContent = text || "";
      elements.noteVoiceStatus.hidden = !text;
    }
  }

  function startNoteVoiceInput() {
    var Recognition = getSpeechRecognition();
    if (!Recognition || !elements.noteForm || !elements.noteVoiceButton) {
      return;
    }
    var recognition = new Recognition();
    recognition.lang = "zh-CN";
    recognition.continuous = true;
    recognition.interimResults = false;

    recognition.onresult = function (event) {
      if (noteVoiceRecognition !== recognition || elements.noteSubmitButton.disabled || !elements.noteDialog.open) return;
      var textarea = elements.noteForm.elements.content;
      for (var index = event.resultIndex; index < event.results.length; index += 1) {
        if (event.results[index].isFinal) {
          appendVoiceText(String(event.results[index][0].transcript || "").trim());
        }
      }
      textarea.focus();
    };
    recognition.onerror = function (event) {
      var code = String(event.error || "");
      if (code === "not-allowed" || code === "service-not-allowed") {
        showToast("浏览器没有麦克风权限，无法语音输入。", 4200);
      } else if (code === "network") {
        showToast("语音识别需要联网，请检查网络。", 4200);
      } else if (code !== "no-speech" && code !== "aborted") {
        showToast("语音输入中断：" + code, 4200);
      }
    };
    recognition.onend = function () {
      if (noteVoiceRecognition === recognition) {
        noteVoiceRecognition = null;
        setNoteVoiceUi(false);
        setNoteVoiceStatus("语音输入已停止，点按钮继续。");
      }
    };

    noteVoiceRecognition = recognition;
    setNoteVoiceUi(true);
    setNoteVoiceStatus("正在听…再点一次停止。");
    try {
      recognition.start();
    } catch (error) {
      noteVoiceRecognition = null;
      setNoteVoiceUi(false);
      setNoteVoiceStatus("");
    }
  }

  function stopNoteVoiceInput() {
    if (!noteVoiceRecognition) {
      return;
    }
    var recognition = noteVoiceRecognition;
    noteVoiceRecognition = null;
    try {
      recognition.onend = null;
      recognition.onresult = null;
      recognition.stop();
    } catch (error) {
      // 已停止的识别器再次 stop 会抛错，忽略即可。
    }
    setNoteVoiceUi(false);
    setNoteVoiceStatus("");
  }

  function setNoteVoiceUi(active) {
    if (elements.noteVoiceButton) {
      elements.noteVoiceButton.textContent = active ? "⏹ 停止录音" : "🎤 语音输入";
      elements.noteVoiceButton.classList.toggle("is-active", active);
    }
  }

  function appendVoiceText(text) {
    if (!text) {
      return;
    }
    var textarea = elements.noteForm && elements.noteForm.elements.content;
    if (!textarea) {
      return;
    }
    var current = textarea.value;
    if (current && !/\s$/.test(current)) {
      current += "\n";
    }
    textarea.value = current + text;
    captureFormDraft("note");
  }

  return {
    getSpeechRecognition,
    bindNoteVoiceInput,
    setNoteVoiceStatus,
    startNoteVoiceInput,
    stopNoteVoiceInput,
    setNoteVoiceUi,
    appendVoiceText
  };
}

export function createNoteCrudController(ctx) {
  const {
    state,
    elements,
    editorGenerations,
    editorDraftIds,
    MAX_NOTE_LENGTH,
    VISIBILITY_PRIVATE,
    ensureAdminMode,
    normalizeStandaloneNote,
    normalizeNote,
    getSelectedCategory,
    getItemKey,
    getFormDraftFields,
    captureFormDraft,
    setEditorBusy,
    discardEditorDraft,
    closeNoteDialog,
    beginRemoteItemMutation,
    finishRemoteItemMutation,
    addTaxonomyForItem,
    rebuildTaxonomy,
    saveTaxonomy,
    requestJson,
    adminHeaders,
    isAdminAuthError,
    promptForAdminRetry,
    confirmActionDialog,
    getDeleteDetails,
    rememberDeletedItem,
    undoDeletedItem,
    render,
    showToast
  } = ctx;

  async function handleNoteFormSubmit(event) {
    event.preventDefault();

    if (elements.noteSubmitButton.disabled) {
      return;
    }

    if (!ensureAdminMode("保存笔记需要管理员口令。")) {
      return;
    }

    var formData = new FormData(elements.noteForm);
    var noteWasTruncated = String(formData.get("content") || "").length > MAX_NOTE_LENGTH;
    var editing = state.editingNote;
    var noteItem = normalizeStandaloneNote({
      id: editing ? editing.id : "note-" + Date.now(),
      title: formData.get("title"),
      category: getSelectedCategory(elements.noteCategorySelect, elements.noteCategoryCustomInput),
      tags: formData.get("tags"),
      useCase: formData.get("useCase"),
      content: formData.get("content"),
      favorite: formData.get("favorite") === "on",
      visibility: formData.get("visibility"),
      addedAt: editing ? editing.addedAt : new Date().toISOString(),
      source: "remote"
    });

    var submitLabel = editing ? "保存修改" : "保存笔记";
    var editorGeneration = editorGenerations.note;
    var submittedDraftId = editorDraftIds.note;
    var submittedFields = getFormDraftFields(elements.noteForm, "note");
    captureFormDraft("note");
    setEditorBusy("note", true);
    elements.noteSubmitButton.textContent = "保存中…";
    elements.noteForm.setAttribute("aria-busy", "true");
    try {
      var saved = editing ? await updateRemoteNote(noteItem) : await saveRemoteNote(noteItem);
      discardEditorDraft("note", submittedDraftId, submittedFields);
      if (editorGeneration === editorGenerations.note) closeNoteDialog(true);
      render();
      var noteStatus = noteWasTruncated ? "正文超过 20,000 字，已截取；" : "";
      showToast(noteStatus + (saved.visibility === VISIBILITY_PRIVATE ? "笔记已保存为仅自己可见。" : "笔记已公开。"));
    } catch (error) {
      if (error.stale) return;
      showToast(error.message || "保存笔记失败。");
    } finally {
      if (editorGeneration === editorGenerations.note) {
        setEditorBusy("note", false);
        elements.noteSubmitButton.textContent = submitLabel;
      }
    }
  }

  async function saveRemoteNote(noteItem) {
    var body;
    try {
      body = await postRemoteNote(noteItem);
    } catch (error) {
      if (!isAdminAuthError(error) || !promptForAdminRetry("管理员口令不正确，请重新输入后继续保存。")) {
        throw error;
      }
      body = await postRemoteNote(noteItem);
    }
    return replaceRemoteNote(body.note);
  }

  async function updateRemoteNote(noteItem) {
    var mutation = beginRemoteItemMutation("note", noteItem.id);
    try {
      var body;
      try {
        body = await putRemoteNote(noteItem);
      } catch (error) {
        if (!isAdminAuthError(error) || !promptForAdminRetry("管理员口令不正确，请重新输入后继续保存。")) {
          throw error;
        }
        body = await putRemoteNote(noteItem);
      }
      return replaceRemoteNote(body.note);
    } finally {
      finishRemoteItemMutation(mutation);
    }
  }

  function replaceRemoteNote(note) {
    var saved = normalizeStandaloneNote(Object.assign({}, note, { source: "remote" }));
    state.notes = state.notes
      .filter(function (item) {
        return item.id !== saved.id;
      })
      .concat(saved);
    rebuildTaxonomy();
    addTaxonomyForItem(saved);
    saveTaxonomy();
    return saved;
  }

  function postRemoteNote(noteItem) {
    return requestJson("/api/notes", {
      method: "POST",
      headers: adminHeaders(),
      body: JSON.stringify(noteItem)
    });
  }

  function putRemoteNote(noteItem) {
    return requestJson("/api/notes/" + encodeURIComponent(noteItem.id), {
      method: "PUT",
      headers: adminHeaders(),
      body: JSON.stringify(noteItem)
    });
  }

  function handleNoteImport(file) {
    if (!file) {
      return;
    }

    var lowerName = String(file.name || "").toLowerCase();
    var isTextNote =
      lowerName.endsWith(".txt") ||
      lowerName.endsWith(".md") ||
      file.type === "text/plain" ||
      file.type === "text/markdown";

    if (!isTextNote) {
      setNoteImportStatus("只支持 .txt 或 .md 文本文件。", "error");
      elements.noteImportInput.value = "";
      return;
    }

    var importGeneration = editorGenerations.link;
    var reader = new FileReader();
    reader.addEventListener("load", function () {
      if (importGeneration !== editorGenerations.link || !elements.dialog.open || elements.linkSubmitButton.disabled) return;
      var text = normalizeNote(reader.result);
      elements.noteTextarea.value = text;
      captureFormDraft("link");
      setNoteImportStatus(
        text.length >= MAX_NOTE_LENGTH ? "已导入并截断到 20,000 字。" : "笔记已导入。",
        text.length >= MAX_NOTE_LENGTH ? "warning" : "success"
      );
      elements.noteImportInput.value = "";
      elements.noteTextarea.focus();
    });
    reader.addEventListener("error", function () {
      setNoteImportStatus("读取文件失败。", "error");
      elements.noteImportInput.value = "";
    });
    reader.readAsText(file);
  }

  function setNoteImportStatus(message, type) {
    elements.noteImportStatus.hidden = !message;
    elements.noteImportStatus.textContent = message;
    elements.noteImportStatus.dataset.type = type || "";
  }

  async function removeRemoteNote(noteItem) {
    var confirmed = await confirmActionDialog({
      title: "删除云端笔记",
      message: "删除后会先放入本机最近删除；可在提示条里立即撤销，或在管理员面板里稍后恢复。",
      details: getDeleteDetails(noteItem),
      confirmText: "删除",
      danger: true
    });
    if (!confirmed) {
      return false;
    }

    try {
      try {
        await deleteRemoteNote(noteItem);
      } catch (error) {
        if (!isAdminAuthError(error) || !promptForAdminRetry("管理员口令不正确，请重新输入后继续删除。")) {
          throw error;
        }
        await deleteRemoteNote(noteItem);
      }
      state.notes = state.notes.filter(function (item) {
        return item.id !== noteItem.id;
      });
      var deletedNoteSnapshot = rememberDeletedItem(noteItem);
      state.selectedItems.delete(getItemKey(noteItem));
      rebuildTaxonomy();
      render();
      showToast("云端笔记已删除。", 6000, {
        label: "撤销",
        onClick: function () {
          void undoDeletedItem(deletedNoteSnapshot);
        }
      });
      return true;
    } catch (error) {
      showToast(error.message || "删除笔记失败。");
      return false;
    }
  }

  async function handleNoteDialogDelete() {
    var editing = state.editingNote;
    if (!editing) {
      return;
    }

    var editorGeneration = editorGenerations.note;
    var draftId = editorDraftIds.note;
    var draftFields = getFormDraftFields(elements.noteForm, "note");
    var removed = await removeRemoteNote(editing);
    if (removed) {
      if (editorGeneration === editorGenerations.note) closeNoteDialog(true);
      else if (!state.editingNote || editorDraftIds.note !== draftId) discardEditorDraft("note", draftId, draftFields);
    }
  }

  function deleteRemoteNote(noteItem) {
    return requestJson("/api/notes/" + encodeURIComponent(noteItem.id), {
      method: "DELETE",
      headers: adminHeaders()
    });
  }

  return {
    handleNoteFormSubmit,
    saveRemoteNote,
    updateRemoteNote,
    handleNoteImport,
    setNoteImportStatus,
    removeRemoteNote,
    handleNoteDialogDelete
  };
}
