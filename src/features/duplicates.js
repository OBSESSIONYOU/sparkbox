import { getRuntime } from "../core/runtime.js";

const runtime = getRuntime();

const {
  VISIBILITY_PRIVATE,
  closeModal,
  elements,
  ensureAdminMode,
  getAllItems,
  getDisplayUrl,
  getHostname,
  getItemKey,
  openDialog,
  openItem,
  openModal,
  openNoteDialog,
  removeRemoteLink,
  removeRemoteNote,
  render,
  showToast,
  sortLinks,
  unique,
  updateRemoteLink,
  updateRemoteNote
} = runtime;

  function getDuplicateKeys(items) {
    var duplicateKeys = new Set();
    var list = (Array.isArray(items) ? items : []).filter(function (item) {
      return item && item.source === "remote";
    });

    list.forEach(function (item, index) {
      list.slice(index + 1).forEach(function (other) {
        if (item.category !== other.category) {
          return;
        }

        if (isPotentialDuplicate(item, other)) {
          duplicateKeys.add(getItemKey(item));
          duplicateKeys.add(getItemKey(other));
        }
      });
    });

    return duplicateKeys;
  }

  function isPotentialDuplicate(item, other) {
    if (item.type !== "note" && other.type !== "note") {
      var itemHost = getHostname(item.url);
      var otherHost = getHostname(other.url);
      if (itemHost && itemHost === otherHost) {
        return true;
      }
    }

    return areTitlesSimilar(item.title, other.title);
  }

  function areTitlesSimilar(left, right) {
    var a = normalizeDuplicateTitle(left);
    var b = normalizeDuplicateTitle(right);
    if (a.length < 4 || b.length < 4 || a === b) {
      return a === b && a.length >= 2;
    }

    return a.includes(b) || b.includes(a);
  }

  function normalizeDuplicateTitle(title) {
    return String(title || "")
      .toLowerCase()
      .replace(/[^\p{L}\p{N}]+/gu, "");
  }

  function getDuplicateGroups() {
    var items = getAllItems()
      .filter(function (item) {
        return item && item.source === "remote" && (item.type === "link" || item.type === "note");
      })
      .sort(sortLinks);
    var parent = new Map();

    items.forEach(function (item) {
      parent.set(getItemKey(item), getItemKey(item));
    });

    function find(key) {
      var root = parent.get(key) || key;
      while (parent.get(root) && parent.get(root) !== root) {
        root = parent.get(root);
      }
      parent.set(key, root);
      return root;
    }

    function union(left, right) {
      var leftRoot = find(left);
      var rightRoot = find(right);
      if (leftRoot !== rightRoot) {
        parent.set(rightRoot, leftRoot);
      }
    }

    items.forEach(function (item, index) {
      items.slice(index + 1).forEach(function (other) {
        if (item.category === other.category && isPotentialDuplicate(item, other)) {
          union(getItemKey(item), getItemKey(other));
        }
      });
    });

    var groups = new Map();
    items.forEach(function (item) {
      var key = getItemKey(item);
      var root = find(key);
      if (!groups.has(root)) {
        groups.set(root, []);
      }
      groups.get(root).push(item);
    });

    return Array.from(groups.values())
      .filter(function (groupItems) {
        return groupItems.length > 1;
      })
      .map(function (groupItems, index) {
        return {
          id: "duplicate-group-" + index,
          category: groupItems[0].category,
          reason: getDuplicateGroupReason(groupItems),
          items: groupItems
        };
      });
  }

  function getDuplicateGroupReason(items) {
    var linkHosts = items
      .filter(function (item) {
        return item.type !== "note";
      })
      .map(function (item) {
        return getHostname(item.url);
      })
      .filter(Boolean);
    var repeatedHost = linkHosts.find(function (host, index) {
      return linkHosts.indexOf(host) !== index;
    });

    return repeatedHost ? "同分类同域名：" + repeatedHost : "标题相似";
  }

  function getDuplicateManagerItems() {
    return getDuplicateGroups().flatMap(function (group) {
      return group.items;
    });
  }

  function renderDuplicateManager() {
    renderDuplicateList(elements.duplicateManagerList, getDuplicateGroups(), true);
  }

  function openDuplicatesDialog() {
    if (!ensureAdminMode("查看重复项需要管理员口令。")) {
      return;
    }

    renderDuplicatesDialog();
    openModal(elements.duplicatesDialog);
  }

  function closeDuplicatesDialog() {
    closeModal(elements.duplicatesDialog);
  }

  function renderDuplicatesDialog() {
    renderDuplicateList(elements.duplicatesDialogBody, getDuplicateGroups(), false);
  }

  function renderDuplicateList(container, groups, compact) {
    if (!container) {
      return;
    }

    container.replaceChildren();
    if (!groups.length) {
      var empty = document.createElement("p");
      empty.className = "manager-empty";
      empty.textContent = "暂时没有发现明显重复项。";
      container.append(empty);
      return;
    }

    var list = document.createElement("div");
    list.className = compact ? "duplicate-groups is-compact" : "duplicate-groups";
    groups.forEach(function (group) {
      list.append(renderDuplicateGroup(group, compact));
    });
    container.append(list);
  }

  function renderDuplicateGroup(group, compact) {
    var section = document.createElement("section");
    section.className = "duplicate-group";

    var title = document.createElement("h3");
    title.textContent = group.category + " · " + group.reason;
    section.append(title);

    if (!compact && group.items.length > 1) {
      var mergeButton = document.createElement("button");
      mergeButton.className = "button subtle";
      mergeButton.type = "button";
      mergeButton.textContent = "合并到第一项";
      mergeButton.addEventListener("click", function () {
        mergeDuplicateGroup(group);
      });
      section.append(mergeButton);
    }

    group.items.forEach(function (item) {
      section.append(renderDuplicateRow(item, compact));
    });

    return section;
  }

  async function mergeDuplicateGroup(group) {
    if (!ensureAdminMode("合并重复项需要管理员口令。")) {
      return;
    }
    if (!group || !Array.isArray(group.items) || group.items.length < 2) {
      return;
    }

    var winner = group.items[0];
    var others = group.items.slice(1);
    var merged = Object.assign({}, winner, {
      tags: unique(
        winner.tags.concat(
          others.flatMap(function (item) {
            return item.tags || [];
          })
        )
      ),
      favorite:
        winner.favorite ||
        others.some(function (item) {
          return item.favorite;
        }),
      visibility: others.some(function (item) {
        return item.visibility === VISIBILITY_PRIVATE;
      })
        ? VISIBILITY_PRIVATE
        : winner.visibility
    });

    try {
      if (winner.type === "note") {
        merged.content = mergeTextBlocks(
          [winner.content].concat(
            others
              .filter(function (item) {
                return item.type === "note";
              })
              .map(function (item) {
                return item.content;
              })
          )
        );
        await updateRemoteNote(merged);
      } else {
        merged.description = mergeTextBlocks(
          [winner.description].concat(
            others
              .filter(function (item) {
                return item.type !== "note";
              })
              .map(function (item) {
                return item.description;
              })
          )
        );
        merged.note = mergeTextBlocks(
          [winner.note].concat(
            others
              .filter(function (item) {
                return item.type !== "note";
              })
              .map(function (item) {
                return item.note;
              })
          )
        );
        await updateRemoteLink(merged);
      }
      renderDuplicatesDialog();
      renderDuplicateManager();
      render();
      showToast("已把标签和备注合并到第一项，其他项仍保留供你确认。");
    } catch (error) {
      showToast(error.message || "合并失败。");
    }
  }

  function mergeTextBlocks(values) {
    return unique(
      values
        .map(function (value) {
          return String(value || "").trim();
        })
        .filter(Boolean)
    ).join("\n\n");
  }

  function renderDuplicateRow(item, compact) {
    var row = document.createElement("div");
    row.className = "duplicate-row";

    var main = document.createElement("div");
    main.className = "duplicate-row-main";

    var title = document.createElement("strong");
    title.textContent = item.title;
    var meta = document.createElement("span");
    meta.textContent =
      (item.type === "note" ? "独立笔记" : getDisplayUrl(item.url)) +
      " · " +
      (item.visibility === VISIBILITY_PRIVATE ? "私有" : "公开");
    main.append(title, meta);

    var actions = document.createElement("div");
    actions.className = "duplicate-row-actions";

    if (item.type !== "note") {
      var openButton = document.createElement("button");
      openButton.className = "button subtle";
      openButton.type = "button";
      openButton.textContent = "打开";
      openButton.addEventListener("click", function () {
        openItem(item);
      });
      actions.append(openButton);
    }

    var editButton = document.createElement("button");
    editButton.className = "button subtle";
    editButton.type = "button";
    editButton.textContent = "编辑";
    editButton.addEventListener("click", function () {
      closeDuplicatesDialog();
      if (item.type === "note") {
        openNoteDialog(item);
      } else {
        openDialog(item);
      }
    });
    actions.append(editButton);

    if (!compact) {
      var deleteButton = document.createElement("button");
      deleteButton.className = "button danger";
      deleteButton.type = "button";
      deleteButton.textContent = "删除";
      deleteButton.addEventListener("click", async function () {
        var removed = item.type === "note" ? await removeRemoteNote(item) : await removeRemoteLink(item);
        if (removed) {
          renderDuplicatesDialog();
          renderDuplicateManager();
        }
      });
      actions.append(deleteButton);
    }

    row.append(main, actions);
    return row;
  }


export { openDuplicatesDialog, closeDuplicatesDialog };
