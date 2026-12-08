import { getRuntime } from "../core/runtime.js";

const runtime = getRuntime();

const {
  BACKUP_FORMAT,
  ENCRYPTED_BACKUP_FORMAT,
  EXPORT_MODE_BACKUP,
  EXPORT_MODE_SHARE,
  SHARE_FORMAT,
  UNCATEGORIZED,
  VISIBILITY_PRIVATE,
  buildTaxonomy,
  closeModal,
  confirmActionDialog,
  elements,
  ensureAdminMode,
  ensureRemoteComplete,
  getAllItems,
  isValidUrl,
  loadLazyFeature,
  loadRemoteLinks,
  mergeLinks,
  normalizeLink,
  normalizeName,
  normalizeStandaloneNote,
  openModal,
  promptActionDialog,
  rebuildVisibleLinks,
  render,
  saveAll,
  saveLastBackupAt,
  saveRemoteLink,
  saveRemoteNote,
  showToast,
  sortByChinese,
  sortLinks,
  state,
  updateRemoteLink,
  updateRemoteNote
} = runtime;


function loadBackupCrypto() {
  return loadLazyFeature("backup-crypto");
}


  async function exportLinks() {
    if (getExportMode() === EXPORT_MODE_BACKUP) {
      return exportFullBackup();
    }

    await ensureRemoteComplete();
    var sortedLinks = state.links.slice().sort(sortLinks);
    var mode = getExportMode();
    if (mode === "bookmarks") {
      exportBrowserBookmarks(sortedLinks);
      return;
    }
    var payload = createShareExportPayload(sortedLinks.map(cleanExportLink));
    var filename =
      mode === EXPORT_MODE_BACKUP
        ? "sparkbox-backup-" + new Date().toISOString().slice(0, 10) + ".json"
        : "sparkbox-bookmarks-" + new Date().toISOString().slice(0, 10) + ".json";

    var blob = new Blob([JSON.stringify(payload, null, 2)], { type: "application/json" });
    var url = URL.createObjectURL(blob);
    var link = document.createElement("a");
    link.href = url;
    link.download = filename;
    link.click();
    URL.revokeObjectURL(url);
    saveLastBackupAt();
    showToast(mode === EXPORT_MODE_BACKUP ? "完整备份已导出（含 2FA 密钥，请妥善保管）。" : "Obsession 收藏清单已导出。");
  }

  function getExportMode() {
    return elements.exportMode && elements.exportMode.value === EXPORT_MODE_BACKUP
      ? EXPORT_MODE_BACKUP
      : elements.exportMode && elements.exportMode.value === "bookmarks"
        ? "bookmarks"
        : EXPORT_MODE_SHARE;
  }

  function exportBrowserBookmarks(links) {
    var html = buildBookmarkExportHtml(links);
    var blob = new Blob([html], { type: "text/html;charset=utf-8" });
    var url = URL.createObjectURL(blob);
    var link = document.createElement("a");
    link.href = url;
    link.download = "obsession-bookmarks-" + new Date().toISOString().slice(0, 10) + ".html";
    link.click();
    window.setTimeout(function () {
      URL.revokeObjectURL(url);
    }, 1000);
    saveLastBackupAt();
    showToast("浏览器书签已导出，可在 Chrome 书签管理器中导入。", 4200);
  }

  function buildBookmarkExportHtml(links) {
    var byCategory = new Map();
    (Array.isArray(links) ? links : []).forEach(function (link) {
      if (!link.url || link.type === "note") {
        return;
      }
      var category = link.category || "未分类";
      if (!byCategory.has(category)) {
        byCategory.set(category, []);
      }
      byCategory.get(category).push(link);
    });

    var lines = [
      "<!DOCTYPE NETSCAPE-Bookmark-file-1>",
      "<!-- Saved from Obsession SparkBox -->",
      '<META HTTP-EQUIV="Content-Type" CONTENT="text/html; charset=UTF-8">',
      "<TITLE>Bookmarks</TITLE>",
      "<H1>Obsession 收藏</H1>",
      "<DL><p>"
    ];
    Array.from(byCategory.keys()).sort(function (left, right) {
      return left.localeCompare(right, "zh-Hans-CN");
    }).forEach(function (category) {
      lines.push("    <DT><H3>" + escapeBookmarkHtml(category) + "</H3>");
      lines.push("    <DL><p>");
      byCategory.get(category).forEach(function (link) {
        var addDate = toBookmarkTimestamp(link.addedAt);
        lines.push(
          "        <DT><A HREF=\"" + escapeBookmarkHtml(link.url) + "\"" +
          (addDate ? ' ADD_DATE="' + addDate + '"' : "") +
          ">" + escapeBookmarkHtml(link.title) + "</A>"
        );
        if (link.description) {
          lines.push("        <DD>" + escapeBookmarkHtml(link.description));
        }
      });
      lines.push("    </DL><p>");
    });
    lines.push("</DL><p>");
    return lines.join("\n");
  }

  function escapeBookmarkHtml(value) {
    return String(value == null ? "" : value)
      .replace(/&/g, "&amp;")
      .replace(/</g, "&lt;")
      .replace(/>/g, "&gt;")
      .replace(/"/g, "&quot;");
  }

  function toBookmarkTimestamp(addedAt) {
    var time = Date.parse(String(addedAt || ""));
    if (!Number.isFinite(time)) {
      return 0;
    }
    return Math.floor(time / 1000);
  }

  async function exportFullBackup() {
    await ensureRemoteComplete();
    var password = await promptActionDialog({
      title: "导出完整备份",
      message: "可选设置备份口令。留空会导出兼容的明文 JSON；填写后将使用 WebCrypto 加密。口令无法找回，丢失即无法恢复备份。",
      inputLabel: "备份口令（可选）",
      inputType: "password",
      confirmText: "导出"
    });
    if (password === null) {
      return;
    }

    var payload = createFullBackupPayload();
    var output = payload;
    if (password) {
      var backupCrypto = await loadBackupCrypto();
      if (!backupCrypto || typeof backupCrypto.encryptBackupPayload !== "function") {
        showToast("当前浏览器不支持备份加密。", 4200);
        return;
      }
      try {
        output = await backupCrypto.encryptBackupPayload(payload, password);
      } catch (error) {
        showToast("备份加密失败，请稍后重试。", 4200);
        return;
      }
    }

    var blob = new Blob([JSON.stringify(output, null, 2)], { type: "application/json" });
    var url = URL.createObjectURL(blob);
    var link = document.createElement("a");
    link.href = url;
    link.download = "obsession-sparkbox-backup-" + new Date().toISOString().slice(0, 10) + ".json";
    link.click();
    URL.revokeObjectURL(url);
    saveLastBackupAt();
    showToast(
      password
        ? "完整备份已导出并加密，请妥善保管口令。"
        : "完整备份已导出（含 2FA 密钥，请妥善保管）。",
      4200
    );
  }

  function createShareExportPayload(links) {
    var bookmarks = (Array.isArray(links) ? links : state.links.slice().sort(sortLinks)).map(cleanExportLink);
    return {
      format: SHARE_FORMAT,
      name: "Obsession AI 收藏清单",
      exportedAt: new Date().toISOString(),
      count: bookmarks.length,
      bookmarks: bookmarks
    };
  }

  function createBackupExportPayload() {
    return createFullBackupPayload();
  }

  function createFullBackupPayload() {
    return {
      format: BACKUP_FORMAT,
      version: 1,
      exportedAt: new Date().toISOString(),
      links: state.links.slice().sort(sortLinks).map(cleanBackupLink),
      notes: state.notes.slice().sort(sortLinks).map(cleanBackupNote)
    };
  }

  function getExportCategories() {
    var names = [];
    var seen = new Set();
    function add(name) {
      var value = String(name == null ? "" : name).trim() || UNCATEGORIZED;
      var key = value.toLowerCase();
      if (seen.has(key)) {
        return;
      }
      seen.add(key);
      names.push(value);
    }
    state.links.slice().sort(sortLinks).forEach(function (link) {
      add(link.category);
    });
    state.notes.slice().sort(sortLinks).forEach(function (note) {
      add(note.category);
    });
    return sortByChinese(names).map(function (name) {
      var links = state.links.filter(function (link) {
        return (String(link.category == null ? "" : link.category).trim() || UNCATEGORIZED) === name;
      }).sort(sortLinks);
      var notes = state.notes.filter(function (note) {
        return (String(note.category == null ? "" : note.category).trim() || UNCATEGORIZED) === name;
      }).sort(sortLinks);
      return { name: name, links: links, notes: notes, count: links.length + notes.length };
    }).filter(function (group) {
      return group.count > 0;
    });
  }

  function slugForCategory(name) {
    return String(name || UNCATEGORIZED)
      .replace(/[\\/:*?"<>|]+/g, "-")
      .replace(/\s+/g, "-")
      .replace(/^-+|-+$/g, "") || "category";
  }

  function downloadCategoryFile(name, content, extension, mime) {
    var stamp = new Date().toISOString().slice(0, 10);
    var blob = new Blob([content], { type: mime || "text/plain;charset=utf-8" });
    var url = URL.createObjectURL(blob);
    var link = document.createElement("a");
    link.href = url;
    link.download = "obsession-" + slugForCategory(name) + "-" + stamp + "." + extension;
    link.click();
    window.setTimeout(function () {
      URL.revokeObjectURL(url);
    }, 1000);
    return link.download;
  }

  function buildCategoryMarkdown(group) {
    var lines = ["# " + group.name, "", "> 共 " + group.count + " 项 · " + new Date().toISOString().slice(0, 10), ""];
    if (group.links.length) {
      lines.push("## 网站");
      lines.push("");
      group.links.forEach(function (link) {
        var meta = [];
        if (Array.isArray(link.tags) && link.tags.length) meta.push(link.tags.join(" / "));
        if (link.visibility === VISIBILITY_PRIVATE) meta.push("私有");
        lines.push("- [" + link.title + "](" + link.url + ")" + (meta.length ? " — " + meta.join(" · ") : ""));
        if (link.description) lines.push("  " + link.description);
      });
      lines.push("");
    }
    if (group.notes.length) {
      lines.push("## 笔记");
      lines.push("");
      group.notes.forEach(function (note) {
        lines.push("### " + note.title);
        lines.push("");
        lines.push(String(note.content || "").trim());
        lines.push("");
      });
    }
    return lines.join("\n");
  }

  function buildCategoryCsv(group) {
    var rows = [["类别", "类型", "标题", "网址", "标签", "用途", "可见性", "备注", "添加时间"].join(",")];
    function cell(value) {
      var text = String(value == null ? "" : value).replace(/"/g, '""');
      return '"' + text + '"';
    }
    group.links.forEach(function (link) {
      rows.push([
        cell(group.name),
        cell("网站"),
        cell(link.title),
        cell(link.url),
        cell(Array.isArray(link.tags) ? link.tags.join(" ") : ""),
        cell(link.useCase),
        cell(link.visibility),
        cell(link.description || ""),
        cell(link.addedAt)
      ].join(","));
    });
    group.notes.forEach(function (note) {
      rows.push([
        cell(group.name),
        cell("笔记"),
        cell(note.title),
        cell(""),
        cell(Array.isArray(note.tags) ? note.tags.join(" ") : ""),
        cell(note.useCase),
        cell(note.visibility),
        cell(String(note.content || "").replace(/\r?\n/g, " ")),
        cell(note.addedAt)
      ].join(","));
    });
    return "\ufeff" + rows.join("\r\n") + "\r\n";
  }

  async function exportCategoryDialog() {
    await ensureRemoteComplete();
    var groups = getExportCategories();
    if (!groups.length) {
      showToast("当前没有可导出的分类。");
      return;
    }
    var choice = await promptActionDialog({
      title: "按分类单独导出",
      message: "共 " + groups.length + " 个分类：" + groups.map(function (group) {
        return group.name + "（" + group.count + "）";
      }).join("、") + "。输入分类名称即只导出该类；留空导出全部分类。",
      inputLabel: "分类名称（可留空）",
      defaultValue: groups[0] ? groups[0].name : "",
      confirmText: "下一步"
    });
    if (choice === null) {
      return;
    }
    var wanted = String(choice).trim();
    var picked = groups;
    if (wanted) {
      var matched = groups.filter(function (group) {
        return group.name === wanted;
      });
      if (!matched.length) {
        showToast("没有找到分类「" + wanted + "」。", 3600);
        return;
      }
      picked = matched;
    }
    await exportCategoryGroups(picked);
  }

  async function exportCategory(name) {
    await ensureRemoteComplete();
    var groups = getExportCategories();
    if (!groups.length) {
      showToast("当前没有可导出的分类。");
      return;
    }
    if (!name) {
      return exportCategoryDialog();
    }
    var matched = groups.filter(function (group) {
      return group.name === name;
    });
    if (!matched.length) {
      showToast("「" + name + "」里还没有收藏。", 3600);
      return;
    }
    await exportSingleCategory(matched[0]);
  }

  async function exportCategoryGroups(groups) {
    if (groups.length === 1) {
      await exportSingleCategory(groups[0]);
      return;
    }
    var results = [];
    groups.forEach(function (group) {
      results.push(downloadCategoryFile(group.name, buildCategoryMarkdown(group), "md"));
    });
    showToast("已导出 " + results.length + " 个分类文件（Markdown）。", 4200);
  }

  async function exportSingleCategory(group) {
    var format = await promptActionDialog({
      title: "导出「" + group.name + "」",
      message: "共 " + group.links.length + " 个网站、" + group.notes.length + " 条笔记。格式可填 markdown / csv / html / json。",
      inputLabel: "导出格式",
      defaultValue: "markdown",
      confirmText: "导出"
    });
    if (format === null) {
      return;
    }
    var mode = String(format).trim().toLowerCase();
    var extension = "md";
    var content = buildCategoryMarkdown(group);
    var mime = "text/markdown;charset=utf-8";
    if (mode === "csv") {
      extension = "csv";
      content = buildCategoryCsv(group);
      mime = "text/csv;charset=utf-8";
    } else if (mode === "html") {
      extension = "html";
      content = buildBookmarkExportHtml(group.links);
      mime = "text/html;charset=utf-8";
    } else if (mode === "json") {
      var payload = createShareExportPayload(group.links.map(cleanExportLink));
      payload.name = group.name;
      payload.notes = group.notes.map(function (note) {
        return { title: note.title, content: note.content, tags: note.tags, category: note.category };
      });
      extension = "json";
      content = JSON.stringify(payload, null, 2);
      mime = "application/json";
    }
    downloadCategoryFile(group.name, content, extension, mime);
    showToast("「" + group.name + "」已导出为 " + extension.toUpperCase() + "。", 3600);
  }

  function cleanExportLink(link) {
    var output = {
      title: link.title,
      url: link.url,
      category: link.category
    };
    if (Array.isArray(link.tags) && link.tags.length) {
      output.tags = link.tags;
    }
    if (link.description) {
      output.description = link.description;
    }
    if (link.note) {
      output.note = link.note;
    }
    if (link.useCase) {
      output.useCase = link.useCase;
    }
    return output;
  }

  function cleanBackupLink(link) {
    return {
      id: link.id,
      title: link.title,
      url: link.url,
      category: link.category,
      tags: link.tags,
      useCase: link.useCase,
      description: link.description,
      note: link.note,
      visibility: link.visibility,
      favorite: link.favorite,
      imageUrl: link.imageUrl,
      faviconUrl: link.faviconUrl,
      addedAt: link.addedAt
    };
  }

  function cleanBackupNote(note) {
    return {
      id: note.id,
      title: note.title,
      content: note.content,
      category: note.category,
      tags: note.tags,
      useCase: note.useCase,
      visibility: note.visibility,
      favorite: note.favorite,
      addedAt: note.addedAt,
      updatedAt: note.updatedAt
    };
  }

  function isBookmarkHtmlFile(file) {
    var name = String(file && file.name || "").toLowerCase();
    return /\.x?html?$/.test(name) || String(file && file.type || "") === "text/html";
  }

  function parseBrowserBookmarks(html) {
    var doc = new DOMParser().parseFromString(String(html || ""), "text/html");
    var anchors = Array.from(doc.querySelectorAll("a[href]"));
    var seen = new Set();
    var items = [];
    anchors.forEach(function (anchor) {
      var href = anchor.getAttribute("href") || "";
      if (!/^https?:\/\//i.test(href)) {
        return;
      }
      var key = href.toLowerCase();
      if (seen.has(key)) {
        return;
      }
      seen.add(key);
      items.push({
        title: (anchor.textContent || "").trim() || href,
        url: href,
        category: findBookmarkFolder(anchor) || "导入书签"
      });
    });
    return items;
  }

  function findBookmarkFolder(anchor) {
    var container = anchor.closest("dl");
    var sibling = container ? container.previousElementSibling : null;
    var hops = 0;
    while (sibling && hops < 3) {
      hops += 1;
      if (sibling.tagName === "H3" && sibling.textContent.trim()) {
        return sibling.textContent.trim();
      }
      var heading = sibling.querySelector ? sibling.querySelector("h3") : null;
      if (heading && heading.textContent.trim()) {
        return heading.textContent.trim();
      }
      sibling = sibling.previousElementSibling;
    }
    return "";
  }

  async function importBrowserBookmarks(items) {
    var existing = new Set(
      state.links
        .filter(function (link) { return link.url; })
        .map(function (link) { return String(link.url).toLowerCase(); })
    );
    var fresh = items.filter(function (item) {
      return !existing.has(item.url.toLowerCase());
    });

    var message = fresh.length
      ? "书签文件共 " + items.length + " 个网址，排除 " + (items.length - fresh.length) +
        " 个已存在。将把 " + fresh.length + " 个新网址保存为私有收藏（跳过 AI 识别）。"
      : "书签文件共 " + items.length + " 个网址，但都已在收藏里，无需导入。";
    var confirmed = await confirmActionDialog({
      title: "导入浏览器书签",
      message: message,
      confirmText: fresh.length ? "开始导入" : "知道了",
      showCancel: fresh.length > 0
    });
    if (!confirmed || !fresh.length) {
      return;
    }

    if (!ensureAdminMode("导入书签到云端需要管理员口令。")) {
      return;
    }

    var failures = 0;
    for (var index = 0; index < fresh.length; index += 1) {
      var item = fresh[index];
      if (fresh.length > 5 && index % 10 === 0 && index > 0) {
        showToast("正在导入 " + index + "/" + fresh.length + "…", 2000);
      }
      try {
        await saveRemoteLink(
          normalizeLink({
            title: item.title,
            url: item.url,
            category: item.category,
            tags: ["书签导入"],
            visibility: VISIBILITY_PRIVATE,
            source: "remote"
          })
        );
      } catch (error) {
        failures += 1;
      }
    }
    await loadRemoteLinks();
    await ensureRemoteComplete();
    render();
    showToast(
      "书签导入完成：成功 " + (fresh.length - failures) + " 个" + (failures ? "，失败 " + failures + " 个" : "") + "。",
      4200
    );
  }


  function importLinks(file) {
    if (!file) {
      return;
    }

    var reader = new FileReader();
    reader.addEventListener("load", async function () {
      try {
        if (isBookmarkHtmlFile(file)) {
          var bookmarkItems = parseBrowserBookmarks(String(reader.result || ""));
          if (!bookmarkItems.length) {
            throw new Error("书签文件里没有找到网址。");
          }
          await importBrowserBookmarks(bookmarkItems);
          return;
        }

        var parsed = JSON.parse(String(reader.result || "[]"));
        if (isEncryptedBackupPayload(parsed)) {
          parsed = await decryptEncryptedBackup(parsed);
        }
        if (parsed.format === BACKUP_FORMAT || isBackupImportPayload(parsed)) {
          showBackupImportPreview(parsed);
          return;
        }

        importShareLinks(parsed);
        return;
        var importedLinks = Array.isArray(parsed) ? parsed : parsed.links;
        if (!Array.isArray(importedLinks)) {
          throw new Error("JSON must contain links");
        }

        var imported = importedLinks.map(function (link) {
          return normalizeLink(Object.assign({}, link, { source: "local" }));
        });
        var importedTaxonomy = Array.isArray(parsed)
          ? null
          : {
              categories: parsed.taxonomy && parsed.taxonomy.categories,
              tags: parsed.taxonomy && parsed.taxonomy.tags
            };

        state.localLinks = mergeLinks(state.localLinks, imported);
        rebuildVisibleLinks();
        state.taxonomy = buildTaxonomy(getAllItems(), {
          categories: state.taxonomy.categories.concat(
            Array.isArray(importedTaxonomy && importedTaxonomy.categories)
              ? importedTaxonomy.categories
              : []
          ),
          tags: state.taxonomy.tags.concat(
            Array.isArray(importedTaxonomy && importedTaxonomy.tags) ? importedTaxonomy.tags : []
          )
        });
        saveAll();
        render();
        showToast("已导入 " + imported.length + " 个链接。");
      } catch (error) {
        if (error && error.message === "已取消导入。") {
          return;
        }
        if (error && (error.message === "口令不正确或文件已损坏" || error.message === "当前浏览器不支持备份解密。")) {
          showToast(error.message, 4200);
        } else {
          showToast("导入失败，请检查 JSON 格式。");
        }
      } finally {
        elements.importInput.value = "";
      }
    });
    reader.readAsText(file);
  }

  function isEncryptedBackupPayload(parsed) {
    return Boolean(parsed && typeof parsed === "object" && parsed.format === ENCRYPTED_BACKUP_FORMAT);
  }

  async function decryptEncryptedBackup(envelope) {
    var password = await promptActionDialog({
      title: "解密完整备份",
      message: "请输入导出时设置的备份口令。口令无法找回，丢失即无法恢复备份。",
      inputLabel: "备份口令",
      inputType: "password",
      confirmText: "解密"
    });
    if (password === null) {
      throw new Error("已取消导入。");
    }

    var backupCrypto = await loadBackupCrypto();
    if (!backupCrypto || typeof backupCrypto.decryptBackupPayload !== "function") {
      throw new Error("当前浏览器不支持备份解密。");
    }
    return backupCrypto.decryptBackupPayload(envelope, password);
  }

  function isBackupImportPayload(parsed) {
    return Boolean(
      parsed &&
        typeof parsed === "object" &&
        !Array.isArray(parsed) &&
        (parsed.format === BACKUP_FORMAT || Array.isArray(parsed.notes))
    );
  }

  function importFullBackup(parsed) {
    return importBackupPayload(parsed);
  }

  function showBackupImportPreview(parsed) {
    if (!ensureAdminMode("导入完整备份需要管理员口令。")) {
      return;
    }

    var plan = buildBackupImportPlan(parsed);
    state.pendingBackupImport = parsed;
    state.failedBackupImport = null;
    if (elements.retryBackupImport) {
      elements.retryBackupImport.hidden = true;
    }
    renderBackupImportPreview(plan);
    openModal(elements.backupPreviewDialog);
  }

  function buildBackupImportPlan(parsed) {
    var rawLinks = Array.isArray(parsed && parsed.links) ? parsed.links : [];
    var rawNotes = Array.isArray(parsed && parsed.notes) ? parsed.notes : [];
    var existingLinkIds = new Set(
      state.remoteLinks.map(function (link) {
        return link.id;
      })
    );
    var existingLinkUrls = new Map(
      state.remoteLinks.map(function (link) {
        return [String(link.url || "").toLowerCase(), link.id];
      })
    );
    var existingNoteIds = new Set(
      state.notes.map(function (note) {
        return note.id;
      })
    );
    var existingNoteKeys = new Map(
      state.notes.map(function (note) {
        return [getNoteConflictKey(note), note.id];
      })
    );
    var incomingLinkIds = new Set();
    var incomingLinkUrls = new Map();
    var incomingNoteIds = new Set();
    var incomingNoteKeys = new Map();
    var plan = {
      links: [],
      notes: [],
      linkAdds: 0,
      linkUpdates: 0,
      noteAdds: 0,
      noteUpdates: 0,
      conflicts: [],
      skipped: []
    };

    rawLinks.forEach(function (rawLink, index) {
      try {
        var link = normalizeLink(Object.assign({}, rawLink, { source: "remote" }));
        if (!isValidUrl(link.url)) {
          plan.skipped.push("链接 " + (rawLink && rawLink.title ? rawLink.title : index + 1) + "：网址无效");
          return;
        }

        var linkId = String(link.id || "").trim();
        var linkUrl = String(link.url || "").toLowerCase();
        if (incomingLinkIds.has(linkId)) {
          plan.conflicts.push("链接 " + link.title + "：备份内存在重复 ID");
          return;
        }
        if (incomingLinkUrls.has(linkUrl)) {
          plan.conflicts.push("链接 " + link.title + "：备份内存在重复网址");
          return;
        }

        var urlOwner = existingLinkUrls.get(linkUrl);
        if (urlOwner && urlOwner !== link.id) {
          plan.conflicts.push("链接 " + link.title + "：网址已被其他收藏使用");
          return;
        }
        var action = existingLinkIds.has(link.id) ? "update" : "add";
        if (action === "update") {
          plan.linkUpdates += 1;
        } else {
          plan.linkAdds += 1;
        }
        incomingLinkIds.add(linkId);
        incomingLinkUrls.set(linkUrl, linkId);
        plan.links.push({ action: action, item: link });
      } catch (error) {
        plan.skipped.push("链接 " + (index + 1) + "：格式无法识别");
      }
    });

    rawNotes.forEach(function (rawNote, index) {
      try {
        var note = normalizeStandaloneNote(Object.assign({}, rawNote, { source: "remote" }));
        var noteId = String(note.id || "").trim();
        var noteKey = getNoteConflictKey(note);
        if (incomingNoteIds.has(noteId)) {
          plan.conflicts.push("笔记 " + note.title + "：备份内存在重复 ID");
          return;
        }
        if (incomingNoteKeys.has(noteKey)) {
          plan.conflicts.push("笔记 " + note.title + "：备份内存在同分类同名笔记");
          return;
        }

        var noteOwner = existingNoteKeys.get(noteKey);
        if (noteOwner && noteOwner !== note.id) {
          plan.conflicts.push("笔记 " + note.title + "：同分类已有同名笔记");
          return;
        }
        var action = existingNoteIds.has(note.id) ? "update" : "add";
        if (action === "update") {
          plan.noteUpdates += 1;
        } else {
          plan.noteAdds += 1;
        }
        incomingNoteIds.add(noteId);
        incomingNoteKeys.set(noteKey, noteId);
        plan.notes.push({ action: action, item: note });
      } catch (error) {
        plan.skipped.push("笔记 " + (index + 1) + "：格式无法识别");
      }
    });

    return plan;
  }

  function getNoteConflictKey(note) {
    return [normalizeName(note.category), normalizeName(note.title)].join("::").toLowerCase();
  }

  function renderBackupImportPreview(plan) {
    if (!elements.backupPreviewBody) {
      return;
    }

    elements.backupPreviewBody.replaceChildren();
    var summary = document.createElement("div");
    summary.className = "backup-preview-summary";
    summary.innerHTML = "<strong></strong><span></span><span></span><span></span>";
    summary.querySelector("strong").textContent = "导入预览";
    summary.querySelectorAll("span")[0].textContent =
      "链接：新增 " + plan.linkAdds + "，更新 " + plan.linkUpdates;
    summary.querySelectorAll("span")[1].textContent =
      "笔记：新增 " + plan.noteAdds + "，更新 " + plan.noteUpdates;
    summary.querySelectorAll("span")[2].textContent =
      "冲突 " + plan.conflicts.length + "，跳过 " + plan.skipped.length;
    elements.backupPreviewBody.append(summary);

    var groups = document.createElement("div");
    groups.className = "backup-preview-groups";
    renderBackupPreviewGroup(
      groups,
      "新增",
      plan.links
        .filter(function (entry) {
          return entry.action === "add";
        })
        .map(function (entry) {
          return "链接 · " + entry.item.title;
        })
        .concat(
          plan.notes
            .filter(function (entry) {
              return entry.action === "add";
            })
            .map(function (entry) {
              return "笔记 · " + entry.item.title;
            })
        )
    );
    renderBackupPreviewGroup(
      groups,
      "更新",
      plan.links
        .filter(function (entry) {
          return entry.action === "update";
        })
        .map(function (entry) {
          return "链接 · " + entry.item.title;
        })
        .concat(
          plan.notes
            .filter(function (entry) {
              return entry.action === "update";
            })
            .map(function (entry) {
              return "笔记 · " + entry.item.title;
            })
        )
    );
    renderBackupPreviewGroup(groups, "冲突", plan.conflicts);
    renderBackupPreviewGroup(groups, "跳过", plan.skipped);
    elements.backupPreviewBody.append(groups);

    if (plan.conflicts.length || plan.skipped.length) {
      var list = document.createElement("ul");
      list.className = "backup-preview-list";
      plan.conflicts.concat(plan.skipped).slice(0, 12).forEach(function (message) {
        var item = document.createElement("li");
        item.textContent = message;
        list.append(item);
      });
      elements.backupPreviewBody.append(list);
    }

    if (elements.confirmBackupImport) {
      elements.confirmBackupImport.disabled = plan.links.length + plan.notes.length === 0 || plan.conflicts.length > 0;
    }
  }

  function renderBackupPreviewGroup(container, title, items) {
    var section = document.createElement("section");
    section.className = "backup-preview-group";
    var heading = document.createElement("h3");
    heading.textContent = title + " · " + items.length;
    section.append(heading);

    if (!items.length) {
      var empty = document.createElement("p");
      empty.textContent = "没有项目。";
      section.append(empty);
      container.append(section);
      return;
    }

    var list = document.createElement("ul");
    items.slice(0, 8).forEach(function (message) {
      var item = document.createElement("li");
      item.textContent = message;
      list.append(item);
    });
    if (items.length > 8) {
      var more = document.createElement("li");
      more.textContent = "还有 " + (items.length - 8) + " 项未显示。";
      list.append(more);
    }
    section.append(list);
    container.append(section);
  }

  async function confirmBackupImport() {
    if (!state.pendingBackupImport) {
      closeModal(elements.backupPreviewDialog);
      return;
    }

    var parsed = state.pendingBackupImport;
    state.pendingBackupImport = null;
    closeModal(elements.backupPreviewDialog);
    await importBackupPayload(parsed);
  }

  async function importBackupPayload(parsed) {
    if (!ensureAdminMode("导入完整备份需要管理员口令。")) {
      return;
    }

    var plan = buildBackupImportPlan(parsed);
    if (plan.conflicts.length) {
      state.failedBackupImport = null;
      if (elements.retryBackupImport) {
        elements.retryBackupImport.hidden = true;
      }
      setBackupImportStatus("完整备份存在冲突，请先处理后再导入。", "error");
      renderBackupImportPreview(plan);
      openModal(elements.backupPreviewDialog);
      return;
    }

    state.failedBackupImport = null;
    if (elements.retryBackupImport) {
      elements.retryBackupImport.hidden = true;
    }
    var result = await executeBackupImportEntries(plan.links, plan.notes);
    await finishBackupImportResult(result, plan.links.length + plan.notes.length);
  }

  async function executeBackupImportEntries(linkEntries, noteEntries) {
    var successes = [];
    var failures = [];

    for (var linkIndex = 0; linkIndex < linkEntries.length; linkIndex += 1) {
      var linkEntry = linkEntries[linkIndex];
      try {
        if (linkEntry.action === "update") {
          await updateRemoteLink(linkEntry.item);
        } else {
          await saveRemoteLink(linkEntry.item);
        }
        successes.push({ type: "link", action: linkEntry.action, item: linkEntry.item });
      } catch (error) {
        failures.push({
          type: "link",
          action: linkEntry.action,
          item: linkEntry.item,
          message: getBackupImportFailureMessage("链接", linkEntry.item, error)
        });
      }
    }

    for (var noteIndex = 0; noteIndex < noteEntries.length; noteIndex += 1) {
      var noteEntry = noteEntries[noteIndex];
      try {
        if (noteEntry.action === "update") {
          await updateRemoteNote(noteEntry.item);
        } else {
          await saveRemoteNote(noteEntry.item);
        }
        successes.push({ type: "note", action: noteEntry.action, item: noteEntry.item });
      } catch (error) {
        failures.push({
          type: "note",
          action: noteEntry.action,
          item: noteEntry.item,
          message: getBackupImportFailureMessage("笔记", noteEntry.item, error)
        });
      }
    }

    return { successes: successes, failures: failures };
  }

  async function finishBackupImportResult(result, totalCount) {
    await loadRemoteLinks();
    await ensureRemoteComplete();

    if (!result.failures.length) {
      saveLastBackupAt();
      state.failedBackupImport = null;
      if (elements.retryBackupImport) {
        elements.retryBackupImport.hidden = true;
      }
      setBackupImportStatus(
        "完整备份已导入：成功 " + result.successes.length + "/" + totalCount + " 项。",
        "success"
      );
      showToast("完整备份已导入。");
      return;
    }

    state.failedBackupImport = {
      links: result.failures
        .filter(function (failure) {
          return failure.type === "link";
        })
        .map(function (failure) {
          return { action: failure.action, item: failure.item };
        }),
      notes: result.failures
        .filter(function (failure) {
          return failure.type === "note";
        })
        .map(function (failure) {
          return { action: failure.action, item: failure.item };
        })
    };
    if (elements.retryBackupImport) {
      elements.retryBackupImport.hidden = false;
    }
    setBackupImportStatus(
      "完整备份部分导入：成功 " +
        result.successes.length +
        "/" +
        totalCount +
        " 项，失败 " +
        result.failures.length +
        " 项。" +
        result.failures
          .slice(0, 3)
          .map(function (failure) {
            return "\n" + failure.message;
          })
          .join(""),
      "error"
    );
    showToast("完整备份部分导入失败，可重试失败项。");
  }

  async function retryFailedBackupImport() {
    if (!state.failedBackupImport) {
      setBackupImportStatus("没有可重试的失败项。", "error");
      return;
    }

    var retry = state.failedBackupImport;
    state.failedBackupImport = null;
    if (elements.retryBackupImport) {
      elements.retryBackupImport.hidden = true;
    }
    var result = await executeBackupImportEntries(retry.links || [], retry.notes || []);
    await finishBackupImportResult(result, (retry.links || []).length + (retry.notes || []).length);
  }

  function getBackupImportFailureMessage(type, item, error) {
    return type + " " + (item && item.title ? item.title : "未命名") + "：" + (error && error.message ? error.message : "导入失败");
  }

  function importShareLinks(parsed) {
    var importedLinks = getShareImportLinks(parsed);
    if (!Array.isArray(importedLinks)) {
      throw new Error("JSON must contain links");
    }

    var imported = importedLinks.map(function (link) {
      return normalizeLink(Object.assign({}, link, { source: "local" }));
    });
    var importedTaxonomy = Array.isArray(parsed)
      ? null
      : {
          categories: parsed.taxonomy && parsed.taxonomy.categories,
          tags: parsed.taxonomy && parsed.taxonomy.tags
        };

    state.localLinks = mergeLinks(state.localLinks, imported);
    rebuildVisibleLinks();
    state.taxonomy = buildTaxonomy(getAllItems(), {
      categories: state.taxonomy.categories.concat(
        Array.isArray(importedTaxonomy && importedTaxonomy.categories)
          ? importedTaxonomy.categories
          : []
      ),
      tags: state.taxonomy.tags.concat(
        Array.isArray(importedTaxonomy && importedTaxonomy.tags) ? importedTaxonomy.tags : []
      )
    });
    saveAll();
    render();
    setBackupImportStatus("分享格式已导入：" + imported.length + " 个链接。", "success");
    showToast("已导入 " + imported.length + " 个链接。");
  }

  function getShareImportLinks(parsed) {
    if (Array.isArray(parsed)) {
      return parsed;
    }
    if (parsed && Array.isArray(parsed.bookmarks)) {
      return parsed.bookmarks;
    }
    return parsed && parsed.links;
  }

  function setBackupImportStatus(message, type) {
    if (!elements.backupImportStatus) {
      return;
    }

    elements.backupImportStatus.hidden = !message;
    elements.backupImportStatus.textContent = message || "";
    elements.backupImportStatus.dataset.type = type || "";
  }


export { exportLinks, exportFullBackup, exportCategory, exportCategoryDialog, getExportCategories, importLinks, confirmBackupImport, retryFailedBackupImport };