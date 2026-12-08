export const featureName = "admin";

export function createAdminTotpController(ctx) {
  const { state, elements, requestJson, adminHeaders, normalizeName, showToast, openActionDialog } = ctx;

  async function loadTotpSecrets() {
    if (!state.adminToken) {
      return;
    }
    var adminIdentity = state.adminToken;
    try {
      var response = await requestJson("/api/admin/totp", {
        headers: adminHeaders()
      });
      if (!state.adminToken || state.adminToken !== adminIdentity) return;
      state.totpSecrets = Array.isArray(response.secrets)
        ? response.secrets.filter(function (secret) { return secret && typeof secret === "object"; })
        : [];
      if (elements.totpManagerSection) {
        elements.totpManagerSection.hidden = false;
      }
      renderTotpManager();
      startTotpUpdater();
    } catch (error) {
      // TOTP is optional, don't show error if endpoint doesn't exist
      if (error.status !== 404) {
        console.warn("Failed to load TOTP secrets:", error);
      }
    }
  }

  async function saveTotpSecret(input) {
    return requestJson("/api/admin/totp", {
      method: "POST",
      headers: adminHeaders(),
      body: JSON.stringify(input)
    });
  }

  async function updateTotpSecret(id, input) {
    return requestJson("/api/admin/totp?id=" + encodeURIComponent(id), {
      method: "PUT",
      headers: adminHeaders(),
      body: JSON.stringify(input)
    });
  }

  async function deleteTotpSecret(id) {
    await requestJson("/api/admin/totp?id=" + encodeURIComponent(id), {
      method: "DELETE",
      headers: adminHeaders()
    });
  }

  function startTotpUpdater() {
    stopTotpUpdater();
    state.totpUpdateInterval = setInterval(function () {
      renderTotpCodes();
    }, 1000);
  }

  function stopTotpUpdater() {
    if (state.totpUpdateInterval) {
      clearInterval(state.totpUpdateInterval);
      state.totpUpdateInterval = null;
    }
  }

  function generateTotpSecret() {
    var bytes = crypto.getRandomValues(new Uint8Array(20));
    var alphabet = "ABCDEFGHIJKLMNOPQRSTUVWXYZ234567";
    var bits = "";
    for (var i = 0; i < bytes.length; i++) {
      bits += bytes[i].toString(2).padStart(8, "0");
    }
    var result = "";
    for (var j = 0; j + 5 <= bits.length; j += 5) {
      result += alphabet[parseInt(bits.slice(j, j + 5), 2)];
    }
    var remainder = bits.length % 5;
    if (remainder > 0) {
      result += alphabet[parseInt(bits.slice(-remainder).padEnd(5, "0"), 2)];
    }
    var padding = (8 - (result.length % 8)) % 8;
    return result + "=".repeat(padding);
  }

  async function generateTotpCode(secret, options) {
    var digits = options && options.digits ? options.digits : 6;
    var period = options && options.period ? options.period : 30;
    var algorithm = options && options.algorithm ? options.algorithm : "SHA1";
    var timestamp = options && options.timestamp ? options.timestamp : Date.now();

    var key = base32Decode(secret);
    var counter = Math.floor(timestamp / 1000 / period);
    var counterBytes = new Uint8Array(8);
    for (var i = 7; i >= 0; i--) {
      counterBytes[i] = counter & 0xff;
      counter = Math.floor(counter / 256);
    }

    var hashName = "SHA-1";
    if (algorithm === "SHA256") {
      hashName = "SHA-256";
    } else if (algorithm === "SHA512") {
      hashName = "SHA-512";
    }
    var cryptoKey = await crypto.subtle.importKey(
      "raw",
      key,
      { name: "HMAC", hash: hashName },
      false,
      ["sign"]
    );
    var hmac = new Uint8Array(await crypto.subtle.sign("HMAC", cryptoKey, counterBytes));

    var offset = hmac[hmac.length - 1] & 0x0f;
    var code =
      ((hmac[offset] & 0x7f) << 24) |
      ((hmac[offset + 1] & 0xff) << 16) |
      ((hmac[offset + 2] & 0xff) << 8) |
      (hmac[offset + 3] & 0xff);

    var otp = code % Math.pow(10, digits);
    return String(otp).padStart(digits, "0");
  }

  function base32Decode(base32) {
    var alphabet = "ABCDEFGHIJKLMNOPQRSTUVWXYZ234567";
    var bits = "";
    var result = [];
    base32 = base32.toUpperCase().replace(/=/g, "");
    for (var i = 0; i < base32.length; i++) {
      var val = alphabet.indexOf(base32[i]);
      if (val === -1) throw new Error("Invalid base32 character");
      bits += val.toString(2).padStart(5, "0");
    }
    for (var j = 0; j + 8 <= bits.length; j += 8) {
      result.push(parseInt(bits.slice(j, j + 8), 2));
    }
    return new Uint8Array(result);
  }

  function getTotpRemainingSeconds(period, timestamp) {
    period = period || 30;
    timestamp = timestamp || Date.now();
    return period - Math.floor((timestamp / 1000) % period);
  }

  function getTotpProgress(period, timestamp) {
    period = period || 30;
    timestamp = timestamp || Date.now();
    var elapsed = Math.floor((timestamp / 1000) % period);
    return elapsed / period;
  }

  function renderTotpManager() {
    if (!elements.totpManagerList) return;

    elements.totpManagerList.replaceChildren();

    if (!state.totpSecrets.length) {
      var empty = document.createElement("p");
      empty.className = "manager-empty";
      empty.textContent = "还没有 2FA 令牌。添加一个开始生成验证码。";
      elements.totpManagerList.append(empty);
      return;
    }

    var fragment = document.createDocumentFragment();
    state.totpSecrets.filter(function (secret) { return secret && typeof secret === "object"; }).forEach(function (secret) {
      fragment.append(createTotpItem(secret));
    });
    elements.totpManagerList.append(fragment);
  }

  function createTotpItem(secret) {
    var template = document.getElementById("totpItemTemplate");
    if (!template) return document.createElement("div");

    var fragment = template.content.cloneNode(true);
    var item = fragment.querySelector(".totp-item");
    var label = fragment.querySelector(".totp-item-label");
    var issuer = fragment.querySelector(".totp-item-issuer");
    var codeValue = fragment.querySelector(".totp-code-value");
    var progressFill = fragment.querySelector(".totp-progress-fill");
    var copyButton = fragment.querySelector(".copy-totp-button");
    var editButton = fragment.querySelector(".edit-totp-button");
    var deleteButton = fragment.querySelector(".delete-totp-button");

    item.dataset.id = secret.id;
    label.textContent = secret.label;
    issuer.textContent = secret.issuer ? " (" + secret.issuer + ")" : "";
    issuer.style.color = "var(--text-muted)";

    codeValue.textContent = "生成中…";
    void updateTotpCodeDisplay(secret, codeValue, progressFill);

    copyButton.addEventListener("click", function () {
      copyTotpCode(secret, codeValue);
    });

    editButton.addEventListener("click", function () {
      editTotpSecret(secret);
    });

    deleteButton.addEventListener("click", function () {
      deleteTotpSecretConfirm(secret);
    });

    return fragment;
  }

  async function generateTotpCodeSync(secret) {
    if (!secret || typeof secret.secret !== "string" || !/^[A-Z2-7]+=*$/i.test(secret.secret)) {
      throw new Error("无效的验证码密钥");
    }
    var digits = Number(secret.digits || 6);
    var period = Number(secret.period || 30);
    var algorithm = secret.algorithm || "SHA1";
    if (![6, 8].includes(digits) || !Number.isFinite(period) || period <= 0 || !["SHA1", "SHA256", "SHA512"].includes(algorithm)) {
      throw new Error("无效的验证码参数");
    }
    return generateTotpCode(secret.secret, { digits: digits, period: period, algorithm: algorithm });
  }

  function updateTotpCodeDisplay(secret, codeValue, progressFill) {
    var counter = Math.floor(Date.now() / 1000 / (Number(secret.period) || 30));
    if (progressFill) progressFill.style.width = (getTotpProgress(secret.period) * 100) + "%";
    if (codeValue.totpCounter === counter && codeValue.totpPromise) return codeValue.totpPromise;
    codeValue.totpCounter = counter;
    codeValue.dataset.status = "loading";
    delete codeValue.dataset.fullCode;
    var pending = generateTotpCodeSync(secret).then(function (code) {
      if (codeValue.totpPromise === pending) {
        codeValue.textContent = formatTotpCode(code);
        codeValue.dataset.fullCode = code;
        codeValue.dataset.status = "ready";
        codeValue.removeAttribute("title");
      }
      return code;
    }).catch(function () {
      if (codeValue.totpPromise === pending) {
        codeValue.textContent = "无法生成";
        codeValue.dataset.status = "error";
        codeValue.title = "请检查这条记录的密钥和验证码参数";
        delete codeValue.dataset.fullCode;
      }
      return null;
    });
    codeValue.totpPromise = pending;
    return pending;
  }

  async function renderTotpCodes() {
    var items = elements.totpManagerList ? elements.totpManagerList.querySelectorAll(".totp-item") : [];
    return Promise.all(Array.from(items, function (item) {
      var id = item.dataset.id;
      var secret = state.totpSecrets.find(function (s) { return s && s.id === id; });
      if (!secret) return;

      var codeValue = item.querySelector(".totp-code-value");
      var progressFill = item.querySelector(".totp-progress-fill");

      return updateTotpCodeDisplay(secret, codeValue, progressFill);
    }));
  }

  function formatTotpCode(code) {
    if (code.length === 6) {
      return code.slice(0, 3) + " " + code.slice(3);
    }
    if (code.length === 8) {
      return code.slice(0, 4) + " " + code.slice(4);
    }
    return code;
  }

  async function copyTotpCode(secret, codeElement) {
    var code = await updateTotpCodeDisplay(secret, codeElement);
    if (!code || !/^\d{6}(\d{2})?$/.test(code)) {
      showToast("这条记录暂时无法生成验证码，请检查密钥。");
      return;
    }
    try {
      await navigator.clipboard.writeText(code);
      showToast("已复制: " + formatTotpCode(code));
    } catch (error) {
      showToast("复制失败");
    }
  }

  function editTotpSecret(secret) {
    state.editingTotp = secret;
    elements.totpLabelInput.value = secret.label;
    elements.totpSecretInput.value = secret.secret;
    elements.totpIssuerInput.value = secret.issuer || "SparkBox";
    elements.totpLabelInput.focus();
    scrollToTotpForm();
  }

  function scrollToTotpForm() {
    if (elements.totpForm) {
      elements.totpForm.scrollIntoView({ behavior: "smooth", block: "center" });
    }
  }

  function cancelTotpEdit() {
    state.editingTotp = null;
    elements.totpForm.reset();
  }

  function deleteTotpSecretConfirm(secret) {
    var label = String((secret && secret.label) || "未命名令牌");
    openActionDialog({
      title: "删除 2FA 令牌",
      message: "确定要删除「" + label + "」吗？此操作不可撤销。",
      confirmText: "删除",
      cancelText: "取消",
      danger: true
    }).then(function (result) {
      if (result.confirmed) {
        doDeleteTotpSecret(secret.id);
      }
    });
  }

  async function doDeleteTotpSecret(id) {
    try {
      await deleteTotpSecret(id);
      state.totpSecrets = state.totpSecrets.filter(function (s) { return s.id !== id; });
      renderTotpManager();
      showToast("已删除");
    } catch (error) {
      showToast("删除失败: " + (error.message || error));
    }
  }

  async function handleTotpSubmit() {
    if (!state.adminToken) {
      showToast("需要管理员权限。");
      return;
    }

    var label = normalizeName(elements.totpLabelInput.value);
    var secret = String(elements.totpSecretInput.value || "").trim().toUpperCase().replace(/\s+/g, "");
    var issuer = normalizeName(elements.totpIssuerInput.value, "SparkBox");

    if (!label) {
      showToast("先输入令牌名称。");
      return;
    }
    if (!secret) {
      showToast("先输入 Base32 密钥。");
      return;
    }

    try {
      var input = {
        label: label,
        secret: secret,
        issuer: issuer,
        digits: 6,
        period: 30,
        algorithm: "SHA1"
      };

      if (state.editingTotp) {
        input.id = state.editingTotp.id;
        await updateTotpSecret(state.editingTotp.id, input);
        showToast("已更新");
      } else {
        await saveTotpSecret(input);
        showToast("已添加");
      }
      elements.totpForm.reset();
      cancelTotpEdit();
      await loadTotpSecrets();
    } catch (error) {
      showToast("保存失败: " + (error.message || error));
    }
  }

  return {
    loadTotpSecrets,
    saveTotpSecret,
    updateTotpSecret,
    deleteTotpSecret,
    startTotpUpdater,
    stopTotpUpdater,
    generateTotpSecret,
    generateTotpCode,
    base32Decode,
    getTotpRemainingSeconds,
    getTotpProgress,
    renderTotpManager,
    createTotpItem,
    generateTotpCodeSync,
    renderTotpCodes,
    formatTotpCode,
    copyTotpCode,
    editTotpSecret,
    scrollToTotpForm,
    cancelTotpEdit,
    deleteTotpSecretConfirm,
    doDeleteTotpSecret,
    handleTotpSubmit
  };
}

