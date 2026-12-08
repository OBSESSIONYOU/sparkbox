import { getRuntime } from "../core/runtime.js";
import { buildBookmarklet, parseCapturePayload, buildReadingNote } from "../core/capture-model.js";
import { canonicalUrlKey } from "../core/url-key.js";

const runtime = getRuntime();
const byId = (id) => document.getElementById(id);
let bound = false;
let requestVersion = 0;
let fetchedAt = "";
let draftId = "new";
let handedOff = false;

function fields() {
  return { title: byId("readingArticleTitle"), url: byId("readingArticleUrl"), text: byId("readingArticleText"), annotation: byId("readingAnnotation") };
}

function draftFields() {
  const input = fields();
  return { title: input.title.value, url: input.url.value, text: input.text.value, annotation: input.annotation.value, fetchedAt };
}

function saveReadingDraft() {
  if (!runtime.state.adminToken || handedOff) return true;
  const saved = runtime.storeEditorDraft("reading", draftId, draftFields());
  if (saved) runtime.renderDraftBanner();
  else byId("readingStatus").textContent = "草稿暂存失败，请复制摘录与批注后再关闭。";
  return saved;
}

function closeReadingDialog() {
  if (!saveReadingDraft()) return false;
  requestVersion += 1;
  runtime.closeModal(byId("readingDialog"));
  return true;
}

function finishHandoff(snapshot, target) {
  if (!target?.open) {
    byId("readingStatus").textContent = "目标编辑器未打开，摘录与批注仍保留在此处。";
    return;
  }
  runtime.discardEditorDraft("reading", draftId, snapshot);
  runtime.renderDraftBanner();
  handedOff = true;
  requestVersion += 1;
  runtime.closeModal(byId("readingDialog"));
}

function bindReadingControls() {
  if (bound) return;
  bound = true;
  byId("closeCaptureHelp").addEventListener("click", () => runtime.closeModal(byId("captureHelpDialog")));
  byId("desktopBookmarklet").addEventListener("click", (event) => {
    event.preventDefault();
    runtime.showToast("请将此按钮拖到书签栏，再在要收藏的网页中使用。");
  });
  byId("copyDesktopBookmarklet").addEventListener("click", () => runtime.copyText(buildBookmarklet(location.href)));
  byId("closeReadingDialog").addEventListener("click", closeReadingDialog);
  byId("readingDialog").addEventListener("close", () => { requestVersion += 1; saveReadingDraft(); });
  byId("readingDialog").addEventListener("cancel", (event) => { event.preventDefault(); closeReadingDialog(); });
  byId("readingForm").addEventListener("submit", (event) => event.preventDefault());
  for (const type of ["input", "change"]) byId("readingForm").addEventListener(type, saveReadingDraft);
  window.addEventListener("beforeunload", (event) => {
    if (byId("readingDialog").open && !saveReadingDraft()) {
      event.preventDefault();
      event.returnValue = "";
    }
  });
  byId("readingArticleText").addEventListener("input", (event) => event.target.setCustomValidity(""));
  byId("fetchArticleButton").addEventListener("click", fetchReadingArticle);
  byId("saveArticleNoteButton").addEventListener("click", () => {
    const input = fields();
    if (!input.url.reportValidity()) return;
    if (!input.text.value.trim()) {
      input.text.setCustomValidity("请先粘贴摘录或提取正文。");
      input.text.reportValidity();
      return;
    }
    if (!runtime.ensureAdminMode()) return;
    try {
      if (!saveReadingDraft()) return;
      const snapshot = draftFields();
      const note = buildReadingNote(snapshot);
      runtime.openNoteDialog(note, { prefill: true, draftId: "new:reading:" + draftId });
      finishHandoff(snapshot, runtime.elements.noteDialog);
    } catch (error) {
      byId("readingStatus").textContent = error.message;
    }
  });
  byId("saveCaptureLinkButton").addEventListener("click", () => {
    const input = fields();
    if (!input.url.reportValidity() || !runtime.ensureAdminMode()) return;
    try {
      if (!saveReadingDraft()) return;
      const snapshot = draftFields();
      const note = buildReadingNote(snapshot);
      const payload = { url: input.url.value, title: input.title.value, note: note.content };
      runtime.openDialog(undefined, { prefill: true, draftId: "new:reading:" + draftId });
      if (!runtime.elements.dialog.open) return;
      runtime.elements.form.elements.url.value = payload.url;
      runtime.elements.form.elements.title.value = payload.title;
      if (payload.title) runtime.markLinkTitleEdited();
      runtime.elements.noteTextarea.value = payload.note;
      runtime.elements.form.elements.visibility.value = "private";
      runtime.elements.form.dispatchEvent(new Event("input", { bubbles: true }));
      finishHandoff(snapshot, runtime.elements.dialog);
    } catch (error) {
      byId("readingStatus").textContent = error.message;
    }
  });
}

