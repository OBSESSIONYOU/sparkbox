import { getRuntime } from "../core/runtime.js";

const runtime = getRuntime();

const {
  DAILY_TOPIC_HISTORY_LIMIT,
  VISIBILITY_PRIVATE,
  WORD_SESSION_SIZE,
  adminHeaders,
  closeModal,
  elements,
  ensureAdminMode,
  ensureLazyFeature,
  getEmptyDailyRadar,
  normalizeDailyRadar,
  normalizeDailyTopicInput,
  normalizeLink,
  normalizeStandaloneNote,
  openModal,
  render,
  renderMarkdownElement,
  renderQuickLauncher,
  requestJson,
  saveDailyTopicHistory,
  saveDailyWordSession,
  saveRemoteLink,
  saveRemoteNote,
  showToast,
  state
} = runtime;

  function renderDailyRadar() {
    if (!elements.dailyRadarPanel) {
      return;
    }

    renderDailyStatus();
    renderDailyTopicHistory();
    renderDailyGithub();
    renderDailyPapers();
    renderDailyWords();
  }

  function renderDailyStatus() {
    if (!elements.dailyRadarStatus) {
      return;
    }

    if (state.dailyLoading) {
      elements.dailyRadarStatus.textContent = "正在同步 “" + (state.dailyTopic || "ai") + "” 的热点和论文...";
      return;
    }

    if (state.dailyError) {
      elements.dailyRadarStatus.textContent = state.dailyError;
      return;
    }

    if (!state.dailyRadar.generatedAt) {
      elements.dailyRadarStatus.textContent = "输入领域后搜索 GitHub 热点、论文和单词；学习进度只保存在当前浏览器。";
      return;
    }

    var cache = state.dailyRadar.cache || {};
    var sourceText = [describeRadarSource(cache.github, "GitHub"), describeRadarSource(cache.papers, "论文")].join(" · ");
    var degraded =
      cache.github === "empty" || cache.github === "stale" || cache.papers === "empty" || cache.papers === "stale";
    if (degraded) {
      sourceText += state.adminToken
        ? " 部分数据源抓取失败，可稍后点“强制刷新”重试。"
        : " 该领域还没有缓存——公开访问只读缓存，开启管理员模式后再搜索才会实时抓取新领域。";
    }
    elements.dailyRadarStatus.textContent =
      (state.dailyRadar.dateKey ? state.dailyRadar.dateKey + " · " : "") +
      "领域：" +
      (state.dailyRadar.topic || state.dailyTopic) +
      " · " +
      sourceText;
  }

  function describeRadarSource(status, label) {
    if (status === "stale") {
      return label + " 历史缓存（数据源暂时不可用）";
    }
    if (status === "empty") {
      return label + " 抓取失败，稍后重试";
    }
    return status === "hit" ? label + " 已缓存" : label + " 已刷新";
  }

  function recordDailyTopicHistory(topic) {
    var value = normalizeDailyTopicInput(topic);
    if (!value) {
      return;
    }

    state.dailyTopicHistory = [value]
      .concat(
        state.dailyTopicHistory.filter(function (item) {
          return item !== value;
        })
      )
      .slice(0, DAILY_TOPIC_HISTORY_LIMIT);
    saveDailyTopicHistory();
  }

  function renderDailyTopicHistory() {
    if (!elements.dailyTopicHistory) {
      return;
    }

    elements.dailyTopicHistory.replaceChildren();
    if (!state.dailyTopicHistory.length) {
      elements.dailyTopicHistory.hidden = true;
      return;
    }

    elements.dailyTopicHistory.hidden = false;
    var label = document.createElement("span");
    label.textContent = "最近：";
    elements.dailyTopicHistory.append(label);
    state.dailyTopicHistory.forEach(function (topic) {
      var button = document.createElement("button");
      button.className = "chip";
      button.type = "button";
      button.dataset.topic = topic;
      button.textContent = topic;
      elements.dailyTopicHistory.append(button);
    });
  }

  function renderDailyGithub() {
    if (!elements.dailyGithubList) {
      return;
    }

    elements.dailyGithubList.replaceChildren();
    if (!state.dailyRadar.github.length) {
      elements.dailyGithubList.append(createRadarEmpty("当前领域暂时没有 GitHub 结果，可以换一个关键词或稍后刷新。"));
      return;
    }

    state.dailyRadar.github.forEach(function (repo) {
      var item = document.createElement("article");
      item.className = "radar-item";
      item.innerHTML =
        '<div class="radar-item-head"><a target="_blank" rel="noopener"></a><span class="radar-score"></span></div>' +
        '<div class="radar-intro"></div><p class="radar-reason" hidden></p><details class="radar-original"><summary>原始摘要</summary><p></p></details><div class="radar-meta"></div><div class="radar-actions"></div>';
      var link = item.querySelector("a");
      link.href = repo.url;
      link.textContent = repo.title;
      item.querySelector(".radar-score").textContent = "★ " + repo.stars;
      renderMarkdownElement(item.querySelector(".radar-intro"), getRadarIntroText(repo, "github"));
      var reason = item.querySelector(".radar-reason");
      var reasonText = getRadarReasonText(repo, "github");
      reason.textContent = reasonText ? "推荐理由：" + reasonText : "";
      reason.hidden = !reasonText;
      renderOriginalSummary(item, repo.originalSummary || repo.description);
      item.querySelector(".radar-meta").textContent = [repo.language, repo.updatedAt && repo.updatedAt.slice(0, 10)]
        .filter(Boolean)
        .join(" · ");
      var actions = item.querySelector(".radar-actions");
      actions.append(createRadarAction("打开", function () {
        window.open(repo.url, "_blank", "noopener");
      }));
      actions.append(createRadarAction("保存链接", function () {
        saveDailyGithubLink(repo);
      }));
      elements.dailyGithubList.append(item);
    });
  }

  function renderDailyPapers() {
    if (!elements.dailyPapersList) {
      return;
    }

    elements.dailyPapersList.replaceChildren();
    if (!state.dailyRadar.papers.length) {
      elements.dailyPapersList.append(createRadarEmpty("当前领域暂时没有论文结果，可以试试英文关键词或更宽泛的领域。"));
      return;
    }

    state.dailyRadar.papers.forEach(function (paper) {
      var item = document.createElement("article");
      item.className = "radar-item";
      item.innerHTML =
        '<div class="radar-item-head"><a target="_blank" rel="noopener"></a><span class="radar-score"></span></div>' +
        '<div class="radar-intro"></div><p class="radar-reason" hidden></p><details class="radar-original"><summary>原始摘要</summary><p></p></details><div class="radar-meta"></div><div class="radar-actions"></div>';
      var link = item.querySelector("a");
      link.href = paper.url;
      link.textContent = paper.title;
      item.querySelector(".radar-score").textContent = paper.source === "huggingface" ? "HF" : "arXiv";
      renderMarkdownElement(item.querySelector(".radar-intro"), getRadarIntroText(paper, "paper"));
      var reason = item.querySelector(".radar-reason");
      var reasonText = getRadarReasonText(paper, "paper");
      reason.textContent = reasonText ? "推荐理由：" + reasonText : "";
      reason.hidden = !reasonText;
      renderOriginalSummary(item, paper.originalSummary || paper.summary);
      item.querySelector(".radar-meta").textContent = paper.authors.length
        ? paper.authors.join(", ")
        : paper.publishedAt && paper.publishedAt.slice(0, 10);
      var actions = item.querySelector(".radar-actions");
      actions.append(createRadarAction("打开", function () {
        window.open(paper.url, "_blank", "noopener");
      }));
      actions.append(createRadarAction("保存笔记", function () {
        saveDailyPaperNote(paper);
      }));
      elements.dailyPapersList.append(item);
    });
  }

  function getRadarIntroText(item, type) {
    var directIntro = String((item && item.introZh) || "").trim();
    if (directIntro) {
      return directIntro;
    }

    var topic = state.dailyRadar.topic || state.dailyTopic || "当前领域";
    var title = String((item && (item.title || item.fullName || item.name)) || "").trim();
    var summary = getRadarOriginalSummaryText(item);
    var summaryHint = summary
      ? "原始摘要显示它和该方向的工具、方法或应用场景有关，适合先用摘要判断是否值得深入。"
      : "当前来源没有提供足够摘要，建议打开原文结合标题和元信息快速判断。";

    if (type === "github") {
      var repoMeta = [
        item && item.language ? "主要语言是 " + item.language : "",
        item && Number(item.stars || 0) ? "已有 " + Number(item.stars || 0) + " star" : ""
      ]
        .filter(Boolean)
        .join("，");
      return (
        "这是一个与“" +
        topic +
        "”相关的 GitHub 项目" +
        (title ? "（" + title + "）" : "") +
        (repoMeta ? "，" + repoMeta : "") +
        "。它适合用来发现新工具、开源实现或可复用工程入口。" +
        summaryHint
      );
    }

    var source = item && item.source === "huggingface" ? "Hugging Face Daily Papers" : "arXiv";
    var authors = item && Array.isArray(item.authors) && item.authors.length ? "，作者包括 " + item.authors.slice(0, 3).join("、") : "";
    return (
      "这是一篇来自 " +
      source +
      "、与“" +
      topic +
      "”相关的论文推荐" +
      (title ? "（" + title + "）" : "") +
      authors +
      "。适合先看摘要了解研究问题、方法和应用价值，再决定是否打开原文深读。" +
      summaryHint
    );
  }

  function getRadarReasonText(item, type) {
    var directReason = String((item && item.reasonZh) || "").trim();
    if (directReason) {
      return directReason;
    }

    var topic = state.dailyRadar.topic || state.dailyTopic || "当前领域";
    if (type === "github") {
      var stars = Number((item && item.stars) || 0);
      return (
        "它匹配“" +
        topic +
        "”关键词" +
        (stars ? "，并且已经积累了一定 star" : "") +
        "，适合作为候选工具或项目入口快速查看。"
      );
    }

    return "它和“" + topic + "”关键词相关，标题与摘要信息足够用来判断是否值得继续阅读。";
  }

  function getRadarOriginalSummaryText(item) {
    return String((item && (item.originalSummary || item.description || item.summary)) || "")
      .replace(/\s+/g, " ")
      .trim();
  }

  function renderOriginalSummary(container, summary) {
    var details = container.querySelector(".radar-original");
    if (!details) {
      return;
    }

    var cleanSummary = String(summary || "").trim();
    if (!cleanSummary) {
      details.hidden = true;
      return;
    }

    details.querySelector("p").textContent = cleanSummary;
  }

  function renderDailyWords() {
    if (!elements.dailyWordsList) {
      return;
    }

    if (elements.dailyWordLevel) {
      elements.dailyWordLevel.value = state.dailyWordLevel;
    }
    if (elements.dailyExamWindow) {
      elements.dailyExamWindow.textContent = state.dailyRadar.words.examWindow
        ? "下一次考试窗口：" + state.dailyRadar.words.examWindow
        : "CET 笔试通常在 6 月和 12 月。";
    }

    elements.dailyWordsList.replaceChildren();
    ensureDailyWordSession(false);
    var words = getCurrentSessionWords();
    if (elements.dailyWordProgressText) {
      elements.dailyWordProgressText.textContent = getWordSessionProgressText();
    }
    if (!words.length) {
      elements.dailyWordsList.append(createRadarEmpty("单词池还没加载出来。"));
      return;
    }

    var list = document.createElement("div");
    list.className = "word-simple-list";
    words.forEach(function (word) {
      var card = document.createElement("article");
      card.className = "word-simple-card";
      card.innerHTML = '<strong></strong><span></span><button class="text-button word-speak" type="button" aria-label="朗读单词">🔊</button>';
      card.querySelector("strong").textContent = word.word;
      card.querySelector("span").textContent = word.meaning;
      card.querySelector(".word-speak").addEventListener("click", function () {
        speakWord(word.word);
      });
      list.append(card);
    });
    elements.dailyWordsList.append(list);
  }

  function speakWord(word) {
    var text = String(word || "").trim();
    if (!text) {
      return;
    }
    if (!("speechSynthesis" in window)) {
      showToast("当前浏览器不支持语音朗读。");
      return;
    }
    try {
      window.speechSynthesis.cancel();
      var utterance = new SpeechSynthesisUtterance(text);
      utterance.lang = "en-US";
      utterance.rate = 0.9;
      window.speechSynthesis.speak(utterance);
    } catch (error) {
      showToast("朗读失败，请重试。");
    }
  }

  function createRadarEmpty(message) {
    var empty = document.createElement("p");
    empty.className = "radar-empty";
    empty.textContent = message;
    return empty;
  }

  function createRadarAction(label, onClick) {
    var button = document.createElement("button");
    button.className = "text-button";
    button.type = "button";
    button.textContent = label;
    button.addEventListener("click", onClick);
    return button;
  }

  function getCurrentDailyWords() {
    return state.dailyWordLevel === "cet6"
      ? state.dailyRadar.words.cet6
      : state.dailyRadar.words.cet4;
  }


  function getRadarDateKey() {
    var date = new Date();
    var month = String(date.getMonth() + 1).padStart(2, "0");
    var day = String(date.getDate()).padStart(2, "0");
    return date.getFullYear() + "-" + month + "-" + day;
  }

  function ensureDailyWordSession(force, offset) {
    var pool = getCurrentDailyWords();
    var dateKey = state.dailyRadar.words.dateKey || state.dailyRadar.dateKey || getRadarDateKey();
    var session = state.dailyWordSession || {};
    var orderedPool = getUniqueDailyWordPool(pool);
    var expectedSessionSize = getExpectedWordSessionSize(orderedPool);
    var poolWords = new Set(
      pool.map(function (word) {
        return word.word;
      })
    );

    var valid =
      !force &&
      session.level === state.dailyWordLevel &&
      session.dateKey === dateKey &&
      Array.isArray(session.words) &&
      session.words.length &&
      session.words.length === expectedSessionSize &&
      Number.isFinite(Number(session.offset || 0)) &&
      session.words.every(function (word) {
        return poolWords.has(word);
      });

    if (valid) {
      return;
    }

    var nextOffset = typeof offset === "number" ? offset : force ? 0 : Number(session.offset || 0);
    var selected = selectDailyWordBatch(orderedPool, nextOffset);
    state.dailyWordSession = {
      level: state.dailyWordLevel,
      dateKey: dateKey,
      offset: normalizeWordBatchOffset(orderedPool, nextOffset),
      words: selected.map(function (word) {
        return word.word;
      }),
      createdAt: new Date().toISOString()
    };
    saveDailyWordSession();
  }

  function getExpectedWordSessionSize(pool) {
    return Math.min(pool.length, WORD_SESSION_SIZE);
  }

  function getUniqueDailyWordPool(pool) {
    return pool.filter(function (word, index, list) {
      return list.findIndex(function (item) {
        return item.word === word.word;
      }) === index;
    });
  }


  function normalizeWordBatchOffset(pool, offset) {
    if (!pool.length) {
      return 0;
    }

    var numericOffset = Number.isFinite(Number(offset)) ? Number(offset) : 0;
    return ((numericOffset % pool.length) + pool.length) % pool.length;
  }

  function selectDailyWordBatch(pool, offset) {
    if (!pool.length) {
      return [];
    }
    if (pool.length <= WORD_SESSION_SIZE) {
      return pool.slice();
    }

    var start = normalizeWordBatchOffset(pool, offset);
    var selected = [];
    for (var index = 0; index < WORD_SESSION_SIZE; index += 1) {
      selected.push(pool[(start + index) % pool.length]);
    }
    return selected;
  }

  function getCurrentSessionWords() {
    ensureDailyWordSession(false);
    var poolByWord = new Map(
      getCurrentDailyWords().map(function (word) {
        return [word.word, word];
      })
    );
    return ((state.dailyWordSession && state.dailyWordSession.words) || [])
      .map(function (word) {
        return poolByWord.get(word);
      })
      .filter(Boolean);
  }

  async function changeDailyWordBatch() {
    var pool = getCurrentDailyWords();
    if (pool.length > 0 && pool.length < WORD_SESSION_SIZE && !state.dailyLoading) {
      showToast("当前词库不足 10 个，正在刷新词库。");
      await loadDailyRadar(Boolean(state.adminToken));
      pool = getCurrentDailyWords();
      if (pool.length > 0 && pool.length < WORD_SESSION_SIZE) {
        showToast("当前词库不足 10 个，已显示全部。");
        renderDailyWords();
        renderQuickLauncher();
        return;
      }
    }

    var currentOffset = state.dailyWordSession ? Number(state.dailyWordSession.offset || 0) : 0;
    ensureDailyWordSession(true, currentOffset + WORD_SESSION_SIZE);
    renderDailyWords();
    renderQuickLauncher();
  }

  function getWordSessionProgressText() {
    ensureDailyWordSession(false);
    if (!state.dailyWordSession || !state.dailyWordSession.words || !state.dailyWordSession.words.length) {
      return "0 个词";
    }
    return state.dailyWordSession.words.length + " 个词";
  }

  async function loadDailyRadar(force) {
    state.dailyLoading = true;
    state.dailyError = "";
    renderDailyRadar();

    try {
      var params = new URLSearchParams();
      params.set("topic", state.dailyTopic || "ai");
      if (force) {
        params.set("refresh", String(Date.now()));
      }
      var suffix = "?" + params.toString();
      // 管理员登录时带上凭据，服务端才会为没有缓存的领域实时抓取（公开访问只读缓存）。
      var requestOptions = state.adminToken ? { headers: adminHeaders() } : undefined;
      state.dailyRadar = normalizeDailyRadar(await requestJson("/api/daily" + suffix, requestOptions));
      state.dailyTopic = state.dailyRadar.topic || state.dailyTopic;
      recordDailyTopicHistory(state.dailyTopic);
      ensureDailyWordSession(true);
    } catch (error) {
      state.dailyError = error.message || "每日雷达暂时不可用。";
      state.dailyRadar = getEmptyDailyRadar();
    } finally {
      state.dailyLoading = false;
      renderDailyRadar();
      renderQuickLauncher();
    }
  }

  function refreshDailyRadar() {
    if (!state.adminToken) {
      showToast("强制刷新需要管理员模式，已重新读取缓存。");
      loadDailyRadar(false);
      return;
    }

    loadDailyRadar(true);
  }

  async function saveDailyGithubLink(repo) {
    if (!ensureAdminMode("保存 GitHub 热点需要管理员口令。")) {
      return;
    }

    var introText = getRadarIntroText(repo, "github");
    var reasonText = getRadarReasonText(repo, "github");

    try {
      await saveRemoteLink(
        normalizeLink({
          id: "github-" + Date.now(),
          title: repo.title,
          url: repo.url,
          category: "GitHub 热点",
          tags: ["GitHub", state.dailyTopic, repo.language].filter(Boolean),
          useCase: "研究",
          description: introText,
          note:
            "中文介绍：" +
            introText +
            "\n推荐理由：" +
            reasonText +
            "\n原始摘要：" +
            (repo.originalSummary || repo.description || "暂无") +
            "\nStars: " +
            repo.stars +
            "\nLanguage: " +
            (repo.language || "Unknown"),
          visibility: VISIBILITY_PRIVATE,
          source: "remote"
        })
      );
      render();
      showToast("GitHub 热点已保存为私有链接。");
    } catch (error) {
      showToast(error.message || "保存 GitHub 热点失败。");
    }
  }

  async function saveDailyPaperNote(paper) {
    if (!ensureAdminMode("保存论文推荐需要管理员口令。")) {
      return;
    }

    var introText = getRadarIntroText(paper, "paper");
    var reasonText = getRadarReasonText(paper, "paper");

    try {
      await saveRemoteNote(
        normalizeStandaloneNote({
          id: "paper-" + Date.now(),
          title: paper.title,
          category: "论文推荐",
          tags: ["论文", state.dailyTopic, paper.source].filter(Boolean),
          useCase: "研究",
          content:
            "链接：" +
            paper.url +
            "\n来源：" +
            paper.source +
            "\n作者：" +
            (paper.authors.join(", ") || "未知") +
            "\n中文介绍：" +
            introText +
            "\n推荐理由：" +
            reasonText +
            "\n\n" +
            (paper.originalSummary || paper.summary),
          visibility: VISIBILITY_PRIVATE,
          favorite: false,
          source: "remote"
        })
      );
      render();
      showToast("论文已保存为私有笔记。");
    } catch (error) {
      showToast(error.message || "保存论文失败。");
    }
  }

  function openDailyRadar() {
    if (!state.lazyFeatures.radar) {
      return ensureLazyFeature("radar", elements.openDailyRadarButton, openDailyRadar);
    }
    if (!elements.dailyRadarDialog) {
      return;
    }
    if (elements.dailyTopicInput) {
      elements.dailyTopicInput.value = state.dailyTopic || "ai";
    }
    openModal(elements.dailyRadarDialog);
    if (!state.dailyRadar.generatedAt && !state.dailyLoading) {
      loadDailyRadar(false);
    } else {
      renderDailyRadar();
    }
  }

  function closeDailyRadar() {
    closeModal(elements.dailyRadarDialog);
  }

  function handleDailySearch(event) {
    if (event) {
      event.preventDefault();
    }
    state.dailyTopic = normalizeDailyTopicInput(elements.dailyTopicInput ? elements.dailyTopicInput.value : state.dailyTopic);
    if (elements.dailyTopicInput) {
      elements.dailyTopicInput.value = state.dailyTopic;
    }
    loadDailyRadar(false);
  }


export { openDailyRadar, closeDailyRadar, handleDailySearch, refreshDailyRadar, renderDailyRadar, renderDailyWords, changeDailyWordBatch, loadDailyRadar, ensureDailyWordSession, normalizeDailyTopicInput };