export function createAdminOrganizationController(ctx) {
  const {
    state,
    elements,
    remoteItemMutations,
    editorBaselines,
    ALL_CATEGORY,
    UNCATEGORIZED,
    VISIBILITY_PUBLIC,
    VISIBILITY_PRIVATE,
    requireTaxonomyAdmin,
    ensureAdminMode,
    normalizeName,
    sortByChinese,
    unique,
    getHostname,
    countCategoryAll,
    countTagAll,
    getDuplicateGroups,
    loadLastBackupAt,
    isBackupStale,
    saveTaxonomy,
    saveAll,
    rebuildVisibleLinks,
    rebuildTaxonomy,
    render,
    loadRemoteLinks,
    requestJson,
    adminHeaders,
    isAdminAuthError,
    promptForAdminRetry,
    getFriendlyErrorMessage,
    confirmActionDialog,
    promptActionDialog,
    captureFormDraft,
    showToast
  } = ctx;

  function getProviderHealthSummary() {
    var settings = state.providerSettings || {};
    var endpoint = settings.baseUrl ? getHostname(settings.baseUrl) || "自定义接口" : "Cloudflare secret";
    var model = settings.model || "后台默认模型";
    var mode = settings.mode && settings.mode !== "auto" ? settings.mode : "auto";
    return endpoint + " / " + model + " / " + mode;
  }

  function renderAdminHealth() {
    if (!elements.adminHealthList) {
      return;
    }

    elements.adminHealthList.replaceChildren();
    if (!state.adminToken) {
      return;
    }

    var cache = state.dailyRadar.cache || {};
    [
      ["云端同步", state.cloudAvailable ? "正常" : "本地兜底"],
      ["云端链接", state.remoteLinks.length + " 条"],
      ["云端笔记", state.notes.length + " 条"],
      ["可能重复", getDuplicateGroups().length + " 组"],
      ["最近删除", state.deletedItems.length + " 条"],
      ["最近备份", loadLastBackupAt() ? new Date(loadLastBackupAt()).toLocaleString() : "未记录"],
      ["备份状态", isBackupStale() ? "建议导出完整备份" : "7 天内已备份"],
      ["识别接口", getProviderHealthSummary()],
      ["雷达缓存", [cache.github || "未加载", cache.papers || "未加载", cache.words || "未加载"].join(" / ")]
    ].forEach(function (entry) {
      var item = document.createElement("div");
      item.className = "admin-health-item";
      item.innerHTML = "<span></span><strong></strong>";
      item.querySelector("span").textContent = entry[0];
      item.querySelector("strong").textContent = entry[1];
      elements.adminHealthList.append(item);
    });
  }

  function addTaxonomyForItem(item) {
    addTaxonomyValue("category", item.category);
    item.tags.forEach(function (tag) {
      addTaxonomyValue("tag", tag);
    });
  }

  function handleTaxonomySubmit(type, input) {
    if (!requireTaxonomyAdmin()) {
      return;
    }

    var name = normalizeName(input.value);
    if (!name) {
      showToast(type === "category" ? "先输入分类名称。" : "先输入标签名称。");
      return;
    }

    if (addTaxonomyValue(type, name)) {
      saveTaxonomy();
      input.value = "";
      render();
      showToast(type === "category" ? "分类已添加。" : "标签已添加。");
      return;
    }

    showToast(type === "category" ? "这个分类已经存在。" : "这个标签已经存在。");
  }

  function addTaxonomyValue(type, name) {
    var collection = type === "category" ? state.taxonomy.categories : state.taxonomy.tags;
    if (collection.includes(name)) {
      return false;
    }

    collection.push(name);
    var sorted = sortByChinese(collection);
    if (type === "category") {
      state.taxonomy.categories = sorted;
    } else {
      state.taxonomy.tags = sorted;
    }
    return true;
  }

  function markLocal(link) {
    return Object.assign({}, link, { source: "local" });
  }

  async function renameTaxonomy(type, oldName) {
    if (!requireTaxonomyAdmin()) {
      return;
    }

    var generation = state.authGeneration;
    var newName = normalizeName(
      await promptActionDialog({
        title: type === "category" ? "重命名分类" : "重命名标签",
        message: "这里只会调整分类/标签名称，不会删除收藏内容。",
        inputLabel: "新名称",
        defaultValue: oldName,
        confirmText: "保存名称"
      })
    );
    if (!newName || newName === oldName || generation !== state.authGeneration) {
      return;
    }

    var collection = type === "category" ? state.taxonomy.categories : state.taxonomy.tags;
    if (collection.includes(newName)) {
      showToast("这个名称已经存在。");
      return;
    }

    if (type === "category") {
      if (newName === ALL_CATEGORY || newName === UNCATEGORIZED) {
        showToast("请选择其他分类名称。");
        return;
      }
      if (!(await changeCloudCategory(oldName, newName, generation))) return;
      state.taxonomy.categories = sortByChinese(
        state.taxonomy.categories.map(function (category) {
          return category === oldName ? newName : category;
        })
      );
      state.localLinks = state.localLinks.map(function (link) {
        if (link.category !== oldName) {
          return link;
        }

        return markLocal(Object.assign({}, link, { category: newName }));
      });

      if (state.category === oldName) {
        state.category = newName;
      }
    } else {
      state.taxonomy.tags = sortByChinese(
        state.taxonomy.tags.map(function (tag) {
          return tag === oldName ? newName : tag;
        })
      );
      state.localLinks = state.localLinks.map(function (link) {
        if (!link.tags.includes(oldName)) {
          return link;
        }

        return markLocal(
          Object.assign({}, link, {
            tags: unique(
              link.tags.map(function (tag) {
                return tag === oldName ? newName : tag;
              })
            )
          })
        );
      });

      if (state.tag === oldName) {
        state.tag = newName;
      }
    }

    saveAll();
    rebuildVisibleLinks();
    rebuildTaxonomy();
    render();
    if (type === "category" && state.cloudAvailable) await loadRemoteLinks();
    showToast("名称已更新。");
  }

  async function changeCloudCategory(name, newName, generation) {
    if (!state.cloudAvailable && window.location.protocol === "file:") return true;
    try {
      await requestJson("/api/categories", {
        method: newName ? "PATCH" : "DELETE",
        headers: adminHeaders(),
        body: JSON.stringify(newName ? { name: name, newName: newName } : { name: name })
      });
      var target = newName || UNCATEGORIZED;
      if (generation !== state.authGeneration || !state.adminToken) return false;
      var updateCategory = function (item) {
        return item.category === name ? Object.assign({}, item, { category: target }) : item;
      };
      state.remoteLinks = state.remoteLinks.map(updateCategory);
      state.notes = state.notes.map(updateCategory);
      return true;
    } catch (error) {
      if (!error.stale) showToast(error.status === 409 ? "这个名称已经存在。" : getFriendlyErrorMessage(error, "分类修改失败。"));
      return false;
    }
  }

  async function deleteTaxonomy(type, name) {
    if (!requireTaxonomyAdmin()) {
      return;
    }

    if (type === "category" && name === UNCATEGORIZED) {
      var uncategorizedCount = countCategoryAll(name);
      if (uncategorizedCount > 0) {
        showToast("未分类里还有 " + uncategorizedCount + " 个内容，先移动到其他分类。");
        return;
      }

      state.taxonomy.categories = state.taxonomy.categories.filter(function (category) {
        return category !== name;
      });
      saveTaxonomy();
      rebuildTaxonomy();
      render();
      showToast("空的未分类已移除。");
      return;
    }

    var generation = state.authGeneration;
    var count = type === "category" ? countCategoryAll(name) : countTagAll(name);
    var message =
      type === "category"
        ? "这个分类下的收藏和笔记会移到“" + UNCATEGORIZED + "”，内容会保留。"
        : "删除标签后，" + count + " 个链接会移除这个标签。继续？";

    var confirmed = await confirmActionDialog({
      title: type === "category" ? "删除分类" : "删除标签",
      message: message,
      details: type === "category" ? [{ label: "分类", value: name }] : [
        { label: type === "category" ? "分类" : "标签", value: name },
        { label: "影响内容", value: count + " 项" }
      ],
      confirmText: "删除",
      danger: true
    });
    if (!confirmed || generation !== state.authGeneration) {
      return;
    }

    if (type === "category") {
      if (!(await changeCloudCategory(name, "", generation))) return;
      state.taxonomy.categories = state.taxonomy.categories.filter(function (category) {
        return category !== name;
      });
      addTaxonomyValue("category", UNCATEGORIZED);
      state.localLinks = state.localLinks.map(function (link) {
        if (link.category !== name) {
          return link;
        }

        return markLocal(Object.assign({}, link, { category: UNCATEGORIZED }));
      });

      if (state.category === name) {
        state.category = ALL_CATEGORY;
      }
    } else {
      state.taxonomy.tags = state.taxonomy.tags.filter(function (tag) {
        return tag !== name;
      });
      state.localLinks = state.localLinks.map(function (link) {
        if (!link.tags.includes(name)) {
          return link;
        }

        return markLocal(
          Object.assign({}, link, {
            tags: link.tags.filter(function (tag) {
              return tag !== name;
            })
          })
        );
      });

      if (state.tag === name) {
        state.tag = "";
      }
    }

    saveAll();
    rebuildVisibleLinks();
    rebuildTaxonomy();
    render();
    if (type === "category" && state.cloudAvailable) await loadRemoteLinks();
    showToast(type === "category" ? "分类已删除。" : "标签已删除。");
  }

  function beginRemoteItemMutation(type, id) {
    var key = type + ":" + id;
    var current = remoteItemMutations.get(key);
    if (current) {
      throw new Error("这条内容正在保存或切换可见范围，请稍候再试；未保存的修改会保留。");
    }
    var mutation = { key: key };
    remoteItemMutations.set(key, mutation);
    return mutation;
  }

  function finishRemoteItemMutation(mutation) {
    if (mutation && remoteItemMutations.get(mutation.key) === mutation) remoteItemMutations.delete(mutation.key);
  }

  async function updateItemVisibility(type, item) {
    var mutation = beginRemoteItemMutation(type, item.id);
    try {
      var items = type === "note" ? state.notes : state.remoteLinks;
      var current = items.find(function (entry) { return entry.id === item.id; });
      if (!current) throw new Error("这条内容已不存在，请刷新后重试。");
      var previousVisibility = current.visibility;
      var visibility = previousVisibility === VISIBILITY_PRIVATE ? VISIBILITY_PUBLIC : VISIBILITY_PRIVATE;
      var patchVisibility = function () {
        return requestJson("/api/visibility", {
          method: "PATCH",
          headers: adminHeaders(),
          body: JSON.stringify({ items: [{ type: type, id: item.id }], visibility: visibility })
        });
      };
      var result;
      var retried = false;
      try {
        result = await patchVisibility();
      } catch (error) {
        if (!isAdminAuthError(error) || !promptForAdminRetry("管理员口令不正确，请重新输入后继续切换可见范围。")) throw error;
        retried = true;
        result = await patchVisibility();
      }
      if (!result || result.updated !== 1) throw new Error("这条内容已不存在，可见范围未更新。");
      if (retried) {
        var authGeneration = state.authGeneration;
        await loadRemoteLinks();
        if (!state.adminToken || authGeneration !== state.authGeneration) {
          var canceled = new Error("管理员会话已变更，本次结果不再写入页面。");
          canceled.stale = true;
          throw canceled;
        }
      } else applyVisibilityToSelected([{ type: type, id: item.id }], visibility);
      var editing = type === "note" ? state.editingNote : state.editingLink;
      var form = type === "note" ? elements.noteForm : elements.form;
      if (editing && editing.id === item.id && form.elements.visibility.value === previousVisibility) {
        var baseline;
        try { baseline = JSON.parse(editorBaselines[type] || "null"); } catch (error) { /* Preserve an unreadable baseline. */ }
        if (baseline && baseline.visibility === previousVisibility) {
          baseline.visibility = visibility;
          editorBaselines[type] = JSON.stringify(baseline);
        }
        form.elements.visibility.value = visibility;
        editing.visibility = visibility;
        captureFormDraft(type);
      }
      return visibility;
    } finally {
      finishRemoteItemMutation(mutation);
    }
  }

  async function toggleRemoteVisibility(link) {
    if (!ensureAdminMode("切换公开/私有需要管理员口令。")) {
      return;
    }

    try {
      var visibility = await updateItemVisibility("link", link);
      render();
      showToast(visibility === VISIBILITY_PRIVATE ? "已设为仅自己可见。" : "已设为公开。");
    } catch (error) {
      if (error.stale) return;
      showToast(error.message || "切换失败。");
    }
  }

  async function toggleNoteVisibility(noteItem) {
    if (!ensureAdminMode("切换公开/私有需要管理员口令。")) {
      return;
    }

    try {
      var visibility = await updateItemVisibility("note", noteItem);
      render();
      showToast(visibility === VISIBILITY_PRIVATE ? "笔记已设为仅自己可见。" : "笔记已设为公开。");
    } catch (error) {
      if (error.stale) return;
      showToast(error.message || "切换失败。");
    }
  }

  async function handleBulkVisibility(visibility) {
    if (!ensureAdminMode("批量修改可见范围需要管理员口令。")) {
      return;
    }

    var items = Array.from(state.selectedItems).map(parseItemKey);
    if (items.length > 500) { showToast("一次最多整理 500 项，请缩小筛选范围后重新选择。"); return; }
    if (!items.length) {
      showToast("先选择要修改的收藏。");
      return;
    }

    try {
      var result = await requestJson("/api/visibility", {
        method: "PATCH",
        headers: adminHeaders(),
        body: JSON.stringify({ items: items, visibility: visibility })
      });
      applyVisibilityToSelected(items, visibility);
      state.selectedItems.clear();
      render();
      showToast("已更新 " + result.updated + "/" + result.requested + " 项可见范围。");
    } catch (error) {
      showToast(error.message || "批量修改失败。");
    }
  }

  function parseItemKey(key) {
    var colon = key.indexOf(":");
    return { type: key.slice(0, colon), id: key.slice(colon + 1) };
  }

  async function handleBulkOrganize(operation) {
    if (!ensureAdminMode()) return;
    var items = Array.from(state.selectedItems).map(parseItemKey);
    if (items.length > 500) { showToast("一次最多整理 500 项，请缩小筛选范围后重新选择。"); return; }
    if (!items.length) { showToast("先选择要修改的收藏。"); return; }
    var generation = state.authGeneration;
    var category = operation === "category";
    var value = await promptActionDialog({ title: category ? "批量修改分类" : operation === "addTags" ? "批量添加标签" : "批量移除标签", message: category ? "将所选收藏移入同一分类。" : "用逗号分隔标签，每项最多保留 8 个标签；超出时整批取消。", inputLabel: category ? "分类" : "标签", confirmText: "应用到 " + items.length + " 项" });
    if (!value || !value.trim() || generation !== state.authGeneration || !state.adminToken) return;
    var payload = { items: items };
    payload[operation] = category ? value.trim() : unique(value.split(/[,，]/).map(normalizeName).filter(Boolean));
    try {
      var result = await requestJson("/api/organize", { method: "PATCH", headers: adminHeaders(), body: JSON.stringify(payload) });
      state.selectedItems.clear();
      await loadRemoteLinks();
      showToast("已整理 " + result.updated + "/" + result.requested + " 项。");
    } catch (error) { if (!error.stale) showToast(error.message || "批量整理失败。"); }
  }

  function applyVisibilityToSelected(items, visibility) {
    var linkIds = new Set();
    var noteIds = new Set();
    items.forEach(function (item) {
      if (item.type === "note") {
        noteIds.add(item.id);
      } else {
        linkIds.add(item.id);
      }
    });

    state.remoteLinks = state.remoteLinks.map(function (link) {
      return linkIds.has(link.id) ? Object.assign({}, link, { visibility: visibility }) : link;
    });
    state.notes = state.notes.map(function (noteItem) {
      return noteIds.has(noteItem.id) ? Object.assign({}, noteItem, { visibility: visibility }) : noteItem;
    });
    rebuildVisibleLinks();
    rebuildTaxonomy();
  }

  return {
    beginRemoteItemMutation,
    finishRemoteItemMutation,
    addTaxonomyForItem,
    handleTaxonomySubmit,
    renameTaxonomy,
    deleteTaxonomy,
    toggleRemoteVisibility,
    toggleNoteVisibility,
    handleBulkVisibility,
    handleBulkOrganize,
    renderAdminHealth
  };
}
