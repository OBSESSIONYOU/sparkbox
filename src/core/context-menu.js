export function bindCollectionContextMenu(runtime) {
  const { elements, state } = runtime;
  const menu = document.createElement("div");
  menu.className = "collection-context-menu";
  menu.hidden = true;
  menu.setAttribute("role", "menu");
  document.body.append(menu);
  let opener;

  function close(restoreFocus = false) {
    if (menu.hidden) return;
    const previous = restoreFocus ? opener?.() : undefined;
    opener = undefined;
    menu.hidden = true;
    menu.replaceChildren();
    if (previous?.isConnected) previous.focus({ preventScroll: true });
  }

  function open(event, target, findTarget, title, actions) {
    if (!actions.length) return;
    event.preventDefault();
    close();
    opener = findTarget;
    menu.setAttribute("aria-label", title);
    const authGeneration = state.authGeneration;
    for (const [label, run, danger] of actions) {
      const item = document.createElement("button");
      item.type = "button";
      item.className = "collection-context-action";
      item.classList.toggle("danger-button", Boolean(danger));
      item.setAttribute("role", "menuitem");
      item.tabIndex = -1;
      item.textContent = label;
      item.addEventListener("click", () => {
        const current = findTarget();
        close(true);
        if (current && authGeneration === state.authGeneration) run(current);
      });
      menu.append(item);
    }
    menu.hidden = false;
    const rect = target.getBoundingClientRect();
    const x = event.type === "contextmenu" && event.button === 2 ? event.clientX : rect.left;
    const y = event.type === "contextmenu" && event.button === 2 ? event.clientY : rect.bottom;
    menu.style.left = Math.max(8, Math.min(x, window.innerWidth - menu.offsetWidth - 8)) + "px";
    menu.style.top = Math.max(8, Math.min(y, window.innerHeight - menu.offsetHeight - 8)) + "px";
    menu.firstElementChild.focus({ preventScroll: true });
  }

  function handleContext(event) {
    const target = event.target;
    if (!(target instanceof Element) || target.closest("input, textarea, select, [contenteditable], dialog")) return;
    const category = target.closest("#categoryList .chip[data-filter-value]");
    if (category) {
      const name = category.dataset.filterValue;
      if (!state.adminToken || [runtime.ALL_CATEGORY, runtime.UNCATEGORIZED].includes(name)) return;
      const findCategory = () => Array.from(elements.categoryList.children).find((chip) => chip.dataset.filterValue === name);
      open(event, category, findCategory, "分类操作", [
        ["重命名分类", () => runtime.renameTaxonomy("category", name)],
        ["删除分类", () => runtime.deleteTaxonomy("category", name), true]
      ]);
      return;
    }

    const card = target.closest("#linkGrid .link-card[data-id]");
    if (!card) return;
    const anchor = target.closest("a");
    const selection = window.getSelection();
    if ((anchor && !anchor.matches(".card-title")) || (!selection?.isCollapsed && card.contains(selection?.anchorNode))) return;

    const editSelector = ".edit-button:not([hidden])";
    const deleteSelector = ".delete-button:not([hidden])";
    const cardControl = (current, selector) => current.closest(".link-card").querySelector(selector);
    const isNote = card.dataset.type === "note";
    const type = isNote ? "笔记" : "链接";
    const actions = [];
    if (card.querySelector(editSelector)) {
      actions.push(["编辑" + type, (current) => cardControl(current, editSelector)?.click()]);
      actions.push(["修改分类", (current) => {
        cardControl(current, editSelector)?.click();
        const dialog = isNote ? elements.noteDialog : elements.dialog;
        if (dialog.open) (isNote ? elements.noteCategorySelect : elements.categorySelect).focus();
      }]);
    }
    if (!isNote && actions.length) {
      actions.push(["在新标签页打开", (current) => cardControl(current, ".card-actions a.button-link")?.click()]);
      actions.push(["复制网址", (current) => cardControl(current, ".copy-button")?.click()]);
    }
    if (card.querySelector(deleteSelector)) {
      actions.push(["删除" + type, (current) => cardControl(current, deleteSelector)?.click(), true]);
    }
    const focusSelector = isNote ? ".note-title" : ".card-title";
    const focusTarget = target.closest("a, button, summary") || card.querySelector(focusSelector);
    const findFocus = () => focusTarget.isConnected ? focusTarget : Array.from(elements.linkGrid.children)
      .find((item) => item.dataset.id === card.dataset.id && item.dataset.type === card.dataset.type)?.querySelector(focusSelector);
    open(event, focusTarget, findFocus, "收藏操作", actions);
  }

  document.addEventListener("contextmenu", (event) => {
    if (!menu.contains(event.target)) {
      close();
      handleContext(event);
    }
  });
  document.addEventListener("keydown", (event) => {
    if (event.key === "ContextMenu" || (event.shiftKey && event.key === "F10")) handleContext(event);
  });
  menu.addEventListener("keydown", (event) => {
    if (event.key === "Escape" || event.key === "Tab") {
      if (event.key === "Escape") {
        event.preventDefault();
        event.stopPropagation();
      }
      close(true);
      return;
    }
    if (!["ArrowDown", "ArrowUp", "Home", "End"].includes(event.key)) return;
    event.preventDefault();
    const items = Array.from(menu.children);
    const current = items.indexOf(document.activeElement);
    const next = event.key === "Home" ? 0 : event.key === "End" ? items.length - 1
      : (current + (event.key === "ArrowDown" ? 1 : -1) + items.length) % items.length;
    items[next].focus({ preventScroll: true });
  });
  document.addEventListener("pointerdown", (event) => {
    if (!menu.contains(event.target)) close();
  });
  window.addEventListener("resize", () => close(true));
  document.addEventListener("wheel", (event) => {
    if (!menu.contains(event.target)) close();
  }, { passive: true });
  return close;
}