async function fetchReadingArticle() {
  const input = fields();
  if (!input.url.reportValidity() || !runtime.ensureAdminMode()) return;
  const version = ++requestVersion;
  const initial = { url: input.url.value, text: input.text.value, title: input.title.value };
  const button = byId("fetchArticleButton");
  button.disabled = true;
  byId("readingStatus").textContent = "正在提取正文…";
  try {
    const body = await runtime.requestJson("/api/article", {
      method: "POST", headers: runtime.adminHeaders(), body: JSON.stringify({ url: initial.url })
    });
    if (version !== requestVersion) return;
    if (input.url.value !== initial.url || input.text.value !== initial.text) {
      byId("readingStatus").textContent = "摘录已被修改，保留你的编辑。需要时可再次提取。";
      return;
    }
    input.text.value = body.article.text;
    input.text.setCustomValidity("");
    input.url.value = body.article.url;
    if (input.title.value === initial.title) input.title.value = body.article.title;
    fetchedAt = body.article.fetchedAt;
    byId("readingStatus").textContent = body.article.truncated
      ? "已保留部分正文，请检查后保存；也可以补充自己的摘录。"
      : "已提取正文，请检查内容后保存为私有笔记。";
    saveReadingDraft();
  } catch (error) {
    if (version === requestVersion) byId("readingStatus").textContent = runtime.getFriendlyErrorMessage(error, "正文提取失败，可手动粘贴摘录。");
  } finally {
    if (version === requestVersion) button.disabled = false;
  }
}

export function openCaptureHelp() {
  bindReadingControls();
  byId("desktopBookmarklet").href = buildBookmarklet(location.href);
  runtime.openModal(byId("captureHelpDialog"));
}

export function openReadingDialog(payload = {}) {
  bindReadingControls();
  if (byId("readingDialog").open && !saveReadingDraft()) return;
  requestVersion += 1;
  draftId = payload.editingId || canonicalUrlKey(payload.url) || "new";
  handedOff = false;
  const draft = runtime.state.adminToken ? runtime.readEditorDraft("reading", draftId) : null;
  const value = draft?.fields || payload;
  fetchedAt = value.fetchedAt || "";
  const input = fields();
  input.title.value = value.title || "";
  input.url.value = value.url || "";
  input.text.value = value.text || "";
  input.text.setCustomValidity("");
  input.annotation.value = value.annotation || "";
  byId("fetchArticleButton").disabled = false;
  byId("saveCaptureLinkButton").hidden = !payload.capture;
  byId("readingStatus").textContent = draft ? "已恢复未转存的摘录与批注，请检查后继续。" : "检查内容后，可保存为私有笔记。";
  runtime.openModal(byId("readingDialog"));
  saveReadingDraft();
  input.text.focus();
}

export function consumeDesktopCapture(hash) {
  const payload = parseCapturePayload(hash);
  if (!payload) {
    runtime.showToast("收藏内容无效或过长，请手动添加网址。");
    return;
  }
  openReadingDialog({ ...payload, capture: true });
}
