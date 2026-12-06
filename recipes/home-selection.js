(function (root) {
  "use strict";

  function init(shopping, notify) {
    const $ = id => document.getElementById(id);
    const list = $("recipe-list");
    const start = $("start-selection");
    const optionsDialog = $("options-dialog");
    const menu = $("open-menu");
    if (!start || !shopping.buildList) return;

    const shell = list.closest(".app-shell");
    const confirmReplace = $("replace-shopping");
    const selected = new Set();
    let active = false;
    let leaving = false;
    let returnFocus = menu;
    let scrollRestoration;
    let press = null;
    let consumedPress = false;

    function refresh() {
      start.disabled = !list.childElementCount || optionsDialog.getAttribute("aria-busy") === "true";
      if (!active) return;
      const available = new Set();
      for (const card of list.children) available.add(card.dataset.id);
      for (const id of selected) if (!available.has(id)) selected.delete(id);

      const full = selected.size === shopping.maxRecipes;
      $("selection-count").textContent = selected.size + " selected" + (full ? " (maximum)" : "");
      $("build-selection").disabled = !selected.size;
      for (const card of list.children) {
        const checked = selected.has(card.dataset.id);
        card.removeAttribute("href");
        card.tabIndex = 0;
        card.setAttribute("role", "checkbox");
        card.setAttribute("aria-checked", String(checked));
        card.setAttribute("aria-disabled", String(!checked && full));
      }
    }

    function enter(card) {
      if (active || leaving || start.disabled) return;
      active = true;
      returnFocus = card || menu;
      if (card) selected.add(card.dataset.id);
      // A same-URL entry lets the phone's Back button dismiss selection in place.
      scrollRestoration = history.scrollRestoration;
      history.scrollRestoration = "manual";
      history.pushState({ recipeSelection: true }, "");
      shell.classList.add("selecting-recipes");
      $("selection-bar").hidden = false;
      refresh();
      (card || $("cancel-selection")).focus({ preventScroll: true });
    }

    function finish() {
      active = false;
      selected.clear();
      if (confirmReplace.open) confirmReplace.close();
      shell.classList.remove("selecting-recipes");
      $("selection-bar").hidden = true;
      for (const card of list.children) {
        card.href = "#recipe/" + encodeURIComponent(card.dataset.id);
        for (const attr of ["tabindex", "role", "aria-checked", "aria-disabled"]) card.removeAttribute(attr);
      }
      if (!$("shopping-dialog").open) restoreFocus();
    }

    function restoreFocus() {
      const target = returnFocus.isConnected && !returnFocus.hidden ? returnFocus : menu;
      target.focus({ preventScroll: true });
    }

    function leave() {
      if (!active) return;
      finish();
      if (history.state?.recipeSelection) {
        leaving = true;
        history.back();
      }
    }

    window.addEventListener("popstate", () => {
      if (!active && !leaving) return;
      leaving = false;
      if (active) finish();
      // Scroll restoration runs after popstate. Keep the current list position.
      setTimeout(() => {
        if (!active) history.scrollRestoration = scrollRestoration;
      }, 0);
    });

    function toggle(card) {
      const id = card.dataset.id;
      if (selected.has(id)) {
        selected.delete(id);
        if (!selected.size) return leave();
      } else {
        if (selected.size >= shopping.maxRecipes) {
          notify("Choose up to " + shopping.maxRecipes + " recipes.");
          return;
        }
        selected.add(id);
      }
      refresh();
    }

    function stopPress() {
      if (press) clearTimeout(press.timer);
      press = null;
    }

    document.addEventListener("pointerdown", event => {
      stopPress();
      consumedPress = false;
      const card = event.target.closest(".recipe-card");
      if (active || !card || !list.contains(card) || !event.isPrimary || event.button !== 0 ||
          event.ctrlKey || event.metaKey || event.shiftKey || event.altKey) return;
      press = { id: event.pointerId, x: event.clientX, y: event.clientY, touch: event.pointerType !== "mouse" };
      press.timer = setTimeout(() => {
        if (card.isConnected && !card.hidden && !$("home-view").hidden) {
          consumedPress = true;
          enter(card);
        }
        stopPress();
      }, 500);
    });
    window.addEventListener("pointermove", event => {
      if (press && press.id === event.pointerId &&
          Math.hypot(event.clientX - press.x, event.clientY - press.y) > 10) stopPress();
    });
    for (const type of ["pointerup", "pointercancel", "scroll"]) {
      window.addEventListener(type, stopPress, true);
    }
    window.addEventListener("blur", stopPress);
    document.addEventListener("visibilitychange", stopPress);
    list.addEventListener("contextmenu", event => {
      if (press?.touch || consumedPress || active) event.preventDefault();
    });
    document.addEventListener("click", event => {
      if (consumedPress && event.detail > 0) {
        consumedPress = false;
        event.preventDefault();
        event.stopImmediatePropagation();
      }
    }, true);
    list.addEventListener("click", event => {
      const card = event.target.closest(".recipe-card");
      if (active && card) {
        event.preventDefault();
        toggle(card);
      }
    });
    list.addEventListener("keydown", event => {
      if (!active || !event.target.matches(".recipe-card") || ![" ", "Enter"].includes(event.key)) return;
      event.preventDefault();
      if (!event.repeat) toggle(event.target);
    });
    document.addEventListener("keydown", event => {
      if (active && event.key === "Escape" && !confirmReplace.open) {
        event.preventDefault();
        leave();
      }
    });

    function makeList() {
      if (confirmReplace.open) confirmReplace.close();
      if (!active || !selected.size) return;
      try {
        shopping.buildList(selected);
      } catch (error) {
        notify(error.message || "Couldn’t make the shopping list. Try again.");
        return;
      }
      $("shopping-dialog").addEventListener("close", restoreFocus, { once: true });
      leave();
    }

    start.addEventListener("click", () => {
      optionsDialog.close();
      enter();
    });
    $("cancel-selection").addEventListener("click", leave);
    $("build-selection").addEventListener("click", () => {
      if (shopping.hasEditedList()) confirmReplace.showModal();
      else makeList();
    });
    $("keep-shopping").addEventListener("click", () => confirmReplace.close());
    $("confirm-shopping").addEventListener("click", makeList);
    return { refresh };
  }

  root.RecipeHomeSelection = { init };
})(window);
