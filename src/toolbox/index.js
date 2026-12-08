import { getRuntime } from "../core/runtime.js";

const runtime = getRuntime();

// The focus timer is a toolbox-local session: it must not depend on runtime
// closure variables that are not part of the shared runtime export.
const focusTimer = { mode: "focus", remainingSeconds: 0, running: false, intervalId: null };

const {
  TOOLBOX_2FA_KEY,
  TOOLBOX_TOOLS,
  VISIBILITY_PRIVATE,
  base32Decode,
  clampNumber,
  closeModal,
  copyText,
  elements,
  ensureAdminMode,
  ensureLazyFeature,
  formatTotpCode,
  generateTotpCodeSync,
  getCountdownDaysLeft,
  getNextCountdownDate,
  getToolById,
  getTotpProgress,
  getTotpRemainingSeconds,
  loadLazyFeature,
  normalizeName,
  normalizeNote,
  normalizeStandaloneNote,
  normalizeTimerSettings,
  openModal,
  recordToolOpen,
  render,
  renderTextWithMarks,
  saveDailyChecklist,
  saveRemoteNote,
  saveTimerSettings,
  saveToolCountdowns,
  setToolStatus,
  showToast,
  state
} = runtime;

  function openToolboxPanel() {
    if (!state.lazyFeatures.toolbox) {
      return ensureLazyFeature("toolbox", elements.openToolboxButton, openToolboxPanel);
    }
    state.activeToolId = "";
    renderToolboxDialog();
    openModal(elements.toolboxDialog);
  }

  function renderToolboxPanel() {
    if (!elements.toolboxDialogBody) {
      return;
    }

    elements.toolboxDialogTitle.textContent = "百宝箱";
    elements.toolboxDialogBody.replaceChildren();
    var panel = document.createElement("div");
    panel.className = "toolbox-home";
    panel.innerHTML =
      '<div class="toolbox-home-head">' +
        '<p>几个打开就能用的小工具，临时数据只保存在当前浏览器。也可以用 Ctrl + K 直接搜索工具。</p>' +
      '</div>' +
      '<div class="toolbox-grid"></div>';
    var grid = panel.querySelector(".toolbox-grid");
    TOOLBOX_TOOLS.forEach(function (tool) {
      var card = document.createElement("article");
      card.className = "tool-card";
      card.innerHTML =
        '<div class="tool-card-top"><span class="tool-card-icon"></span><span class="type-mark">本地</span></div>' +
        '<h3></h3><p></p><button class="button subtle" type="button">打开工具</button>';
      card.querySelector(".tool-card-icon").textContent = tool.icon;
      card.querySelector("h3").textContent = tool.title;
      card.querySelector("p").textContent = tool.summary;
      card.querySelector("button").addEventListener("click", function () {
        openToolboxTool(tool.id);
      });
      grid.append(card);
    });
    elements.toolboxDialogBody.append(panel);
  }

  function openToolboxTool(id) {
    var tool = getToolById(id);
    if (!tool) {
      showToast("这个工具暂时不可用。");
      return;
    }

    state.activeToolId = tool.id;
    recordToolOpen(tool);
    renderToolboxDialog();
    openModal(elements.toolboxDialog);
  }

  function closeToolboxDialog() {
    stopToolboxTotpInterval();
    closeModal(elements.toolboxDialog);
  }

  function renderToolboxDialog() {
    if (!elements.toolboxDialogBody) {
      return;
    }

    if (!state.activeToolId) {
      renderToolboxPanel();
      return;
    }

    var tool = getToolById(state.activeToolId);
    if (!tool) {
      state.activeToolId = "";
      renderToolboxPanel();
      return;
    }

    state.activeToolId = tool.id;
    elements.toolboxDialogTitle.textContent = tool.title;
    elements.toolboxDialogBody.replaceChildren();

    if (tool.id === "text-cleaner") {
      renderTextCleanerTool();
    } else if (tool.id === "json-formatter") {
      renderJsonFormatterTool();
    } else if (tool.id === "url-tool") {
      renderUrlTool();
    } else if (tool.id === "password-generator") {
      renderPasswordGeneratorTool();
    } else if (tool.id === "focus-timer") {
      renderFocusTimerTool();
    } else if (tool.id === "daily-checklist") {
      renderDailyChecklistTool();
    } else if (tool.id === "qr-generator") {
      ensureLazyFeature("qr", elements.toolboxDialogBody, function () {
        return loadLazyFeature("qr").then(function (module) {
          return module.loadQrLibraries();
        }).then(renderQrGeneratorTool);
      });
    } else if (tool.id === "countdown-days") {
      renderCountdownDaysTool();
    } else if (tool.id === "image-compress") {
      renderImageCompressTool();
    } else if (tool.id === "unit-convert") {
      renderUnitConvertTool();
    } else if (tool.id === "base64-tool") {
      renderBase64Tool();
    } else if (tool.id === "text-diff") {
      renderTextDiffTool();
    } else if (tool.id === "color-tool") {
      renderColorTool();
    } else if (tool.id === "regex-tool") {
      renderRegexTool();
    } else if (tool.id === "totp-manager") {
      renderTotpManagerTool();
    }
  }

  function setToolboxBody(html) {
    elements.toolboxDialogBody.innerHTML =
      '<div class="toolbox-dialog-nav">' +
        '<button class="text-button" id="toolboxBackButton" type="button">← 返回百宝箱</button>' +
      '</div>' +
      html;
    var back = elements.toolboxDialogBody.querySelector("#toolboxBackButton");
    if (back) {
      back.addEventListener("click", openToolboxPanel);
    }
    return elements.toolboxDialogBody;
  }

  function renderTextCleanerTool() {
    var body = setToolboxBody(
      '<div class="tool-workbench">' +
        '<div class="tool-two-column">' +
          '<label><span>原文</span><textarea id="toolTextInput" rows="10" placeholder="把需要整理的文本粘贴到这里"></textarea></label>' +
          '<label><span>结果</span><textarea id="toolTextOutput" class="tool-output" rows="10" readonly></textarea></label>' +
        '</div>' +
        '<div class="tool-options">' +
          '<label><input id="toolTrimLines" type="checkbox" checked> 去首尾空格</label>' +
          '<label><input id="toolCollapseBlank" type="checkbox" checked> 合并多余空行</label>' +
          '<label><input id="toolDeduplicateLines" type="checkbox"> 去重复行</label>' +
        '</div>' +
        '<div class="tool-actions">' +
          '<button class="button primary" id="toolCleanText" type="button">净化文本</button>' +
          '<button class="button subtle" id="toolCopyText" type="button">复制结果</button>' +
          '<button class="button subtle" id="toolSaveTextNote" type="button">保存为私有笔记</button>' +
        '</div>' +
      '</div>'
    );
    var input = body.querySelector("#toolTextInput");
    var output = body.querySelector("#toolTextOutput");

    function cleanText() {
      var lines = input.value.replace(/\r\n?/g, "\n").split("\n");
      if (body.querySelector("#toolTrimLines").checked) {
        lines = lines.map(function (line) {
          return line.trim();
        });
      }
      if (body.querySelector("#toolCollapseBlank").checked) {
        lines = collapseBlankLines(lines);
      }
      if (body.querySelector("#toolDeduplicateLines").checked) {
        lines = uniqueLines(lines);
      }
      output.value = lines.join("\n").trim();
    }

    body.querySelector("#toolCleanText").addEventListener("click", cleanText);
    body.querySelector("#toolCopyText").addEventListener("click", function () {
      copyText(output.value);
    });
    body.querySelector("#toolSaveTextNote").addEventListener("click", function () {
      saveToolResultAsPrivateNote("文本净化器结果", output.value, ["工具", "文本"]);
    });
    input.addEventListener("input", cleanText);
    input.focus();
  }

  function collapseBlankLines(lines) {
    var result = [];
    var previousBlank = false;
    lines.forEach(function (line) {
      var isBlank = !line.trim();
      if (isBlank && previousBlank) {
        return;
      }
      result.push(line);
      previousBlank = isBlank;
    });
    return result;
  }

  function uniqueLines(lines) {
    var seen = new Set();
    return lines.filter(function (line) {
      var key = line.trim();
      if (!key || seen.has(key)) {
        return !key;
      }
      seen.add(key);
      return true;
    });
  }

  function renderJsonFormatterTool() {
    var body = setToolboxBody(
      '<div class="tool-workbench">' +
        '<div class="tool-two-column">' +
          '<label><span>JSON 输入</span><textarea id="toolJsonInput" rows="10" placeholder=\'{"name":"obsession"}\'></textarea></label>' +
          '<label><span>结果</span><textarea id="toolJsonOutput" class="tool-output" rows="10" readonly></textarea></label>' +
        '</div>' +
        '<p class="tool-status" id="toolJsonStatus" hidden></p>' +
        '<div class="tool-actions">' +
          '<button class="button primary" id="toolFormatJson" type="button">格式化</button>' +
          '<button class="button subtle" id="toolMinifyJson" type="button">压缩</button>' +
          '<button class="button subtle" id="toolCopyJson" type="button">复制结果</button>' +
          '<button class="button subtle" id="toolSaveJsonNote" type="button">保存为私有笔记</button>' +
        '</div>' +
      '</div>'
    );
    var input = body.querySelector("#toolJsonInput");
    var output = body.querySelector("#toolJsonOutput");
    var status = body.querySelector("#toolJsonStatus");

    function transformJson(space) {
      try {
        output.value = JSON.stringify(JSON.parse(input.value), null, space);
        setToolStatus(status, "JSON 已整理。", "success");
      } catch (error) {
        setToolStatus(status, "JSON 解析失败：" + error.message, "error");
      }
    }

    body.querySelector("#toolFormatJson").addEventListener("click", function () {
      transformJson(2);
    });
    body.querySelector("#toolMinifyJson").addEventListener("click", function () {
      transformJson(0);
    });
    body.querySelector("#toolCopyJson").addEventListener("click", function () {
      copyText(output.value);
    });
    body.querySelector("#toolSaveJsonNote").addEventListener("click", function () {
      saveToolResultAsPrivateNote("JSON 整理结果", output.value, ["工具", "JSON"]);
    });
    input.focus();
  }

  function renderUrlTool() {
    var body = setToolboxBody(
      '<div class="tool-workbench">' +
        '<label><span>URL 或文本</span><textarea id="toolUrlInput" rows="4" placeholder="https://example.com/path?q=obsession"></textarea></label>' +
        '<label><span>结果</span><textarea id="toolUrlOutput" class="tool-output" rows="9" readonly></textarea></label>' +
        '<p class="tool-status" id="toolUrlStatus" hidden></p>' +
        '<div class="tool-actions">' +
          '<button class="button primary" id="toolEncodeUrl" type="button">编码</button>' +
          '<button class="button subtle" id="toolDecodeUrl" type="button">解码</button>' +
          '<button class="button subtle" id="toolParseUrl" type="button">解析 URL</button>' +
          '<button class="button subtle" id="toolCopyUrl" type="button">复制结果</button>' +
        '</div>' +
      '</div>'
    );
    var input = body.querySelector("#toolUrlInput");
    var output = body.querySelector("#toolUrlOutput");
    var status = body.querySelector("#toolUrlStatus");

    body.querySelector("#toolEncodeUrl").addEventListener("click", function () {
      output.value = encodeURIComponent(input.value);
      setToolStatus(status, "已编码。", "success");
    });
    body.querySelector("#toolDecodeUrl").addEventListener("click", function () {
      try {
        output.value = decodeURIComponent(input.value);
        setToolStatus(status, "已解码。", "success");
      } catch (error) {
        setToolStatus(status, "解码失败：" + error.message, "error");
      }
    });
    body.querySelector("#toolParseUrl").addEventListener("click", function () {
      try {
        output.value = parseUrlForDisplay(input.value);
        setToolStatus(status, "URL 已解析。", "success");
      } catch (error) {
        setToolStatus(status, "URL 解析失败：" + error.message, "error");
      }
    });
    body.querySelector("#toolCopyUrl").addEventListener("click", function () {
      copyText(output.value);
    });
    input.focus();
  }

  function parseUrlForDisplay(value) {
    var raw = String(value || "").trim();
    var parsed = new URL(raw.includes("://") ? raw : "https://" + raw);
    var lines = [
      "协议: " + parsed.protocol.replace(":", ""),
      "域名: " + parsed.hostname,
      "端口: " + (parsed.port || "默认"),
      "路径: " + (parsed.pathname || "/")
    ];
    if (parsed.search) {
      lines.push("查询参数:");
      parsed.searchParams.forEach(function (paramValue, key) {
        lines.push("  " + key + " = " + paramValue);
      });
    } else {
      lines.push("查询参数: 无");
    }
    if (parsed.hash) {
      lines.push("锚点: " + parsed.hash.slice(1));
    }
    return lines.join("\n");
  }

  function renderPasswordGeneratorTool() {
    var body = setToolboxBody(
      '<div class="tool-workbench">' +
        '<div class="tool-inline-grid">' +
          '<label><span>长度</span><input id="toolPasswordLength" type="number" min="6" max="64" value="16"></label>' +
          '<label><span>结果</span><input id="toolPasswordOutput" class="tool-output" readonly></label>' +
        '</div>' +
        '<div class="tool-options">' +
          '<label><input id="toolPasswordLower" type="checkbox" checked> 小写</label>' +
          '<label><input id="toolPasswordUpper" type="checkbox" checked> 大写</label>' +
          '<label><input id="toolPasswordNumbers" type="checkbox" checked> 数字</label>' +
          '<label><input id="toolPasswordSymbols" type="checkbox" checked> 符号</label>' +
        '</div>' +
        '<p class="tool-status" id="toolPasswordStatus" hidden></p>' +
        '<div class="tool-actions">' +
          '<button class="button primary" id="toolGeneratePassword" type="button">生成密码</button>' +
          '<button class="button subtle" id="toolCopyPassword" type="button">复制密码</button>' +
        '</div>' +
      '</div>'
    );
    var output = body.querySelector("#toolPasswordOutput");
    var status = body.querySelector("#toolPasswordStatus");

    function generate() {
      var password = generatePasswordFromOptions(body);
      if (!password) {
        setToolStatus(status, "至少选择一种字符类型。", "error");
        return;
      }
      output.value = password;
      setToolStatus(status, "密码已生成，只在当前页面显示。", "success");
    }

    body.querySelector("#toolGeneratePassword").addEventListener("click", generate);
    body.querySelector("#toolCopyPassword").addEventListener("click", function () {
      copyText(output.value);
    });
    generate();
  }

  function generatePasswordFromOptions(body) {
    var length = clampNumber(body.querySelector("#toolPasswordLength").value, 6, 64, 16);
    var groups = [];
    if (body.querySelector("#toolPasswordLower").checked) {
      groups.push("abcdefghijklmnopqrstuvwxyz");
    }
    if (body.querySelector("#toolPasswordUpper").checked) {
      groups.push("ABCDEFGHIJKLMNOPQRSTUVWXYZ");
    }
    if (body.querySelector("#toolPasswordNumbers").checked) {
      groups.push("0123456789");
    }
    if (body.querySelector("#toolPasswordSymbols").checked) {
      groups.push("!@#$%^&*()-_=+[]{};:,.?");
    }
    if (!groups.length) {
      return "";
    }

    var pool = groups.join("");
    var chars = groups.map(function (group) {
      return group[randomInteger(group.length)];
    });
    while (chars.length < length) {
      chars.push(pool[randomInteger(pool.length)]);
    }
    return shuffleArray(chars).join("");
  }

  function randomInteger(max) {
    if (window.crypto && window.crypto.getRandomValues) {
      var buffer = new Uint32Array(1);
      window.crypto.getRandomValues(buffer);
      return buffer[0] % max;
    }
    return Math.floor(Math.random() * max);
  }

  function shuffleArray(values) {
    var result = values.slice();
    for (var index = result.length - 1; index > 0; index -= 1) {
      var swapIndex = randomInteger(index + 1);
      var temp = result[index];
      result[index] = result[swapIndex];
      result[swapIndex] = temp;
    }
    return result;
  }

  function renderFocusTimerTool() {
    var body = setToolboxBody(
      '<div class="tool-workbench">' +
        '<div class="timer-display" id="toolTimerDisplay">25:00</div>' +
        '<div class="tool-inline-grid">' +
          '<label><span>专注分钟</span><input id="toolFocusMinutes" type="number" min="1" max="180"></label>' +
          '<label><span>休息分钟</span><input id="toolBreakMinutes" type="number" min="1" max="60"></label>' +
        '</div>' +
        '<div class="tool-options">' +
          '<label><input name="timerMode" value="focus" type="radio"> 专注</label>' +
          '<label><input name="timerMode" value="break" type="radio"> 休息</label>' +
        '</div>' +
        '<div class="tool-actions">' +
          '<button class="button primary" id="toolTimerStart" type="button">开始</button>' +
          '<button class="button subtle" id="toolTimerPause" type="button">暂停</button>' +
          '<button class="button subtle" id="toolTimerReset" type="button">重置</button>' +
        '</div>' +
        '<p class="tool-status">计时器只在当前浏览器运行，刷新后保留分钟设置。</p>' +
      '</div>'
    );
    if (!focusTimer.remainingSeconds) {
      focusTimer.remainingSeconds = getTimerDurationSeconds(focusTimer.mode);
    }
    body.querySelector("#toolFocusMinutes").value = state.timerSettings.focusMinutes;
    body.querySelector("#toolBreakMinutes").value = state.timerSettings.breakMinutes;
    body.querySelector('input[name="timerMode"][value="' + focusTimer.mode + '"]').checked = true;

    body.querySelector("#toolFocusMinutes").addEventListener("change", saveTimerInputs);
    body.querySelector("#toolBreakMinutes").addEventListener("change", saveTimerInputs);
    Array.prototype.forEach.call(body.querySelectorAll('input[name="timerMode"]'), function (input) {
      input.addEventListener("change", function () {
        setFocusTimerMode(input.value);
      });
    });
    body.querySelector("#toolTimerStart").addEventListener("click", startFocusTimer);
    body.querySelector("#toolTimerPause").addEventListener("click", pauseFocusTimer);
    body.querySelector("#toolTimerReset").addEventListener("click", resetFocusTimer);
    syncFocusTimerDisplay();
  }

  function saveTimerInputs() {
    state.timerSettings = normalizeTimerSettings({
      focusMinutes: document.getElementById("toolFocusMinutes").value,
      breakMinutes: document.getElementById("toolBreakMinutes").value
    });
    saveTimerSettings();
    if (!focusTimer.running) {
      focusTimer.remainingSeconds = getTimerDurationSeconds(focusTimer.mode);
    }
    syncFocusTimerDisplay();
  }

  function setFocusTimerMode(mode) {
    focusTimer.mode = mode === "break" ? "break" : "focus";
    focusTimer.remainingSeconds = getTimerDurationSeconds(focusTimer.mode);
    syncFocusTimerDisplay();
  }

  function getTimerDurationSeconds(mode) {
    return (mode === "break" ? state.timerSettings.breakMinutes : state.timerSettings.focusMinutes) * 60;
  }

  function startFocusTimer() {
    if (focusTimer.running) {
      return;
    }
    focusTimer.running = true;
    focusTimer.intervalId = window.setInterval(tickFocusTimer, 1000);
    syncFocusTimerDisplay();
  }

  function pauseFocusTimer() {
    focusTimer.running = false;
    if (focusTimer.intervalId) {
      window.clearInterval(focusTimer.intervalId);
      focusTimer.intervalId = null;
    }
    syncFocusTimerDisplay();
  }

  function resetFocusTimer() {
    pauseFocusTimer();
    focusTimer.remainingSeconds = getTimerDurationSeconds(focusTimer.mode);
    syncFocusTimerDisplay();
  }

  function tickFocusTimer() {
    focusTimer.remainingSeconds = Math.max(0, focusTimer.remainingSeconds - 1);
    if (focusTimer.remainingSeconds === 0) {
      var nextMode = focusTimer.mode === "focus" ? "break" : "focus";
      pauseFocusTimer();
      showToast(focusTimer.mode === "focus" ? "专注完成，休息一下。" : "休息结束，继续开工。");
      focusTimer.mode = nextMode;
      focusTimer.remainingSeconds = getTimerDurationSeconds(nextMode);
    }
    syncFocusTimerDisplay();
  }

  function syncFocusTimerDisplay() {
    var display = document.getElementById("toolTimerDisplay");
    if (display) {
      display.textContent = formatSeconds(focusTimer.remainingSeconds);
    }
    var modeInput = document.querySelector('input[name="timerMode"][value="' + focusTimer.mode + '"]');
    if (modeInput) {
      modeInput.checked = true;
    }
  }

  function formatSeconds(totalSeconds) {
    var minutes = Math.floor(totalSeconds / 60);
    var seconds = totalSeconds % 60;
    return String(minutes).padStart(2, "0") + ":" + String(seconds).padStart(2, "0");
  }

  function renderDailyChecklistTool() {
    var body = setToolboxBody(
      '<div class="tool-workbench">' +
        '<form class="checklist-form" id="toolChecklistForm">' +
          '<label class="visually-hidden" for="toolChecklistInput">新增待办</label>' +
          '<input id="toolChecklistInput" autocomplete="off" placeholder="写下一件今天要处理的小事">' +
          '<button class="button primary" type="submit">添加</button>' +
        '</form>' +
        '<div class="checklist-list" id="toolChecklistList"></div>' +
        '<div class="tool-actions">' +
          '<button class="button subtle" id="toolClearDone" type="button">清空完成项</button>' +
          '<button class="button subtle" id="toolSaveChecklistNote" type="button">保存为私有笔记</button>' +
        '</div>' +
      '</div>'
    );

    function renderItems() {
      var list = body.querySelector("#toolChecklistList");
      var items = getTodayChecklist();
      list.replaceChildren();
      if (!items.length) {
        var empty = document.createElement("p");
        empty.className = "tool-status";
        empty.textContent = "今天还没有待办。";
        list.append(empty);
        return;
      }
      items.forEach(function (item) {
        var row = document.createElement("div");
        row.className = "checklist-item";
        row.innerHTML =
          '<label><input type="checkbox"><span></span></label><button class="text-button danger-button" type="button">删除</button>';
        row.querySelector("input").checked = Boolean(item.done);
        row.querySelector("span").textContent = item.text;
        row.classList.toggle("is-done", Boolean(item.done));
        row.querySelector("input").addEventListener("change", function (event) {
          item.done = event.target.checked;
          saveDailyChecklist();
          renderItems();
        });
        row.querySelector("button").addEventListener("click", function () {
          setTodayChecklist(
            getTodayChecklist().filter(function (candidate) {
              return candidate.id !== item.id;
            })
          );
          renderItems();
        });
        list.append(row);
      });
    }

    body.querySelector("#toolChecklistForm").addEventListener("submit", function (event) {
      event.preventDefault();
      var input = body.querySelector("#toolChecklistInput");
      var text = normalizeName(input.value);
      if (!text) {
        return;
      }
      var items = getTodayChecklist().concat({
        id: "todo-" + Date.now() + "-" + Math.random().toString(16).slice(2),
        text: text,
        done: false
      });
      setTodayChecklist(items);
      input.value = "";
      renderItems();
    });
    body.querySelector("#toolClearDone").addEventListener("click", function () {
      setTodayChecklist(
        getTodayChecklist().filter(function (item) {
          return !item.done;
        })
      );
      renderItems();
    });
    body.querySelector("#toolSaveChecklistNote").addEventListener("click", function () {
      saveToolResultAsPrivateNote("今日清单 " + getLocalDateKey(), getChecklistNoteText(), ["工具", "清单"]);
    });
    renderItems();
    body.querySelector("#toolChecklistInput").focus();
  }

  function renderQrGeneratorTool() {
    var body = setToolboxBody(
      '<div class="tool-workbench">' +
        '<label><span>网址或文字</span><textarea id="toolQrInput" rows="4" placeholder="粘贴网址或任意文字，下面的二维码会实时更新"></textarea></label>' +
        '<div class="qr-tool-preview">' +
          '<canvas id="toolQrCanvas" width="280" height="280" role="img" aria-label="二维码预览"></canvas>' +
          '<p class="tool-status" id="toolQrStatus"></p>' +
        '</div>' +
        '<div class="tool-actions">' +
          '<button class="button subtle" id="toolQrDownload" type="button">保存图片</button>' +
        '</div>' +
      '</div>'
    );
    var input = body.querySelector("#toolQrInput");
    var canvas = body.querySelector("#toolQrCanvas");
    var status = body.querySelector("#toolQrStatus");

    function refresh() {
      var text = input.value.trim();
      var result = drawQrToCanvas(canvas, text);
      if (!text) {
        status.textContent = "输入内容后自动生成二维码。";
        canvas.hidden = true;
        return;
      }
      canvas.hidden = false;
      if (result.ok) {
        status.textContent = "共 " + result.moduleCount + " × " + result.moduleCount + " 模块，可直接截图或保存。";
      } else {
        status.textContent = result.error || "内容太长，无法生成二维码。";
      }
    }

    body.querySelector("#toolQrDownload").addEventListener("click", function () {
      if (canvas.hidden) {
        showToast("请先输入要生成二维码的内容。");
        return;
      }
      downloadQrCanvas(canvas, "obsession-qrcode.png");
    });
    input.addEventListener("input", refresh);
    refresh();
    input.focus();
  }

  function buildQrMatrix(text) {
    if (!text) {
      return { ok: false, error: "" };
    }
    if (typeof window.qrcode !== "function") {
      return { ok: false, error: "二维码组件未加载，请刷新页面。" };
    }

    if (window.qrcode.stringToBytesFuncs && window.qrcode.stringToBytesFuncs["UTF-8"]) {
      window.qrcode.stringToBytes = window.qrcode.stringToBytesFuncs["UTF-8"];
    }

    var levels = ["M", "L"];
    for (var index = 0; index < levels.length; index += 1) {
      try {
        var qr = window.qrcode(0, levels[index]);
        qr.addData(text, "Byte");
        qr.make();
        return { ok: true, qr: qr };
      } catch (error) {
        // 尝试更低的纠错级别以容纳更长内容。
      }
    }
    return { ok: false, error: "内容太长，二维码最多容纳约 2000 个字符。" };
  }

  function drawQrToCanvas(canvas, text) {
    var result = buildQrMatrix(text);
    if (!result.ok) {
      return result;
    }

    var count = result.qr.getModuleCount();
    var quietZone = 4;
    var cellSize = Math.max(3, Math.floor(280 / (count + quietZone * 2)));
    var size = cellSize * (count + quietZone * 2);
    canvas.width = size;
    canvas.height = size;
    canvas.hidden = false;
    var context = canvas.getContext("2d");
    context.fillStyle = "#ffffff";
    context.fillRect(0, 0, size, size);
    context.fillStyle = "#141414";
    for (var row = 0; row < count; row += 1) {
      for (var column = 0; column < count; column += 1) {
        if (result.qr.isDark(row, column)) {
          context.fillRect((column + quietZone) * cellSize, (row + quietZone) * cellSize, cellSize, cellSize);
        }
      }
    }
    return { ok: true, moduleCount: count };
  }

  function downloadQrCanvas(canvas, filename) {
    try {
      var url = canvas.toDataURL("image/png");
      var link = document.createElement("a");
      link.href = url;
      link.download = filename;
      link.click();
      showToast("二维码图片已保存。");
    } catch (error) {
      showToast("保存图片失败，请长按二维码截图保存。", 4200);
    }
  }

  function renderCountdownDaysTool() {
    var body = setToolboxBody(
      '<div class="tool-workbench">' +
        '<form class="countdown-form" id="toolCountdownForm">' +
          '<label><span>名称</span><input id="toolCountdownTitle" autocomplete="off" maxlength="40" placeholder="比如：考研、项目上线、妈妈的生日"></label>' +
          '<label><span>日期</span><input id="toolCountdownDate" type="date" required></label>' +
          '<label class="checkbox-line"><input id="toolCountdownYearly" type="checkbox"> 每年重复（生日/纪念日）</label>' +
          '<button class="button primary" type="submit">添加倒数日</button>' +
        '</form>' +
        '<div class="countdown-list" id="toolCountdownList"></div>' +
      '</div>'
    );
    var list = body.querySelector("#toolCountdownList");

    function renderItems() {
      var today = new Date();
      today = new Date(today.getFullYear(), today.getMonth(), today.getDate());
      var items = state.toolCountdowns
        .slice()
        .map(function (item) {
          return { item: item, daysLeft: getCountdownDaysLeft(item, today) };
        })
        .sort(function (left, right) {
          return left.daysLeft - right.daysLeft;
        });

      list.replaceChildren();
      if (!items.length) {
        var empty = document.createElement("p");
        empty.className = "tool-status";
        empty.textContent = "还没有倒数日，加一个试试。";
        list.append(empty);
        return;
      }

      items.forEach(function (entry) {
        var item = entry.item;
        var daysLeft = entry.daysLeft;
        var target = getNextCountdownDate(item, today);
        var row = document.createElement("div");
        row.className = "countdown-item" + (daysLeft === 0 ? " is-today" : "");
        var dayText = daysLeft === 0
          ? "就是今天"
          : daysLeft > 0
            ? "还有 " + daysLeft + " 天"
            : "已过去 " + -daysLeft + " 天";
        row.innerHTML =
          '<div class="countdown-info">' +
            '<strong></strong>' +
            '<span class="countdown-days"></span>' +
            '<span class="countdown-date"></span>' +
          '</div>' +
          '<button class="text-button danger-button" type="button">删除</button>';
        row.querySelector("strong").textContent = item.title + (item.repeatYearly ? "（每年）" : "");
        row.querySelector(".countdown-days").textContent = dayText;
        row.querySelector(".countdown-date").textContent =
          (item.repeatYearly ? "下次：" : "日期：") + target.getFullYear() + "-" + String(target.getMonth() + 1).padStart(2, "0") + "-" + String(target.getDate()).padStart(2, "0");
        row.querySelector("button").addEventListener("click", function () {
          state.toolCountdowns = state.toolCountdowns.filter(function (candidate) {
            return candidate.id !== item.id;
          });
          saveToolCountdowns();
          renderItems();
        });
        list.append(row);
      });
    }

    body.querySelector("#toolCountdownForm").addEventListener("submit", function (event) {
      event.preventDefault();
      var titleInput = body.querySelector("#toolCountdownTitle");
      var dateInput = body.querySelector("#toolCountdownDate");
      var title = normalizeName(titleInput.value);
      var date = dateInput.value;
      if (!title) {
        showToast("请填写倒数日名称。");
        titleInput.focus();
        return;
      }
      if (!/^\d{4}-\d{2}-\d{2}$/.test(date)) {
        showToast("请选择一个有效日期。");
        dateInput.focus();
        return;
      }
      state.toolCountdowns.push({
        id: "countdown-" + Date.now() + "-" + Math.random().toString(16).slice(2),
        title: title,
        date: date,
        repeatYearly: Boolean(body.querySelector("#toolCountdownYearly").checked)
      });
      saveToolCountdowns();
      titleInput.value = "";
      dateInput.value = "";
      body.querySelector("#toolCountdownYearly").checked = false;
      renderItems();
      showToast("倒数日已添加。");
    });

    renderItems();
    body.querySelector("#toolCountdownTitle").focus();
  }

  function renderImageCompressTool() {
    var body = setToolboxBody(
      '<div class="tool-workbench">' +
        '<label><span>选择图片（PNG/JPG/WebP）</span><input id="toolImageFile" type="file" accept="image/png,image/jpeg,image/webp"></label>' +
        '<div class="tool-options">' +
          '<label>最长边 <input id="toolImageEdge" type="number" min="200" max="4000" step="100" value="1600" style="width:80px"> px</label>' +
          '<label>质量 <input id="toolImageQuality" type="range" min="0.5" max="0.95" step="0.05" value="0.82"></label>' +
        '</div>' +
        '<div class="qr-tool-preview">' +
          '<canvas id="toolImageCanvas" hidden></canvas>' +
          '<p class="tool-status" id="toolImageStatus">选择图片后自动压缩预览。</p>' +
        '</div>' +
        '<div class="tool-actions">' +
          '<button class="button primary" id="toolImageDownload" type="button" disabled>保存压缩图</button>' +
        '</div>' +
      '</div>'
    );
    var fileInput = body.querySelector("#toolImageFile");
    var edgeInput = body.querySelector("#toolImageEdge");
    var qualityInput = body.querySelector("#toolImageQuality");
    var canvas = body.querySelector("#toolImageCanvas");
    var status = body.querySelector("#toolImageStatus");
    var download = body.querySelector("#toolImageDownload");
    var lastBlob = null;
    var lastName = "compressed.jpg";

    async function compress() {
      var file = fileInput.files && fileInput.files[0];
      lastBlob = null;
      download.disabled = true;
      if (!file) {
        canvas.hidden = true;
        status.textContent = "选择图片后自动压缩预览。";
        return;
      }
      if (!/^image\/(png|jpeg|webp)$/.test(file.type)) {
        status.textContent = "只支持 PNG、JPG、WebP 图片。";
        canvas.hidden = true;
        return;
      }
      var image = await loadImageElement(file);
      if (!image) {
        status.textContent = "图片读取失败，请换一张试试。";
        return;
      }
      var maxEdge = Math.min(4000, Math.max(200, Number(edgeInput.value) || 1600));
      var scale = Math.min(1, maxEdge / Math.max(image.width, image.height));
      canvas.width = Math.max(1, Math.round(image.width * scale));
      canvas.height = Math.max(1, Math.round(image.height * scale));
      var context = canvas.getContext("2d");
      context.fillStyle = "#ffffff";
      context.fillRect(0, 0, canvas.width, canvas.height);
      context.drawImage(image, 0, 0, canvas.width, canvas.height);
      var quality = Math.min(0.95, Math.max(0.5, Number(qualityInput.value) || 0.82));
      var blob = await canvasToBlob(canvas, "image/jpeg", quality);
      canvas.hidden = false;
      if (!blob) {
        status.textContent = "压缩失败，请重试。";
        return;
      }
      lastBlob = blob;
      lastName = String(file.name || "image.png").replace(/\.[^.]+$/, "") + "-compressed.jpg";
      download.disabled = false;
      status.textContent =
        "原 " + formatImageSize(file.size) + " → 压缩后 " + formatImageSize(blob.size) +
        "（" + canvas.width + "×" + canvas.height + "，节省 " +
        Math.max(0, Math.round((1 - blob.size / file.size) * 100)) + "%）";
    }

    function save() {
      if (!lastBlob) {
        return;
      }
      var url = URL.createObjectURL(lastBlob);
      var link = document.createElement("a");
      link.href = url;
      link.download = lastName;
      link.click();
      window.setTimeout(function () {
        URL.revokeObjectURL(url);
      }, 1000);
      showToast("压缩图片已保存。");
    }

    fileInput.addEventListener("change", compress);
    edgeInput.addEventListener("change", compress);
    qualityInput.addEventListener("change", compress);
    download.addEventListener("click", save);
  }

  function loadImageElement(file) {
    return new Promise(function (resolve) {
      var url = URL.createObjectURL(file);
      var image = new Image();
      image.onload = function () {
        URL.revokeObjectURL(url);
        resolve(image);
      };
      image.onerror = function () {
        URL.revokeObjectURL(url);
        resolve(null);
      };
      image.src = url;
    });
  }

  function formatImageSize(bytes) {
    if (bytes >= 1024 * 1024) {
      return (bytes / (1024 * 1024)).toFixed(2) + " MB";
    }
    return Math.max(1, Math.round(bytes / 1024)) + " KB";
  }

  var UNIT_CATEGORIES = {
    length: {
      label: "长度",
      units: {
        mm: { label: "毫米 (mm)", factor: 0.001 },
        cm: { label: "厘米 (cm)", factor: 0.01 },
        m: { label: "米 (m)", factor: 1 },
        km: { label: "千米 (km)", factor: 1000 },
        in: { label: "英寸 (in)", factor: 0.0254 },
        ft: { label: "英尺 (ft)", factor: 0.3048 },
        mi: { label: "英里 (mi)", factor: 1609.344 }
      }
    },
    weight: {
      label: "重量",
      units: {
        g: { label: "克 (g)", factor: 0.001 },
        kg: { label: "千克 (kg)", factor: 1 },
        t: { label: "吨 (t)", factor: 1000 },
        jin: { label: "斤", factor: 0.5 },
        lb: { label: "磅 (lb)", factor: 0.45359237 },
        oz: { label: "盎司 (oz)", factor: 0.028349523125 }
      }
    },
    data: {
      label: "数据量",
      units: {
        B: { label: "字节 (B)", factor: 1 },
        KB: { label: "KB", factor: 1024 },
        MB: { label: "MB", factor: 1024 * 1024 },
        GB: { label: "GB", factor: 1024 * 1024 * 1024 },
        TB: { label: "TB", factor: 1024 * 1024 * 1024 * 1024 }
      }
    },
    temperature: {
      label: "温度",
      units: {
        C: { label: "摄氏度 (°C)" },
        F: { label: "华氏度 (°F)" },
        K: { label: "开尔文 (K)" }
      }
    }
  };

  function convertTemperature(value, from, to) {
    var celsius;
    if (from === "C") {
      celsius = value;
    } else if (from === "F") {
      celsius = (value - 32) / 1.8;
    } else {
      celsius = value - 273.15;
    }
    if (to === "C") {
      return celsius;
    }
    if (to === "F") {
      return celsius * 1.8 + 32;
    }
    return celsius + 273.15;
  }

  function formatConvertedValue(value) {
    if (!Number.isFinite(value)) {
      return "—";
    }
    var rounded = Math.abs(value) >= 1e12 ? value.toExponential(6) : Number(value.toPrecision(10)).toString();
    return rounded;
  }

  function renderUnitConvertTool() {
    var body = setToolboxBody(
      '<div class="tool-workbench">' +
        '<label><span>类别</span><select id="toolUnitCategory"></select></label>' +
        '<div class="convert-grid">' +
          '<label><span>从</span><select id="toolUnitFrom"></select></label>' +
          '<label><span>数值</span><input id="toolUnitValue" type="number" step="any" value="1"></label>' +
          '<label><span>到</span><select id="toolUnitTo"></select></label>' +
          '<label><span>结果</span><output id="toolUnitResult">—</output></label>' +
        '</div>' +
      '</div>'
    );
    var categorySelect = body.querySelector("#toolUnitCategory");
    var fromSelect = body.querySelector("#toolUnitFrom");
    var toSelect = body.querySelector("#toolUnitTo");
    var valueInput = body.querySelector("#toolUnitValue");
    var resultOutput = body.querySelector("#toolUnitResult");

    Object.keys(UNIT_CATEGORIES).forEach(function (key) {
      var option = document.createElement("option");
      option.value = key;
      option.textContent = UNIT_CATEGORIES[key].label;
      categorySelect.append(option);
    });

    function fillUnits() {
      var category = UNIT_CATEGORIES[categorySelect.value];
      fromSelect.replaceChildren();
      toSelect.replaceChildren();
      Object.keys(category.units).forEach(function (unitKey, index) {
        var fromOption = document.createElement("option");
        fromOption.value = unitKey;
        fromOption.textContent = category.units[unitKey].label;
        fromSelect.append(fromOption);
        var toOption = fromOption.cloneNode(true);
        toSelect.append(toOption);
        if (index === 0) {
          fromSelect.value = unitKey;
        }
      });
      var unitKeys = Object.keys(category.units);
      toSelect.value = unitKeys[Math.min(1, unitKeys.length - 1)];
      convert();
    }

    function convert() {
      var category = UNIT_CATEGORIES[categorySelect.value];
      var value = Number(valueInput.value);
      if (!Number.isFinite(value)) {
        resultOutput.textContent = "—";
        return;
      }
      var result;
      if (categorySelect.value === "temperature") {
        result = convertTemperature(value, fromSelect.value, toSelect.value);
      } else {
        var fromFactor = category.units[fromSelect.value].factor;
        var toFactor = category.units[toSelect.value].factor;
        result = (value * fromFactor) / toFactor;
      }
      resultOutput.textContent = formatConvertedValue(result) + " " + toSelect.value;
    }

    categorySelect.addEventListener("change", fillUnits);
    [fromSelect, toSelect].forEach(function (select) {
      select.addEventListener("change", convert);
    });
    valueInput.addEventListener("input", convert);
    fillUnits();
  }

  function renderBase64Tool() {
    var body = setToolboxBody(
      '<div class="tool-workbench">' +
        '<div class="tool-two-column">' +
          '<label><span>原文</span><textarea id="toolBase64Input" rows="8" placeholder="输入文字或 Base64"></textarea></label>' +
          '<label><span>结果</span><textarea id="toolBase64Output" class="tool-output" rows="8" readonly></textarea></label>' +
        '</div>' +
        '<div class="tool-actions">' +
          '<button class="button primary" id="toolBase64Encode" type="button">编码</button>' +
          '<button class="button subtle" id="toolBase64Decode" type="button">解码</button>' +
          '<button class="button subtle" id="toolBase64Copy" type="button">复制结果</button>' +
        '</div>' +
      '</div>'
    );
    var input = body.querySelector("#toolBase64Input");
    var output = body.querySelector("#toolBase64Output");

    function encode() {
      try {
        var bytes = new TextEncoder().encode(input.value);
        var binary = "";
        bytes.forEach(function (byte) {
          binary += String.fromCharCode(byte);
        });
        output.value = btoa(binary);
      } catch (error) {
        output.value = "";
        showToast("编码失败：" + error.message);
      }
    }

    function decode() {
      try {
        var binary = atob(input.value.trim().replace(/\s+/g, ""));
        var bytes = new Uint8Array(binary.length);
        for (var index = 0; index < binary.length; index += 1) {
          bytes[index] = binary.charCodeAt(index);
        }
        output.value = new TextDecoder("utf-8").decode(bytes);
      } catch (error) {
        output.value = "";
        showToast("不是有效的 Base64 内容。");
      }
    }

    body.querySelector("#toolBase64Encode").addEventListener("click", encode);
    body.querySelector("#toolBase64Decode").addEventListener("click", decode);
    body.querySelector("#toolBase64Copy").addEventListener("click", function () {
      copyText(output.value);
    });
    input.focus();
  }

  function renderTextDiffTool() {
    var body = setToolboxBody(
      '<div class="tool-workbench">' +
        '<div class="tool-two-column">' +
          '<label><span>旧版本</span><textarea id="toolDiffOld" rows="10" placeholder="粘贴旧文本"></textarea></label>' +
          '<label><span>新版本</span><textarea id="toolDiffNew" rows="10" placeholder="粘贴新文本"></textarea></label>' +
        '</div>' +
        '<div class="tool-actions">' +
          '<button class="button primary" id="toolDiffRun" type="button">对比差异</button>' +
        '</div>' +
        '<div class="diff-result" id="toolDiffResult"></div>' +
      '</div>'
    );
    var oldInput = body.querySelector("#toolDiffOld");
    var newInput = body.querySelector("#toolDiffNew");
    var result = body.querySelector("#toolDiffResult");

    body.querySelector("#toolDiffRun").addEventListener("click", function () {
      var oldLines = oldInput.value.replace(/\r\n?/g, "\n").split("\n");
      var newLines = newInput.value.replace(/\r\n?/g, "\n").split("\n");
      if (oldLines.length > 800 || newLines.length > 800) {
        showToast("每边最多对比 800 行。");
        return;
      }
      var rows = buildLineDiff(oldLines, newLines);
      result.replaceChildren();
      var summary = document.createElement("p");
      summary.className = "tool-status";
      var added = rows.filter(function (row) { return row.type === "added"; }).length;
      var removed = rows.filter(function (row) { return row.type === "removed"; }).length;
      summary.textContent = "新增 " + added + " 行，删除 " + removed + " 行。";
      result.append(summary);
      var list = document.createElement("div");
      list.className = "diff-list";
      rows.forEach(function (row) {
        var line = document.createElement("div");
        line.className = "diff-line is-" + row.type;
        line.textContent = (row.type === "added" ? "+ " : row.type === "removed" ? "- " : "  ") + row.text;
        list.append(line);
      });
      result.append(list);
    });
    oldInput.focus();
  }

  function buildLineDiff(oldLines, newLines) {
    var height = oldLines.length + 1;
    var width = newLines.length + 1;
    var table = new Array(height);
    for (var rowIndex = 0; rowIndex < height; rowIndex += 1) {
      table[rowIndex] = new Array(width).fill(0);
    }
    for (var oldIndex = oldLines.length - 1; oldIndex >= 0; oldIndex -= 1) {
      for (var newIndex = newLines.length - 1; newIndex >= 0; newIndex -= 1) {
        table[oldIndex][newIndex] = oldLines[oldIndex] === newLines[newIndex]
          ? table[oldIndex + 1][newIndex + 1] + 1
          : Math.max(table[oldIndex + 1][newIndex], table[oldIndex][newIndex + 1]);
      }
    }

    var rows = [];
    var oldPointer = 0;
    var newPointer = 0;
    while (oldPointer < oldLines.length && newPointer < newLines.length) {
      if (oldLines[oldPointer] === newLines[newPointer]) {
        rows.push({ type: "same", text: oldLines[oldPointer] });
        oldPointer += 1;
        newPointer += 1;
      } else if (table[oldPointer + 1][newPointer] >= table[oldPointer][newPointer + 1]) {
        rows.push({ type: "removed", text: oldLines[oldPointer] });
        oldPointer += 1;
      } else {
        rows.push({ type: "added", text: newLines[newPointer] });
        newPointer += 1;
      }
    }
    while (oldPointer < oldLines.length) {
      rows.push({ type: "removed", text: oldLines[oldPointer] });
      oldPointer += 1;
    }
    while (newPointer < newLines.length) {
      rows.push({ type: "added", text: newLines[newPointer] });
      newPointer += 1;
    }
    return rows;
  }

  function parseHexColor(value) {
    var text = String(value || "").trim().replace(/^#/, "");
    if (/^[0-9a-f]{3}$/i.test(text)) {
      text = text.split("").map(function (char) {
        return char + char;
      }).join("");
    }
    if (!/^[0-9a-f]{6}$/i.test(text)) {
      return null;
    }
    return {
      r: parseInt(text.slice(0, 2), 16),
      g: parseInt(text.slice(2, 4), 16),
      b: parseInt(text.slice(4, 6), 16)
    };
  }

  function rgbToHex(rgb) {
    return (
      "#" +
      [rgb.r, rgb.g, rgb.b]
        .map(function (channel) {
          return Math.max(0, Math.min(255, Math.round(channel))).toString(16).padStart(2, "0");
        })
        .join("")
    );
  }

  function rgbToHsl(rgb) {
    var r = rgb.r / 255;
    var g = rgb.g / 255;
    var b = rgb.b / 255;
    var max = Math.max(r, g, b);
    var min = Math.min(r, g, b);
    var delta = max - min;
    var lightness = (max + min) / 2;
    var saturation = delta === 0 ? 0 : delta / (1 - Math.abs(2 * lightness - 1));
    var hue = 0;
    if (delta !== 0) {
      if (max === r) {
        hue = ((g - b) / delta) % 6;
      } else if (max === g) {
        hue = (b - r) / delta + 2;
      } else {
        hue = (r - g) / delta + 4;
      }
      hue *= 60;
      if (hue < 0) {
        hue += 360;
      }
    }
    return {
      h: Math.round(hue),
      s: Math.round(saturation * 100),
      l: Math.round(lightness * 100)
    };
  }

  function getRelativeLuminance(rgb) {
    var channels = [rgb.r, rgb.g, rgb.b].map(function (channel) {
      var value = channel / 255;
      return value <= 0.03928 ? value / 12.92 : Math.pow((value + 0.055) / 1.055, 2.4);
    });
    return 0.2126 * channels[0] + 0.7152 * channels[1] + 0.0722 * channels[2];
  }

  function getContrastRatio(foreground, background) {
    var l1 = getRelativeLuminance(foreground);
    var l2 = getRelativeLuminance(background);
    var lighter = Math.max(l1, l2);
    var darker = Math.min(l1, l2);
    return (lighter + 0.05) / (darker + 0.05);
  }

  function renderColorTool() {
    var body = setToolboxBody(
      '<div class="tool-workbench">' +
        '<div class="color-grid">' +
          '<label><span>选色</span><input id="toolColorPicker" type="color" value="#f8d84a"></label>' +
          '<label><span>HEX</span><input id="toolColorHex" type="text" value="#f8d84a" maxlength="7"></label>' +
          '<label><span>RGB</span><output id="toolColorRgb">rgb(248, 216, 74)</output></label>' +
          '<label><span>HSL</span><output id="toolColorHsl">hsl(48, 93%, 63%)</output></label>' +
        '</div>' +
        '<div class="color-preview" id="toolColorPreview"></div>' +
        '<h4 class="tool-subtitle">对比度检查（文字色 vs 背景色）</h4>' +
        '<div class="color-grid">' +
          '<label><span>文字色</span><input id="toolContrastFg" type="color" value="#141414"></label>' +
          '<label><span>背景色</span><input id="toolContrastBg" type="color" value="#ffffff"></label>' +
          '<label><span>对比度</span><output id="toolContrastRatio">21:1</output></label>' +
          '<label><span>评级</span><output id="toolContrastGrade">AAA</output></label>' +
        '</div>' +
        '<div class="color-contrast-demo" id="toolContrastDemo">大小写字符 Aa 汉字</div>' +
      '</div>'
    );
    var picker = body.querySelector("#toolColorPicker");
    var hexInput = body.querySelector("#toolColorHex");
    var rgbOutput = body.querySelector("#toolColorRgb");
    var hslOutput = body.querySelector("#toolColorHsl");
    var preview = body.querySelector("#toolColorPreview");

    function refreshColor() {
      var rgb = parseHexColor(picker.value) || parseHexColor("#000000");
      var hsl = rgbToHsl(rgb);
      hexInput.value = rgbToHex(rgb);
      rgbOutput.value = "rgb(" + rgb.r + ", " + rgb.g + ", " + rgb.b + ")";
      hslOutput.value = "hsl(" + hsl.h + ", " + hsl.s + "%, " + hsl.l + "%)";
      preview.style.background = hexInput.value;
    }

    picker.addEventListener("input", refreshColor);
    hexInput.addEventListener("change", function () {
      var rgb = parseHexColor(hexInput.value);
      if (rgb) {
        picker.value = rgbToHex(rgb);
        refreshColor();
      } else {
        showToast("请输入 3 位或 6 位 HEX 颜色，如 #f8d84a。");
      }
    });

    var fgInput = body.querySelector("#toolContrastFg");
    var bgInput = body.querySelector("#toolContrastBg");
    var ratioOutput = body.querySelector("#toolContrastRatio");
    var gradeOutput = body.querySelector("#toolContrastGrade");
    var demo = body.querySelector("#toolContrastDemo");

    function refreshContrast() {
      var fg = parseHexColor(fgInput.value) || parseHexColor("#000000");
      var bg = parseHexColor(bgInput.value) || parseHexColor("#ffffff");
      var ratio = getContrastRatio(fg, bg);
      var grade = ratio >= 7 ? "AAA" : ratio >= 4.5 ? "AA" : ratio >= 3 ? "AA（仅大字）" : "不达标";
      ratioOutput.value = ratio.toFixed(2) + ":1";
      gradeOutput.value = grade;
      demo.style.color = rgbToHex(fg);
      demo.style.background = rgbToHex(bg);
    }

    fgInput.addEventListener("input", refreshContrast);
    bgInput.addEventListener("input", refreshContrast);
    refreshColor();
    refreshContrast();
  }

  function renderRegexTool() {
    var body = setToolboxBody(
      '<div class="tool-workbench">' +
        '<label><span>正则表达式</span><input id="toolRegexPattern" type="text" placeholder="例如：(\\d{4})-(\\d{2})-(\\d{2})" autocomplete="off"></label>' +
        '<div class="tool-options">' +
          '<label><input type="checkbox" id="toolRegexFlagG" checked> 全局 g</label>' +
          '<label><input type="checkbox" id="toolRegexFlagI"> 忽略大小写 i</label>' +
          '<label><input type="checkbox" id="toolRegexFlagM"> 多行 m</label>' +
          '<label><input type="checkbox" id="toolRegexFlagS"> 点号匹配换行 s</label>' +
        '</div>' +
        '<label><span>测试文本</span><textarea id="toolRegexText" rows="6" placeholder="粘贴要匹配的文本"></textarea></label>' +
        '<p class="tool-status" id="toolRegexStatus">输入正则后实时匹配。</p>' +
        '<div class="regex-result" id="toolRegexResult"></div>' +
      '</div>'
    );
    var patternInput = body.querySelector("#toolRegexPattern");
    var textInput = body.querySelector("#toolRegexText");
    var status = body.querySelector("#toolRegexStatus");
    var result = body.querySelector("#toolRegexResult");

    function refresh() {
      result.replaceChildren();
      var pattern = patternInput.value;
      var text = textInput.value;
      if (!pattern) {
        status.textContent = "输入正则后实时匹配。";
        return;
      }
      var flags = "";
      if (body.querySelector("#toolRegexFlagG").checked) {
        flags += "g";
      }
      if (body.querySelector("#toolRegexFlagI").checked) {
        flags += "i";
      }
      if (body.querySelector("#toolRegexFlagM").checked) {
        flags += "m";
      }
      if (body.querySelector("#toolRegexFlagS").checked) {
        flags += "s";
      }
      var regex;
      try {
        regex = new RegExp(pattern, flags);
      } catch (error) {
        status.textContent = "正则语法错误：" + error.message;
        return;
      }

      var ranges = [];
      if (flags.includes("g")) {
        var match;
        var guard = 0;
        while ((match = regex.exec(text)) !== null && guard < 2000) {
          guard += 1;
          ranges.push([match.index, match.index + match[0].length, match]);
          if (match[0] === "") {
            regex.lastIndex += 1;
          }
        }
      } else {
        var single = text.match(regex);
        if (single) {
          ranges.push([single.index, single.index + single[0].length, single]);
        }
      }

      status.textContent = ranges.length
        ? "命中 " + ranges.length + " 处" + (ranges[0][2].length > 1 ? "，第一处分组：" + ranges[0][2].slice(1).join(" | ") : "")
        : "没有命中。";

      var container = document.createElement("div");
      container.className = "diff-list regex-highlight";
      renderTextWithMarks(container, text, ranges, "（空文本）");
      result.append(container);
    }

    patternInput.addEventListener("input", refresh);
    textInput.addEventListener("input", refresh);
    [body.querySelector("#toolRegexFlagG"), body.querySelector("#toolRegexFlagI"), body.querySelector("#toolRegexFlagM"), body.querySelector("#toolRegexFlagS")].forEach(function (checkbox) {
      checkbox.addEventListener("change", refresh);
    });
    refresh();
    patternInput.focus();
  }

  function renderTotpManagerTool() {
    var body = setToolboxBody(
      '<div class="tool-workbench totp-manager">' +
        '<div class="totp-warning">' +
          '<span class="totp-warning-icon" aria-hidden="true">🔒</span>' +
          '<span>2FA 数据仅保存在浏览器本地，误删、清缓存、换/丢设备都可能导致丢失，请务必自行备份。</span>' +
        '</div>' +
        '<div class="totp-query-panel">' +
          '<label class="totp-input-label">' +
            '<span>功能区（查询面板）</span>' +
            '<input id="toolTotpInput" type="text" placeholder="otpauth://totp/... 或 Base32 Secret" autocomplete="off">' +
          '</label>' +
          '<div class="totp-quick-actions">' +
            '<button class="button primary" id="toolTotpQuery" type="button">查询</button>' +
            '<button class="button subtle" id="toolTotpSave" type="button">保存到列表</button>' +
            '<label class="button subtle" for="toolTotpUpload">' +
              '<span class="button-icon" aria-hidden="true">↑</span> 上传二维码图片' +
              '<input id="toolTotpUpload" type="file" accept="image/*" hidden>' +
            '</label>' +
            '<button class="button subtle" id="toolTotpPaste" type="button">粘贴图片</button>' +
          '</div>' +
          '<p class="tool-status" id="toolTotpStatus">支持 otpauth://totp/...、Base32 Secret 和二维码图片。</p>' +
          '<div class="totp-preview" id="toolTotpPreview" hidden>' +
            '<span class="totp-preview-name" id="toolTotpPreviewName"></span>' +
            '<span class="totp-preview-code" id="toolTotpPreviewCode"></span>' +
            '<span class="totp-preview-timer" id="toolTotpPreviewTimer"></span>' +
          '</div>' +
        '</div>' +
        '<div class="totp-tabs">' +
          '<button class="totp-tab active" data-tab="saved" type="button">★ 已保存</button>' +
          '<button class="totp-tab" data-tab="recent" type="button">↺ 近期查询</button>' +
        '</div>' +
        '<div class="totp-table-wrap">' +
          '<table class="totp-table">' +
            '<thead>' +
              '<tr>' +
                '<th>账号名</th>' +
                '<th>秘钥</th>' +
                '<th>动态码</th>' +
                '<th>时间</th>' +
                '<th>操作</th>' +
              '</tr>' +
            '</thead>' +
            '<tbody id="toolTotpList"></tbody>' +
          '</table>' +
          '<div class="totp-empty" id="toolTotpEmpty" hidden>暂无保存的数据</div>' +
        '</div>' +
        '<div class="tool-actions">' +
          '<button class="button subtle" id="toolTotpImport" type="button">导入 JSON</button>' +
          '<button class="button subtle" id="toolTotpExport" type="button">导出 JSON</button>' +
          '<input id="toolTotpImportFile" type="file" accept=".json,application/json" hidden>' +
        '</div>' +
      '</div>'
    );

    var input = body.querySelector("#toolTotpInput");
    var status = body.querySelector("#toolTotpStatus");
    var preview = body.querySelector("#toolTotpPreview");
    var previewName = body.querySelector("#toolTotpPreviewName");
    var previewCode = body.querySelector("#toolTotpPreviewCode");
    var previewTimer = body.querySelector("#toolTotpPreviewTimer");
    var list = body.querySelector("#toolTotpList");
    var empty = body.querySelector("#toolTotpEmpty");
    var tabs = body.querySelectorAll(".totp-tab");
    var upload = body.querySelector("#toolTotpUpload");
    var importFile = body.querySelector("#toolTotpImportFile");
    state.toolboxTotpPreview = null;

    loadToolboxTotpAccounts();

    function setStatus(message, type) {
      status.textContent = message;
      status.dataset.type = type || "";
    }

    function generateId() {
      return String(Date.now()) + "-" + Math.floor(Math.random() * 10000);
    }

    function normalizeSecret(secret) {
      return String(secret || "").toUpperCase().replace(/\s+/g, "").replace(/=+$/, "");
    }

    function parseOtpauthUrl(url) {
      var uri;
      try {
        uri = new URL(url);
      } catch (error) {
        return null;
      }
      if (uri.protocol !== "otpauth:") {
        return null;
      }
      var path = decodeURIComponent(uri.pathname.replace(/^\/+/g, ""));
      var label = path;
      var issuer = "";
      if (label.includes(":")) {
        var parts = label.split(":", 2);
        issuer = parts[0].trim();
        label = parts[1].trim();
      }
      var params = new URLSearchParams(uri.search);
      if (!issuer) {
        issuer = params.get("issuer") || "";
      }
      var digits = parseInt(params.get("digits"), 10) || 6;
      var period = parseInt(params.get("period"), 10) || 30;
      var algorithm = String(params.get("algorithm") || "SHA1").toUpperCase();
      return {
        type: uri.hostname === "hotp" ? "hotp" : "totp",
        label: label || "未命名",
        issuer: issuer,
        secret: normalizeSecret(params.get("secret")),
        algorithm: algorithm,
        digits: digits,
        period: period,
        counter: parseInt(params.get("counter"), 10) || 0
      };
    }

    function accountFromBase32(secret) {
      var clean = normalizeSecret(secret);
      if (!/^[A-Z2-7]+$/.test(clean)) {
        return null;
      }
      try {
        base32Decode(clean);
      } catch (error) {
        return null;
      }
      return {
        type: "totp",
        label: "未命名",
        issuer: "",
        secret: clean,
        algorithm: "SHA1",
        digits: 6,
        period: 30
      };
    }

    function parseInput(value) {
      value = String(value || "").trim();
      if (!value) {
        return null;
      }
      if (value.indexOf("otpauth://") === 0) {
        return parseOtpauthUrl(value);
      }
      return accountFromBase32(value);
    }

    function accountTitle(account) {
      if (account.issuer && account.label) {
        return account.issuer + " (" + account.label + ")";
      }
      return account.label || account.issuer || "未命名";
    }

    function maskSecret(secret) {
      if (!secret) return "-";
      if (secret.length <= 6) return "••••••";
      return secret.slice(0, 2) + "••••••" + secret.slice(-2);
    }

    function pushRecent(account) {
      if (!state.toolboxTotpRecent) {
        state.toolboxTotpRecent = [];
      }
      state.toolboxTotpRecent.unshift({
        id: generateId(),
        account: JSON.parse(JSON.stringify(account)),
        queriedAt: Date.now()
      });
      state.toolboxTotpRecent = state.toolboxTotpRecent.slice(0, 20);
      localStorage.setItem("toolbox.totp-recent.v1", JSON.stringify(state.toolboxTotpRecent));
    }

    function loadRecent() {
      try {
        var raw = localStorage.getItem("toolbox.totp-recent.v1");
        state.toolboxTotpRecent = raw ? JSON.parse(raw) : [];
      } catch (error) {
        state.toolboxTotpRecent = [];
      }
    }

    function updatePreview(account) {
      state.toolboxTotpPreview = account ? JSON.parse(JSON.stringify(account)) : null;
      if (!state.toolboxTotpPreview) {
        preview.hidden = true;
        return;
      }
      preview.hidden = false;
      previewName.textContent = accountTitle(state.toolboxTotpPreview);
      generateTotpCodeSync(state.toolboxTotpPreview).then(function (code) {
        if (!state.toolboxTotpPreview || state.toolboxTotpPreview.id !== account.id) {
          return;
        }
        previewCode.textContent = formatTotpCode(code);
        previewCode.dataset.fullCode = code;
      });
      previewTimer.textContent = "剩余 " + getTotpRemainingSeconds(state.toolboxTotpPreview.period) + " 秒";
    }

    function doQuery() {
      var account = parseInput(input.value);
      if (!account) {
        setStatus("无法识别，请输入有效的 otpauth:// 链接或 Base32 密钥。", "error");
        preview.hidden = true;
        state.toolboxTotpPreview = null;
        return;
      }
      if (account.type === "hotp") {
        setStatus("暂不支持 HOTP，请使用 TOTP。", "error");
        return;
      }
      account.id = generateId();
      pushRecent(account);
      updatePreview(account);
      setStatus("已查询 " + accountTitle(account) + "，当前动态码如下。");
      if (state.toolboxTotpTab === "recent") {
        renderList();
      }
    }

    function doSave() {
      var account = state.toolboxTotpPreview || parseInput(input.value);
      if (!account) {
        setStatus("无法识别，请先输入或查询一个有效的密钥。", "error");
        return;
      }
      if (account.type === "hotp") {
        setStatus("暂不支持保存 HOTP 账号。", "error");
        return;
      }
      if (!account.id || state.toolboxTotpAccounts.some(function (a) { return a.id === account.id; })) {
        account.id = generateId();
      }
      var existing = state.toolboxTotpAccounts.find(function (a) {
        return a.secret === account.secret && a.label === account.label && a.issuer === account.issuer;
      });
      if (existing) {
        setStatus("列表中已存在相同账号。", "error");
        return;
      }
      state.toolboxTotpAccounts.push(account);
      saveToolboxTotpAccounts();
      setStatus("已保存到列表：" + accountTitle(account));
      input.value = "";
      preview.hidden = true;
      state.toolboxTotpPreview = null;
      state.toolboxTotpTab = "saved";
      updateTabs();
      renderList();
    }

    function deleteAccount(id) {
      state.toolboxTotpAccounts = state.toolboxTotpAccounts.filter(function (a) { return a.id !== id; });
      saveToolboxTotpAccounts();
      renderList();
      setStatus("已删除账号。");
    }

    function editAccount(id) {
      var account = state.toolboxTotpAccounts.find(function (a) { return a.id === id; });
      if (!account) return;
      var name = window.prompt("修改账号名：", accountTitle(account));
      if (name === null) return;
      name = String(name || "").trim();
      if (!name) {
        setStatus("账号名不能为空。", "error");
        return;
      }
      var issuer = "";
      var label = name;
      if (name.indexOf("(") > -1 && name.endsWith(")")) {
        var open = name.lastIndexOf("(");
        issuer = name.slice(0, open).trim();
        label = name.slice(open + 1, -1).trim();
      }
      account.issuer = issuer;
      account.label = label;
      saveToolboxTotpAccounts();
      renderList();
      setStatus("已更新账号名。");
    }

    function copyCode(code) {
      navigator.clipboard.writeText(code).then(function () {
        showToast("已复制: " + formatTotpCode(code));
      }).catch(function () {
        showToast("复制失败");
      });
    }

    function refreshTableCode(id, account) {
      var row = list.querySelector('[data-id="' + id + '"]');
      if (!row) return;
      generateTotpCodeSync(account).then(function (code) {
        if (!row.isConnected) return;
        var valueCell = row.querySelector(".totp-code-value");
        var timerCell = row.querySelector(".totp-timer");
        var fill = row.querySelector(".totp-progress-fill");
        if (valueCell) {
          valueCell.textContent = formatTotpCode(code);
          valueCell.dataset.fullCode = code;
        }
        if (timerCell) {
          timerCell.textContent = getTotpRemainingSeconds(account.period) + "s";
        }
        if (fill) {
          fill.style.width = (getTotpProgress(account.period) * 100) + "%";
        }
      });
    }

    function renderList() {
      list.replaceChildren();
      var isSaved = state.toolboxTotpTab === "saved";
      var items = isSaved ? state.toolboxTotpAccounts : (state.toolboxTotpRecent || []);
      empty.hidden = items.length > 0;
      empty.textContent = isSaved ? "暂无保存的凭证数据" : "暂无近期查询";
      if (!items.length) {
        return;
      }
      var fragment = document.createDocumentFragment();
      items.forEach(function (item) {
        var account = isSaved ? item : item.account;
        var id = isSaved ? account.id : item.id;
        var row = document.createElement("tr");
        row.className = "totp-row";
        row.dataset.id = id;
        var title = accountTitle(account);
        var nameCell = document.createElement("td");
        nameCell.className = "totp-name";
        nameCell.title = title;
        nameCell.textContent = title;
        var secretCell = document.createElement("td");
        secretCell.className = "totp-secret";
        secretCell.textContent = maskSecret(account.secret);
        var codeCell = document.createElement("td");
        codeCell.className = "totp-code";
        var codeValue = document.createElement("span");
        codeValue.className = "totp-code-value";
        codeValue.textContent = "...";
        var progressBar = document.createElement("div");
        progressBar.className = "totp-progress-bar";
        var progressFill = document.createElement("span");
        progressFill.className = "totp-progress-fill";
        progressBar.append(progressFill);
        codeCell.append(codeValue, progressBar);
        var timerCell = document.createElement("td");
        timerCell.className = "totp-timer";
        timerCell.textContent = "-";
        var actionsCell = document.createElement("td");
        actionsCell.className = "totp-actions";
        var copyButton = document.createElement("button");
        copyButton.className = "text-button copy-totp-button";
        copyButton.type = "button";
        copyButton.textContent = "复制";
        actionsCell.append(copyButton);
        if (isSaved) {
          var editButton = document.createElement("button");
          editButton.className = "text-button edit-totp-button";
          editButton.type = "button";
          editButton.textContent = "编辑";
          actionsCell.append(editButton);
        }
        var deleteButton = document.createElement("button");
        deleteButton.className = "text-button danger-button delete-totp-button";
        deleteButton.type = "button";
        deleteButton.textContent = "删除";
        actionsCell.append(deleteButton);
        row.append(nameCell, secretCell, codeCell, timerCell, actionsCell);
        row.querySelector(".copy-totp-button").addEventListener("click", function () {
          var valueCell = row.querySelector(".totp-code-value");
          var code = valueCell.dataset.fullCode || valueCell.textContent.replace(/\s/g, "");
          copyCode(code);
        });
        if (isSaved) {
          row.querySelector(".edit-totp-button").addEventListener("click", function () {
            editAccount(account.id);
          });
        }
        row.querySelector(".delete-totp-button").addEventListener("click", function () {
          if (isSaved) {
            deleteAccount(account.id);
          } else {
            state.toolboxTotpRecent = state.toolboxTotpRecent.filter(function (r) { return r.id !== id; });
            localStorage.setItem("toolbox.totp-recent.v1", JSON.stringify(state.toolboxTotpRecent));
            renderList();
          }
        });
        fragment.append(row);
        refreshTableCode(id, account);
      });
      list.append(fragment);
    }

    function updateTabs() {
      tabs.forEach(function (tab) {
        var active = tab.dataset.tab === state.toolboxTotpTab;
        tab.classList.toggle("active", active);
      });
      renderList();
    }

    tabs.forEach(function (tab) {
      tab.addEventListener("click", function () {
        state.toolboxTotpTab = tab.dataset.tab;
        updateTabs();
      });
    });

    body.querySelector("#toolTotpQuery").addEventListener("click", doQuery);
    body.querySelector("#toolTotpSave").addEventListener("click", doSave);

    input.addEventListener("keydown", function (event) {
      if (event.key === "Enter") {
        event.preventDefault();
        doQuery();
      }
    });

    function scanQrFromImageData(imageData, sourceName) {
      var result = null;
      try {
        result = window.jsQR(imageData.data, imageData.width, imageData.height, {
          inversionAttempts: "attemptBoth"
        });
      } catch (error) {
        setStatus("二维码识别失败：" + (error.message || error), "error");
        return;
      }
      if (!result) {
        setStatus("未能从" + sourceName + "中识别二维码。", "error");
        return;
      }
      handleScannedText(result.data);
    }

    function handleScannedText(text) {
      text = String(text || "").trim();
      if (!text) {
        setStatus("二维码内容为空。", "error");
        return;
      }
      if (text.indexOf("otpauth-migration://") === 0) {
        var migrated = parseMigrationUrl(text);
        if (!migrated.length) {
          setStatus("识别到迁移二维码，但未能解析出账号。", "error");
          return;
        }
        var count = 0;
        migrated.forEach(function (account) {
          if (!state.toolboxTotpAccounts.some(function (a) {
            return a.secret === account.secret && a.label === account.label && a.issuer === account.issuer;
          })) {
            account.id = generateId();
            state.toolboxTotpAccounts.push(account);
            count += 1;
          }
        });
        saveToolboxTotpAccounts();
        state.toolboxTotpTab = "saved";
        updateTabs();
        setStatus("迁移二维码已导入 " + count + " 个账号。");
        return;
      }
      if (text.indexOf("otpauth://") === 0) {
        input.value = text;
        doQuery();
        setStatus("已识别二维码，可点击「保存到列表」。");
        return;
      }
      setStatus("二维码内容不是 otpauth 链接，无法识别。", "error");
    }

    function processImageFile(file) {
      if (!file || !file.type.startsWith("image/")) {
        setStatus("请选择图片文件。", "error");
        return;
      }
      var reader = new FileReader();
      reader.onload = function () {
        var image = new Image();
        image.onload = function () {
          var canvas = document.createElement("canvas");
          canvas.width = image.naturalWidth;
          canvas.height = image.naturalHeight;
          var ctx = canvas.getContext("2d");
          ctx.drawImage(image, 0, 0);
          var imageData = ctx.getImageData(0, 0, canvas.width, canvas.height);
          scanQrFromImageData(imageData, file.name);
        };
        image.onerror = function () {
          setStatus("图片加载失败。", "error");
        };
        image.src = reader.result;
      };
      reader.onerror = function () {
        setStatus("读取文件失败。", "error");
      };
      reader.readAsDataURL(file);
    }

    upload.addEventListener("change", function () {
      if (upload.files && upload.files[0]) {
        processImageFile(upload.files[0]);
        upload.value = "";
      }
    });

    body.querySelector("#toolTotpPaste").addEventListener("click", function () {
      navigator.clipboard.read().then(function (items) {
        var found = false;
        for (var i = 0; i < items.length; i++) {
          var types = items[i].types || [];
          for (var j = 0; j < types.length; j++) {
            if (types[j].startsWith("image/")) {
              found = true;
              items[i].getType(types[j]).then(function (blob) {
                processImageFile(blob);
              }).catch(function () {
                setStatus("读取剪贴板图片失败。", "error");
              });
              return;
            }
          }
        }
        if (!found) {
          setStatus("剪贴板里没有图片。", "error");
        }
      }).catch(function () {
        setStatus("无法读取剪贴板，请检查权限。", "error");
      });
    });

    body.querySelector("#toolTotpImport").addEventListener("click", function () {
      importFile.click();
    });
    importFile.addEventListener("change", function () {
      if (!importFile.files || !importFile.files[0]) return;
      var reader = new FileReader();
      reader.onload = function () {
        try {
          var data = JSON.parse(reader.result);
          var accounts = Array.isArray(data) ? data : (data && data.accounts);
          if (!Array.isArray(accounts)) {
            throw new Error("文件格式不正确");
          }
          var count = 0;
          accounts.forEach(function (account) {
            var normalized = {
              id: generateId(),
              type: account.type === "hotp" ? "hotp" : "totp",
              label: String(account.label || "未命名"),
              issuer: String(account.issuer || ""),
              secret: normalizeSecret(account.secret),
              algorithm: String(account.algorithm || "SHA1").toUpperCase(),
              digits: parseInt(account.digits, 10) || 6,
              period: parseInt(account.period, 10) || 30
            };
            if (!normalized.secret) return;
            if (!state.toolboxTotpAccounts.some(function (a) {
              return a.secret === normalized.secret && a.label === normalized.label && a.issuer === normalized.issuer;
            })) {
              state.toolboxTotpAccounts.push(normalized);
              count += 1;
            }
          });
          saveToolboxTotpAccounts();
          state.toolboxTotpTab = "saved";
          updateTabs();
          setStatus("已导入 " + count + " 个账号。");
        } catch (error) {
          setStatus("导入失败：" + (error.message || error), "error");
        }
        importFile.value = "";
      };
      reader.readAsText(importFile.files[0]);
    });

    body.querySelector("#toolTotpExport").addEventListener("click", function () {
      var data = {
        exportAt: new Date().toISOString(),
        app: "Obsession SparkBox",
        accounts: state.toolboxTotpAccounts
      };
      var blob = new Blob([JSON.stringify(data, null, 2)], { type: "application/json" });
      var url = URL.createObjectURL(blob);
      var a = document.createElement("a");
      a.href = url;
      a.download = "sparkbox-2fa-" + new Date().toISOString().slice(0, 10) + ".json";
      document.body.append(a);
      a.click();
      a.remove();
      URL.revokeObjectURL(url);
      setStatus("已导出 " + state.toolboxTotpAccounts.length + " 个账号。");
    });

    loadRecent();
    updateTabs();
    startToolboxTotpInterval(body);

    input.focus();
  }

  function startToolboxTotpInterval(body) {
    stopToolboxTotpInterval();
    state.toolboxTotpInterval = setInterval(function () {
      var list = body.querySelector("#toolTotpList");
      if (!list || !list.isConnected) {
        stopToolboxTotpInterval();
        return;
      }
      var rows = list.querySelectorAll(".totp-row");
      rows.forEach(function (row) {
        var id = row.dataset.id;
        var account = null;
        if (state.toolboxTotpTab === "saved") {
          account = state.toolboxTotpAccounts.find(function (a) { return a.id === id; });
        } else {
          var recent = (state.toolboxTotpRecent || []).find(function (r) { return r.id === id; });
          account = recent ? recent.account : null;
        }
        if (account) {
          refreshTableCode(id, account, body);
        }
      });
      var preview = body.querySelector("#toolTotpPreview");
      if (!preview.hidden && state.toolboxTotpPreview) {
        body.querySelector("#toolTotpPreviewTimer").textContent = "剩余 " + getTotpRemainingSeconds(state.toolboxTotpPreview.period) + " 秒";
      }
    }, 1000);
  }

  function stopToolboxTotpInterval() {
    if (state.toolboxTotpInterval) {
      clearInterval(state.toolboxTotpInterval);
      state.toolboxTotpInterval = null;
    }
  }

  function loadToolboxTotpAccounts() {
    try {
      var raw = localStorage.getItem(TOOLBOX_2FA_KEY);
      state.toolboxTotpAccounts = raw ? JSON.parse(raw) : [];
    } catch (error) {
      state.toolboxTotpAccounts = [];
    }
  }

  function saveToolboxTotpAccounts() {
    localStorage.setItem(TOOLBOX_2FA_KEY, JSON.stringify(state.toolboxTotpAccounts));
  }

  function parseMigrationUrl(url) {
    var dataMatch = url.match(/[?&]data=([^&]+)/);
    if (!dataMatch) return [];
    var raw;
    try {
      raw = atob(decodeURIComponent(dataMatch[1]));
    } catch (error) {
      return [];
    }
    var bytes = new Uint8Array(raw.length);
    for (var i = 0; i < raw.length; i++) {
      bytes[i] = raw.charCodeAt(i);
    }
    return decodeMigrationProtobuf(bytes);
  }

  function decodeMigrationProtobuf(bytes) {
    var accounts = [];
    var pos = 0;
    function readVarint() {
      var value = 0;
      var shift = 0;
      while (pos < bytes.length) {
        var b = bytes[pos++];
        value |= (b & 0x7f) << shift;
        if ((b & 0x80) === 0) {
          return value >>> 0;
        }
        shift += 7;
      }
      return value >>> 0;
    }
    function readBytes(length) {
      var result = bytes.slice(pos, pos + length);
      pos += length;
      return result;
    }
    function utf8Decode(data) {
      var decoder = new TextDecoder("utf-8");
      return decoder.decode(data);
    }
    while (pos < bytes.length) {
      var tag = readVarint();
      var fieldNum = tag >>> 3;
      var wireType = tag & 0x7;
      if (fieldNum === 1 && wireType === 2) {
        var len = readVarint();
        var msgBytes = readBytes(len);
        var account = { type: "totp", algorithm: "SHA1", digits: 6, period: 30, counter: 0 };
        var mPos = 0;
        function mReadVarint() {
          var value = 0;
          var shift = 0;
          while (mPos < msgBytes.length) {
            var b = msgBytes[mPos++];
            value |= (b & 0x7f) << shift;
            if ((b & 0x80) === 0) {
              return value >>> 0;
            }
            shift += 7;
          }
          return value >>> 0;
        }
        function mReadBytes(length) {
          var result = msgBytes.slice(mPos, mPos + length);
          mPos += length;
          return result;
        }
        while (mPos < msgBytes.length) {
          var mTag = mReadVarint();
          var mField = mTag >>> 3;
          var mWire = mTag & 0x7;
          if (mField === 1 && mWire === 2) {
            var sLen = mReadVarint();
            var secret = mReadBytes(sLen);
            var secretStr = "";
            var alphabet = "ABCDEFGHIJKLMNOPQRSTUVWXYZ234567";
            var bits = "";
            for (var s = 0; s < secret.length; s++) {
              bits += secret[s].toString(2).padStart(8, "0");
            }
            for (var s = 0; s + 5 <= bits.length; s += 5) {
              secretStr += alphabet[parseInt(bits.slice(s, s + 5), 2)];
            }
            account.secret = secretStr;
          } else if (mField === 2 && mWire === 2) {
            var nLen = mReadVarint();
            account.label = utf8Decode(mReadBytes(nLen));
          } else if (mField === 3 && mWire === 2) {
            var iLen = mReadVarint();
            account.issuer = utf8Decode(mReadBytes(iLen));
          } else if ((mField === 4 || mField === 5 || mField === 6) && mWire === 0) {
            var val = mReadVarint();
            if (mField === 4) {
              var algorithms = ["SHA1", "SHA1", "SHA256", "SHA512"];
              account.algorithm = algorithms[val] || "SHA1";
            } else if (mField === 5) {
              account.digits = val === 2 ? 8 : 6;
            } else if (mField === 6) {
              account.type = val === 1 ? "hotp" : "totp";
            }
          } else if (mField === 7 && mWire === 0) {
            account.counter = mReadVarint();
          } else {
            break;
          }
        }
        if (account.secret) {
          if (!account.label) account.label = "未命名";
          accounts.push(account);
        }
      } else if (wireType === 0) {
        readVarint();
      } else if (wireType === 2) {
        var skipLen = readVarint();
        pos += skipLen;
      } else {
        break;
      }
    }
    return accounts;
  }

  function getLocalDateKey() {
    var date = new Date();
    var month = String(date.getMonth() + 1).padStart(2, "0");
    var day = String(date.getDate()).padStart(2, "0");
    return date.getFullYear() + "-" + month + "-" + day;
  }

  function getTodayChecklist() {
    var key = getLocalDateKey();
    var items = state.dailyChecklist[key];
    if (!Array.isArray(items)) {
      items = [];
      state.dailyChecklist[key] = items;
    }
    return items;
  }

  function setTodayChecklist(items) {
    state.dailyChecklist[getLocalDateKey()] = items;
    saveDailyChecklist();
  }

  function getChecklistNoteText() {
    var items = getTodayChecklist();
    if (!items.length) {
      return "今天还没有待办。";
    }
    return items
      .map(function (item) {
        return (item.done ? "- [x] " : "- [ ] ") + item.text;
      })
      .join("\n");
  }

  async function saveToolResultAsPrivateNote(title, content, tags) {
    var text = normalizeNote(content);
    if (!text) {
      showToast("没有可保存的内容。");
      return;
    }

    if (!ensureAdminMode("保存为私有笔记需要管理员口令。")) {
      return;
    }

    try {
      await saveRemoteNote(
        normalizeStandaloneNote({
          id: "note-" + Date.now(),
          title: title,
          content: text,
          category: "百宝箱",
          tags: tags || ["工具"],
          useCase: "效率",
          visibility: VISIBILITY_PRIVATE,
          favorite: false,
          source: "remote"
        })
      );
      render();
      showToast("已保存为私有笔记。");
    } catch (error) {
      showToast(error.message || "保存笔记失败。");
    }
  }


export { openToolboxPanel, openToolboxTool, closeToolboxDialog };
