import { getRuntime } from "../core/runtime.js";

let generatorPromise;
let librariesPromise;
let qrDialogPayload = { title: "", content: "" };

export async function loadQrGenerator() {
  if (!generatorPromise) {
    generatorPromise = import("../../qrcode-generator.js").then((qrModule) => {
      const qrcode = qrModule.default || globalThis.qrcode;
      if (typeof qrcode !== "function") {
        throw new Error("二维码模块加载失败。");
      }
      globalThis.qrcode = qrcode;
      return qrcode;
    }).catch((error) => {
      generatorPromise = undefined;
      throw error;
    });
  }
  return generatorPromise;
}

export async function loadQrLibraries() {
  if (!librariesPromise) {
    librariesPromise = Promise.all([
      loadQrGenerator(),
      import("../../jsQR.js")
    ]).then(([qrcode, decoderModule]) => {
      const jsQR = decoderModule.default || globalThis.jsQR;
      if (typeof qrcode !== "function" || typeof jsQR !== "function") {
        throw new Error("二维码模块加载失败。");
      }
      globalThis.jsQR = jsQR;
      return { qrcode, jsQR };
    }).catch((error) => {
      librariesPromise = undefined;
      throw error;
    });
  }
  return librariesPromise;
}

function buildQrMatrix(text) {
  if (!text || typeof globalThis.qrcode !== "function") {
    return { ok: false, error: "二维码组件未加载，请刷新页面。" };
  }
  if (globalThis.qrcode.stringToBytesFuncs && globalThis.qrcode.stringToBytesFuncs["UTF-8"]) {
    globalThis.qrcode.stringToBytes = globalThis.qrcode.stringToBytesFuncs["UTF-8"];
  }
  for (const level of ["M", "L"]) {
    try {
      const qr = globalThis.qrcode(0, level);
      qr.addData(text, "Byte");
      qr.make();
      return { ok: true, qr };
    } catch {
      // Try the lower error-correction level for long URLs.
    }
  }
  return { ok: false, error: "内容太长，二维码最多容纳约 2000 个字符。" };
}

function drawQrToCanvas(canvas, text) {
  const result = buildQrMatrix(text);
  if (!result.ok) {
    return result;
  }
  const count = result.qr.getModuleCount();
  const quietZone = 4;
  const cellSize = Math.max(3, Math.floor(280 / (count + quietZone * 2)));
  const size = cellSize * (count + quietZone * 2);
  canvas.width = size;
  canvas.height = size;
  canvas.hidden = false;
  const context = canvas.getContext("2d");
  context.fillStyle = "#ffffff";
  context.fillRect(0, 0, size, size);
  context.fillStyle = "#141414";
  for (let row = 0; row < count; row += 1) {
    for (let column = 0; column < count; column += 1) {
      if (result.qr.isDark(row, column)) {
        context.fillRect((column + quietZone) * cellSize, (row + quietZone) * cellSize, cellSize, cellSize);
      }
    }
  }
  return { ok: true };
}

export async function openQrDialog(runtime, label, content) {
  await loadQrGenerator();
  const { elements, showToast, openModal } = runtime;
  if (!elements.qrDialog) {
    return;
  }
  qrDialogPayload = { title: String(label || ""), content: String(content || "") };
  elements.qrCardTitle.textContent = qrDialogPayload.title ? "二维码：" + qrDialogPayload.title : "二维码";
  elements.qrDialogLabel.textContent = qrDialogPayload.title;
  elements.qrDialogUrl.textContent = qrDialogPayload.content.length > 120
    ? qrDialogPayload.content.slice(0, 120) + "…"
    : qrDialogPayload.content;
  const result = drawQrToCanvas(elements.qrCanvas, qrDialogPayload.content);
  if (!result.ok) {
    showToast(result.error || "无法生成二维码。", 4200);
    return;
  }
  openModal(elements.qrDialog);
}

export function closeQrDialog(runtime) {
  if (runtime.elements.qrDialog) {
    runtime.closeModal(runtime.elements.qrDialog);
  }
}

export function downloadQrCanvas(runtime, canvas, filename) {
  try {
    const url = canvas.toDataURL("image/png");
    const link = document.createElement("a");
    link.href = url;
    link.download = filename;
    link.click();
    runtime.showToast("二维码图片已保存。");
  } catch {
    runtime.showToast("保存图片失败，请长按二维码截图保存。", 4200);
  }
}

export function getQrDialogPayload() {
  return { ...qrDialogPayload };
}
