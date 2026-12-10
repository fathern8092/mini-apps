(function () {
  "use strict";

  const M = window.RecipeModel;
  const $ = id => document.getElementById(id);
  const themeColor = document.querySelector('meta[name="theme-color"]');
  const API_BASE = "https://family-table-recipes-dan.kindheartedscone1.chatgpt.site";
  const LEGACY_KEYS = ["family-table.edits.v1", "family-table.catalogue.v1"];
  const STAPLES_KEY = "kins-cookbook.kitchen-staples.v1";
  const MAX_PHOTO_LENGTH = 1000000;
  const VEGETABLE_ICONS = ["carrot", "sprig", "radish", "tomato", "mushroom", "pepper"];
  const SECTION_NAMES = { details: "Recipe details", ingredients: "Ingredients", steps: "Steps", notes: "Notes" };
  const COOK_WEEKDAYS = ["Sun", "Mon", "Tues", "Weds", "Thurs", "Fri", "Sat"];
  let catalogue = { schemaVersion: 1, revision: -1, recipes: [] };
  let sharedRecipes = [];
  let loaded = false;
  let loadFailed = false;
  let refreshPromise = null;
  let library;
  let sourceCard;
  let libraryScroll = 0;
  let cardTransition;
  let successfulReadGeneration = 0;
  let legacyRecovery = null;
  let editorContext = null;
  let discardPending = false;
  let deletingRecipeId = null;
  let menuBusy = false;
  let shoppingUI;
  let createUI;
  let toastTimer;
  const sectionStates = new Map();
  const cookingTicks = new Map();
  const savingCooks = new Map();

  // Safari can zoom through gesture events even when the viewport scale is fixed.
  for (const type of ["gesturestart", "gesturechange"]) {
    document.addEventListener(type, event => event.preventDefault(), { passive: false });
  }
  // Chromium and Firefox report trackpad pinches as Ctrl+wheel.
  document.addEventListener("wheel", event => {
    if (event.ctrlKey) event.preventDefault();
  }, { passive: false });

  // A dialog can inherit :focus-visible from a text field after a tap or system Back.
  // Typing into that field alone doesn't mean the cook is navigating by keyboard.
  document.addEventListener("pointerdown", () => {
    document.documentElement.setAttribute("data-pointer-focus", "");
  }, { capture: true, passive: true });
  document.addEventListener("keydown", event => {
    if (event.altKey || event.metaKey || event.ctrlKey) return;
    // Arrow keys navigate radio groups or move focus to a tag suggestion.
    const arrowNavigation = event.key.startsWith("Arrow") &&
      (event.target.type === "radio" || event.target !== document.activeElement);
    if (event.key === "Tab" || arrowNavigation) document.documentElement.removeAttribute("data-pointer-focus");
  });

  function el(tag, className, text) {
    const node = document.createElement(tag);
    if (className) node.className = className;
    if (text !== undefined) node.textContent = text;
    return node;
  }

  function icon(name) {
    const drawings = {
      planExcluded: '<use href="#meal-plan-excluded-shape"/>',
      check: '<path d="m5 12 4 4L19 6"/>',
      back: '<path d="m10 5-7 7 7 7M3 12h18"/>',
      edit: '<path d="m16 3 5 5-12 12-6 1 1-6ZM13 6l5 5"/>',
      sparkle: '<use href="#ai-spark-shape"/>',
      camera: '<path d="M3 7h4l2-3h6l2 3h4v13H3z"/><circle cx="12" cy="13" r="4"/>',
      pot: '<path d="M5 11h14v6a3 3 0 0 1-3 3H8a3 3 0 0 1-3-3zM2 12h3m14 0h3M4 8h16m-10 0V6h4v2"/>',
      servings: '<path d="M4 3v6a3 3 0 0 0 6 0V3M7 3v18m12 0V3c-3 1-5 5-5 10h5"/>',
      clock: '<circle cx="12" cy="12" r="9"/><path d="M12 6v6l4 2"/>',
      tag: '<path d="M3 4h8l10 10-7 7L3 10z"/><circle cx="7.5" cy="7.5" r="1"/>',
      sprig: '<path d="M12 22V10M12 16C5 16 3 12 3 7c6 0 9 3 9 9ZM12 11c0-6 3-9 9-9 0 6-3 9-9 9"/>',
      carrot: '<path d="M3 21c1-4.5 4.3-12.2 7.4-13.8 2.3-1.2 5 .1 6 2.4 1 2.4-.1 4.2-2.3 5.8C10.7 17.9 6.5 20 3 21ZM15.7 8.3l4.6-4.6m-4.5 4.5.3-5.4m.3 6.1 5.2-.6M8.5 9.4l2.1 1.8m.6 5.8-1.8-1.6"/>',
      radish: '<path d="M12 9c-4.5-1.4-7.9.8-7.6 4.5.3 3.6 3.8 6.2 7.8 6.5 3.8-1.2 6.3-4.1 6.2-7.2-.1-3.1-2.9-4.7-6.4-3.8Zm.2 11c.1 1.1.8 1.8 2.1 2M12 9C8.6 8.3 7.3 5.9 7.4 3.4c3.1.3 4.7 2.4 4.6 5.6Zm0 0c.1-3.8 2.4-6.4 5.7-6.7-.1 3.2-1.9 5.7-5.7 6.7ZM7.3 12.5c.2 1.4.8 2.3 2 3"/>',
      tomato: '<path d="M12 7.3C6.6 4.6 2.6 7.9 3 13.2c.4 5 4.3 8 9 8s8.6-3 9-8c.4-5.3-3.6-8.6-9-5.9ZM12 7.3c-.3-2 .3-3.6 1.9-4.8M7.8 9l4.2-1.7-1 3.5m1-3.5 4.2 2.3"/>',
      mushroom: '<path d="M2.5 13c.6-5.6 4.4-9.5 9.5-9.5s8.9 3.9 9.5 9.5c-4.2 2.3-14.8 2.3-19 0ZM9.7 14.7l-.9 4.3c-.3 1.6.9 2.5 3.2 2.5s3.5-.9 3.2-2.5l-.9-4.3M7.5 10h.3m7.4-1.5h.3"/>',
      pepper: '<path d="M12 7.8C8.3 4.8 3.8 6.7 4 11.4c.1 4.4 1.2 9.5 4.7 9.5 1.4 0 2.4-.7 3.3-1.6.9.9 1.9 1.6 3.3 1.6 3.5 0 4.6-5.1 4.7-9.5.2-4.7-4.3-6.6-8-3.6ZM12 7.8c.6-2.2 0-4.1-2.2-5M8.2 10.7c-.8 2.2-.6 4.8.2 6.3m7.4-6.3c.8 2.2.6 4.8-.2 6.3"/>'
    };
    const node = document.createElementNS("http://www.w3.org/2000/svg", "svg");
    node.setAttribute("viewBox", "0 0 24 24");
    node.setAttribute("aria-hidden", "true");
    node.innerHTML = drawings[name]; // Only fixed SVG paths, never recipe content.
    return node;
  }

  function message(id, text) {
    $(id).textContent = text || "";
    $(id).hidden = !text;
  }

  async function confirmDiscard(description, title = "Discard changes?", action = "Discard", cancel = "Keep editing") {
    const dialog = $("discard-dialog");
    if (discardPending) return false;
    $("discard-title").textContent = title;
    $("discard-description").textContent = description;
    $("discard-action").textContent = action;
    $("discard-keep").textContent = cancel;
    // Escape and the system Back action keep the draft, even after a previous discard.
    dialog.returnValue = "keep";
    dialog.showModal();
    discardPending = true;
    await new Promise(resolve => dialog.addEventListener("close", resolve, { once: true }));
    discardPending = false;
    return dialog.returnValue === "discard";
  }

  async function deleteRecipes(ids, onConfirm) {
    if (!canEdit()) throw new Error("Reconnect to delete recipes from the shared cookbook.");
    const selection = ids.map(id => catalogue.recipes.find(recipe => recipe.id === id));
    if (!selection.length || selection.some(recipe => !recipe)) throw new Error("The selection has changed. Review the remaining recipes.");
    const baseRevision = catalogue.revision;
    const label = selection.length === 1 ? "recipe" : selection.length + " recipes";
    const names = selection.map(recipe => "“" + recipe.title + "”").join(", ");
    if (!(await confirmDiscard(names + " will be removed from the cookbook for everyone. This can’t be undone.",
      "Delete " + label + "?", "Delete", "Cancel"))) return false;

    onConfirm();
    const allGone = () => ids.every(id => !catalogue.recipes.some(recipe => recipe.id === id));
    try {
      acceptCatalogue(await apiRequest("/api/recipes/import", { method: "POST", body: JSON.stringify({
        schemaVersion: 1, baseRevision, operation: "delete", recipes: ids.map(M.deletionRecord)
      }) }));
    } catch (error) {
      if (error.catalogue) acceptCatalogue(error.catalogue);
      else if (!error.status || error.status >= 500) await refreshCatalogue();
      if (!allGone()) {
        if (error.status === 409) throw new Error("The cookbook changed. Review the selection and confirm again.");
        throw new Error("Couldn’t confirm deletion. Check your connection and try again.");
      }
    }
    if (!allGone()) throw new Error("Some selected recipes are still in the cookbook. Review them before trying again.");
    toast(selection.length === 1 ? "Recipe deleted" : selection.length + " recipes deleted");
    return true;
  }

  function toast(text, undo) {
    const notice = $("toast");
    const content = el("span", "toast-message", text);
    const dismissLater = () => {
      clearTimeout(toastTimer);
      toastTimer = setTimeout(() => message("toast", ""), undo ? 6000 : 4200);
    };
    if (undo) {
      const button = el("button", "toast-undo", "Undo");
      button.type = "button";
      button.addEventListener("focus", () => clearTimeout(toastTimer));
      button.addEventListener("blur", () => { if (notice.contains(button)) dismissLater(); });
      button.addEventListener("click", () => {
        message("toast", "");
        clearTimeout(toastTimer);
        undo();
      }, { once: true });
      content.append(button);
    }
    notice.hidden = false;
    notice.replaceChildren(content);
    dismissLater();
  }

  function recipes() {
    return M.sortRecipes(catalogue.recipes);
  }

  function localDay() {
    const now = new Date();
    return [now.getFullYear(), String(now.getMonth() + 1).padStart(2, "0"), String(now.getDate()).padStart(2, "0")].join("-");
  }

  function cookButton(recipe) {
    const button = el("button", "recipe-action-pill log-cook");
    button.type = "button";
    button.setAttribute("aria-haspopup", "dialog");
    button.addEventListener("click", () => changeCook(recipe));
    return button;
  }

  function updateCookControls() {
    const id = activeId();
    if (!id) return;
    const recipe = catalogue.recipes.find(item => item.id === id);
    const done = recipe?.cookedDates?.includes(localDay());
    const saving = savingCooks.has(id);
    const removing = savingCooks.get(id);
    const label = done ? "Cooked today" : saving && !removing ? "Recording…" : "Log a meal";
    for (const button of document.querySelectorAll("#recipe-view .log-cook")) {
      button.disabled = !canEdit() || done || saving;
      button.toggleAttribute("data-recorded", Boolean(done));
      if (button.textContent !== label) button.replaceChildren(icon(done ? "check" : "pot"), label);
    }
    for (const action of document.querySelectorAll("[data-remove-cook]")) {
      action.disabled = !canEdit() || saving;
      action.textContent = action.dataset.removeCook === removing ? "Removing…" : "Remove";
    }
  }

  async function changeCook(recipe, dayToRemove) {
    if (!canEdit() || savingCooks.has(recipe.id)) return;
    const fromLog = Boolean(dayToRemove || document.activeElement?.closest(".section-cooking-log"));
    const confirmed = dayToRemove
      ? await confirmDiscard("Remove the " + cookingLogDate(dayToRemove).textContent + " entry from the cooking log for “" + recipe.title + "”?", "Remove this cook?", "Remove", "Cancel")
      : await confirmDiscard("Record “" + recipe.title + "” in the cookbook’s cooking history for today.", "Are you cooking this now?", "Yes, log it", "Cancel");
    if (!confirmed || activeId() !== recipe.id) return;
    await saveCookChange(recipe, dayToRemove, fromLog);
  }

  async function saveCookChange(recipe, dayToRemove, fromLog) {
    if (!canEdit()) { toast("Reconnect to update the cooking log."); return; }
    if (savingCooks.has(recipe.id)) return;
    const day = dayToRemove || localDay();
    const applied = () => {
      const current = catalogue.recipes.find(item => item.id === recipe.id);
      return current && Boolean(current.cookedDates?.includes(day)) === !dayToRemove;
    };
    savingCooks.set(recipe.id, dayToRemove);
    updateCookControls();
    let alreadyLogged = applied();
    try {
      // The revision guard also protects edits to ingredients, steps and notes.
      // On a conflict, change only the selected day on the newer version.
      for (let attempt = 0; attempt < 2 && !applied(); attempt++) {
        const raw = sharedRecipes.find(item => item.id === recipe.id);
        if (!raw || !catalogue.recipes.some(item => item.id === recipe.id)) throw new Error("This recipe was removed from the cookbook.");
        try {
          acceptCatalogue(await apiRequest("/api/recipes/import", { method: "POST", body: JSON.stringify({
            baseRevision: catalogue.revision, schemaVersion: 1, recipes: [dayToRemove ? M.removeCookDay(raw, day) : M.recordCookDay(raw, day)]
          }) }));
        } catch (error) {
          if (error.status === 409 && error.catalogue) {
            acceptCatalogue(error.catalogue);
            alreadyLogged = applied();
          } else {
            if (!error.status || error.status >= 500) await refreshCatalogue();
            if (!applied()) throw error;
          }
        }
      }
      if (!applied()) throw new Error("Couldn’t confirm the cooking log change. Try again.");
      if (dayToRemove) toast("Cook removed");
      else {
        const date = new Date(day).toLocaleDateString("en-GB", { day: "numeric", month: "short", timeZone: "UTC" });
        toast("Logged for " + date, alreadyLogged ? undefined : () => saveCookChange(recipe, day, fromLog));
      }
      if (fromLog && activeId() === recipe.id && document.activeElement === document.body) {
        $("section-heading-cooking-log").focus({ preventScroll: true });
      }
    } catch (error) {
      toast(error.message);
    } finally {
      savingCooks.delete(recipe.id);
      updateCookControls();
    }
  }

  function clearChangedTicks(before, after) {
    for (const recipe of before) {
      const updated = after.find(item => item.id === recipe.id);
      for (const name of ["ingredients", "steps"]) {
        if (!updated || JSON.stringify(recipe[name]) !== JSON.stringify(updated[name])) cookingTicks.delete(recipe.id + ":" + name);
      }
    }
  }

  function activeId() {
    if (!location.hash.startsWith("#recipe/")) return null;
    try { return decodeURIComponent(location.hash.slice(8)); }
    catch { return "unavailable"; }
  }

  function currentRecipe() {
    return recipes().find(recipe => recipe.id === activeId());
  }

  function canEdit() {
    return loaded && !loadFailed && navigator.onLine;
  }

  function discoverPreviousDeviceData() {
    // Keep earlier device-only data untouched. It is never applied or published.
    try {
      const edits = localStorage.getItem(LEGACY_KEYS[0]);
      if (edits === null) return;
      legacyRecovery = Object.fromEntries(LEGACY_KEYS.map(key => [key, localStorage.getItem(key)]));
      $("export-recovery").hidden = false;
    } catch { /* This online cookbook does not require browser storage. */ }
  }

  function onlineCatalogue(value) {
    if (!Number.isSafeInteger(value?.revision) || value.revision < 0) {
      throw new Error("The cookbook returned an invalid revision. Try loading it again.");
    }
    return { ...M.normalizeCatalogue(value, { shared: true }), revision: value.revision };
  }

  function acceptCatalogue(value) {
    const next = onlineCatalogue(value);
    // A slower read must never roll back a successful save or a newer read.
    if (next.revision < catalogue.revision) return false;
    const wasUnavailable = !loaded || loadFailed;
    const changed = next.revision !== catalogue.revision;
    const before = recipes();
    const tagNames = new Map();
    catalogue = { ...next, recipes: next.recipes.map(recipe => {
      const tags = recipe.tags.map(tag => {
        const name = M.tagName(tag), key = name.toLowerCase();
        if (!tagNames.has(key)) tagNames.set(key, name);
        return tagNames.get(key);
      });
      const minutes = M.timeMinutes(recipe.totalTime);
      return { ...recipe, servings: M.servingLabel(recipe.servings), ...(minutes && { totalTime: minutes + " min" }), tags: [...new Set(tags)] };
    }) };
    sharedRecipes = value.recipes;
    successfulReadGeneration++;
    loaded = true;
    loadFailed = false;
    clearChangedTicks(before, recipes());
    message("connection-status", navigator.onLine ? "" : "You’re offline. Reconnect to load the cookbook and save changes.");
    $("retry-load").hidden = navigator.onLine;
    if (changed || wasUnavailable) render();
    updateEditorAvailability();
    return true;
  }

  async function apiRequest(path, options = {}) {
    const writing = options.method && options.method !== "GET";
    if (!navigator.onLine) throw new Error(writing ? "Connect to the internet to save changes online." : "Connect to the internet to load the shared cookbook.");
    if (options.body && new TextEncoder().encode(options.body).length > 8000000) throw new Error("This upload is too large. Import fewer recipes at a time, or use smaller photos.");
    const controller = new AbortController();
    const timer = setTimeout(() => controller.abort(), 15000);
    try {
      const response = await fetch(API_BASE + path, {
        ...options,
        cache: "no-store",
        credentials: "omit",
        signal: controller.signal,
        headers: options.body ? { "Content-Type": "application/json" } : undefined
      });
      let data;
      try { data = await response.json(); }
      catch {
        const error = new Error(writing ? "Couldn’t confirm the save; try again" : "The shared cookbook could not be read. Try again.");
        error.responseReceived = true;
        throw error;
      }
      if (!response.ok) {
        const error = new Error(typeof data.error === "string" ? data.error : "The shared cookbook could not complete that request.");
        error.status = response.status;
        error.catalogue = data.catalogue;
        error.responseReceived = true;
        throw error;
      }
      return data;
    } catch (error) {
      if (error.responseReceived) throw error;
      throw new Error(writing ? "Couldn’t confirm the save; try again" : "Couldn’t load the shared cookbook. Check your connection and try again.");
    } finally {
      clearTimeout(timer);
    }
  }

  function updateEditorAvailability() {
    updateCookControls();
    const unavailable = !canEdit();
    document.querySelectorAll("[data-online-edit]").forEach(button => { button.disabled = unavailable; });
    $("delete-recipe").disabled = unavailable || deletingRecipeId !== null;
    $("recipe-view").inert = deletingRecipeId !== null && deletingRecipeId === activeId();
    createUI?.updateAvailability();
    if (!editorContext) return;
    const busy = editorContext.saving;
    $("editor-fields").querySelectorAll("input, textarea, button").forEach(input => { input.disabled = busy || unavailable; });
    $("editor-fields").inert = busy || unavailable;
    if ($("edit-generate-photo")) $("edit-generate-photo").disabled = busy || unavailable || editorContext.photoBusy;
    $("save-editor").disabled = busy || unavailable || editorContext.photoBusy || editorContext.generatingPhoto || editorContext.conflict;
    $("editor-edit-ai").disabled = $("save-editor").disabled || !catalogue.recipes.some(recipe => recipe.id === editorContext.id);
    $("save-editor").textContent = busy ? "Saving online…" : "Save changes";
    $("close-editor").disabled = busy;
    $("reload-latest-section").disabled = busy || unavailable;
    $("keep-draft").disabled = busy || unavailable;
    $("editor-form").setAttribute("aria-busy", String(busy));
    message("editor-connection", unavailable ? "Connect to the internet to edit and save. This draft stays here while the page is open." : "");
  }

  async function refreshCatalogue() {
    if (refreshPromise) return refreshPromise;
    const startingGeneration = successfulReadGeneration;
    refreshPromise = (async () => {
      try {
        acceptCatalogue(await apiRequest("/api/recipes"));
        return true;
      } catch (error) {
        // A confirmed save or read after this request began is better evidence
        // of availability than an earlier request's delayed failure.
        if (successfulReadGeneration !== startingGeneration) return true;
        loadFailed = true;
        message("connection-status", loaded ? "Couldn’t refresh the shared cookbook. The last view is read-only until you reconnect." : error.message);
        $("retry-load").hidden = false;
        render();
        updateEditorAvailability();
        return false;
      } finally {
        refreshPromise = null;
      }
    })();
    return refreshPromise;
  }

  function updateThumbnail(thumbnail, photo, loading = "lazy") {
    const current = thumbnail.querySelector("img");
    if (current?.getAttribute("src") === photo?.src) return;
    current?.remove();
    thumbnail.classList.remove("has-photo");
    thumbnail.style.removeProperty("--photo-ratio");
    if (!photo) return;

    const img = new Image();
    img.alt = "";
    img.loading = loading;
    img.decoding = "async";
    function displayPhoto(loaded) {
      if (img.parentNode !== thumbnail) return;
      const card = thumbnail.parentElement;
      const before = scrollY > 0 && card?.parentElement?.dataset.layout === "full" && card.getBoundingClientRect();
      if (loaded) thumbnail.style.setProperty("--photo-ratio", img.naturalWidth + " / " + img.naturalHeight);
      img.hidden = !loaded;
      thumbnail.classList.toggle("has-photo", loaded);
      // A lazy photo can resize a card that the reader has already scrolled past.
      if (before && before.top < 0) {
        const y = Math.min(0, before.bottom);
        const after = card.getBoundingClientRect();
        window.scrollBy(0, after.top + (y - before.top) / before.height * after.height - y);
      }
    }
    img.addEventListener("load", () => displayPhoto(true), { once: true });
    img.addEventListener("error", () => {
      displayPhoto(false);
      // Retry a transient failure once. Keep the illustration if the photo stays unavailable.
      setTimeout(() => {
        if (img.isConnected && navigator.onLine) img.src = photo.src;
      }, 1200);
    }, { once: true });
    thumbnail.append(img);
    img.src = photo.src;
  }

  function recipePlaceholder(recipeId) {
    // Use the stable ID so both lists and every device pick the same illustration.
    let hash = 5381;
    for (const character of recipeId) hash = (hash * 33 + character.charCodeAt(0)) >>> 0;
    return icon(VEGETABLE_ICONS[hash % VEGETABLE_ICONS.length]);
  }

  function recipeThumbnail(recipe, loading = "lazy") {
    const thumbnail = el("span", "card-image");
    thumbnail.setAttribute("aria-hidden", "true");
    thumbnail.append(recipePlaceholder(recipe.id));
    updateThumbnail(thumbnail, recipe.photo, loading);
    return thumbnail;
  }

  function recipeMetadata(recipe, tags) {
    const items = [];
    if (recipe.excludeFromMealPlans) {
      const indicator = el("span", "plan-exclusion");
      indicator.title = "Excluded from meal plans";
      indicator.setAttribute("role", "img");
      indicator.setAttribute("aria-label", indicator.title);
      indicator.append(icon("planExcluded"), "Meal plans");
      items.push(indicator);
    }
    if (recipe.servings) {
      const servings = el("span", "servings", "Serves " + recipe.servings);
      servings.prepend(icon("servings"));
      items.push(servings);
    }
    if (recipe.totalTime) {
      const time = el("span", "total-time", recipe.totalTime);
      time.prepend(icon("clock"), el("span", "sr-only", "Total time: "));
      items.push(time);
    }
    if (tags.length) {
      const labels = el("span", "tags");
      const names = el("span", "", tags[0]);
      if (tags.length > 1) names.append(el("span", "more-tags", " · " + tags.slice(1).join(" · ")));
      labels.append(icon("tag"), names);
      items.push(labels);
    }
    return items;
  }

  function syncRecipeCards(list, all) {
    const previous = new Map(Array.from(list.children, card => [card.dataset.id, card]));
    let position = list.firstElementChild;
    for (const recipe of all) {
      let card = previous.get(recipe.id);
      if (!card) {
        card = el("a", "recipe-card");
        card.dataset.id = recipe.id;
        card.href = "#recipe/" + encodeURIComponent(recipe.id);
        const thumbnail = recipeThumbnail(recipe);
        const copy = el("div", "card-copy");
        copy.append(el("h2", "card-title"), el("span", "card-meta"));
        card.append(thumbnail, copy);
      }
      previous.delete(recipe.id);
      card.dataset.cardColor = recipe.cardColor || "";
      updateThumbnail(card.querySelector(".card-image"), recipe.photo);
      card.querySelector(".card-title").textContent = recipe.title;
      const meta = card.querySelector(".card-meta");
      meta.replaceChildren(...recipeMetadata(recipe, recipe.tags.slice(0, 2)));

      if (card !== position) {
        if (card.parentNode === list && list.moveBefore) list.moveBefore(card, position);
        else list.insertBefore(card, position);
      }
      position = card.nextElementSibling;
    }
    for (const obsolete of previous.values()) obsolete.remove();
  }

  function recipeBrowser(toolbar, list, empty) {
    toolbar.prepend($("cookbook-toolbar").content.cloneNode(true));
    const search = $("search"), sort = $("home-sort");
    let sortChosen = false;
    const filterSheet = $("filter-sheet"), tagGroup = $("filter-tags"), chips = $("browse-state");
    const checkedFilters = () => Array.from(filterSheet.querySelectorAll("input:checked"));
    const filterButton = $("open-filter"), sortButton = $("open-sort");
    const sheet = $("toolbar-sheet");
    const choices = sheet.querySelector(".toolbar-options");
    function refreshTags(recipes) {
      const selected = new Set(checkedFilters().map(input => input.value));
      const focusedTag = tagGroup.contains(document.activeElement) ? document.activeElement.value : null;
      const tags = new Map();
      for (const recipe of recipes) {
        for (const tag of recipe.tags) tags.set("tag:" + tag.toLowerCase(), tag);
      }
      const labels = [...tags].sort((a, b) => a[1].localeCompare(b[1], "en")).map(([value, tag]) => {
        const label = el("label", "filter-option", tag);
        const input = el("input");
        input.type = "checkbox";
        input.value = value;
        input.checked = selected.has(value);
        label.append(input);
        return label;
      });
      tagGroup.replaceChildren(tagGroup.querySelector("legend"), ...labels);
      tagGroup.hidden = !tags.size;
      if (focusedTag) {
        const match = labels.map(label => label.control).find(input => input.value === focusedTag);
        (match || $("clear-filters")).focus({ preventScroll: true });
      }
    }

    function openSort() {
      const selected = sort.selectedOptions[0];
      const groups = sort.querySelectorAll("optgroup");
      choices.replaceChildren(...Array.from(groups, group => {
        const [first, reverse] = group.children;
        const active = group.contains(selected);
        const displayed = active ? selected : first;
        const button = el("button", "toolbar-option sort-option", group.label);
        button.type = "button";
        const onTap = selected === first ? reverse : first;
        button.value = onTap.value;
        if (active) {
          button.setAttribute("aria-current", "true");
          button.setAttribute("aria-label", group.label + ", " + displayed.label + ". Switch to " + onTap.label);
        }
        const direction = el("span", "sort-direction", displayed.label);
        const arrow = el("span", "sort-arrow", displayed.dataset.direction === "down" ? "↓" : "↑");
        arrow.setAttribute("aria-hidden", "true");
        button.prepend(icon("check"));
        button.append(direction, arrow);
        return button;
      }));
      sortButton.focus({ preventScroll: true });
      sheet.showModal();
      sortButton.setAttribute("aria-expanded", "true");
      choices.querySelector('[aria-current="true"]').focus();
    }

    filterButton.addEventListener("click", () => {
      filterButton.focus({ preventScroll: true });
      filterSheet.showModal();
      filterButton.setAttribute("aria-expanded", "true");
      (checkedFilters()[0] || $("clear-filters")).focus();
    });
    sortButton.addEventListener("click", openSort);
    choices.addEventListener("click", event => {
      const button = event.target.closest("button");
      if (!button) return;
      sort.value = button.value;
      sort.dispatchEvent(new Event("change"));
      sheet.close();
    });
    for (const [panel, trigger] of [[sheet, sortButton], [filterSheet, filterButton]]) {
      panel.addEventListener("close", () => trigger.setAttribute("aria-expanded", String(panel.open)));
      panel.querySelector("header button").addEventListener("click", () => panel.close());
      panel.addEventListener("click", event => {
        if (event.target !== panel) return;
        const rect = panel.getBoundingClientRect();
        if (event.clientX < rect.left || event.clientX > rect.right || event.clientY < rect.top || event.clientY > rect.bottom) panel.close();
      });
    }

    function clearFilters() {
      for (const input of checkedFilters()) input.checked = false;
    }
    $("clear-filters").addEventListener("click", () => { clearFilters(); render(); });
    filterSheet.addEventListener("change", render);

    function renderState(selected) {
      const focused = chips.contains(document.activeElement) ? document.activeElement.value : null;
      const names = selected.map(input => input.labels[0].textContent);
      const active = selected.length > 0;
      filterButton.setAttribute("aria-label", "Filter recipes, " + (active ? names.join(", ") : "All recipes"));
      filterButton.toggleAttribute("data-active", active);
      $("clear-filters").setAttribute("aria-pressed", String(!active));
      const current = sort.selectedOptions[0];
      const category = current.closest("optgroup").label;
      if (sortChosen) sortButton.dataset.sortDirection = current.dataset.direction;
      else delete sortButton.dataset.sortDirection;
      sortButton.setAttribute("aria-label", "Sort recipes, " + category + ", " + current.label);
      const buttons = selected.map((input, i) => {
        const chip = el("button", "state-chip", names[i]);
        chip.type = "button";
        chip.value = input.value;
        chip.setAttribute("aria-label", "Remove filter: " + names[i]);
        const cross = el("span", "", "×");
        cross.setAttribute("aria-hidden", "true");
        chip.append(cross);
        return chip;
      });
      chips.replaceChildren(...buttons);
      chips.hidden = !buttons.length;
      if (focused !== null) (buttons.find(button => button.value === focused) || buttons[0] || filterButton).focus();
    }
    chips.addEventListener("click", event => {
      const chip = event.target.closest("button");
      if (!chip) return;
      const input = checkedFilters().find(input => input.value === chip.value);
      if (input) input.checked = false;
      render();
    });

    let revision, order;
    function render() {
      const all = catalogue.recipes;
      if (revision !== catalogue.revision) refreshTags(all);
      const selected = checkedFilters();
      renderState(selected);
      $("clear-search").hidden = !search.value;
      if (revision !== catalogue.revision || order !== sort.value) {
        syncRecipeCards(list, M.sortRecipes(all, sort.value));
        revision = catalogue.revision;
        order = sort.value;
      }
      const filters = new Set(selected.map(input => input.value));
      const withPhotos = filters.has("with-photo"), withoutPhotos = filters.has("no-photo");
      const hasTagFilter = selected.some(input => tagGroup.contains(input));
      const matches = M.filterRecipes(all, search.value).filter(recipe =>
        (withPhotos === withoutPhotos || Boolean(recipe.photo) === withPhotos) &&
        (!hasTagFilter || recipe.tags.some(tag => filters.has("tag:" + tag.toLowerCase())))
      );
      const ids = new Set(matches.map(recipe => recipe.id));
      for (const card of list.children) card.hidden = !ids.has(card.dataset.id);
      empty.hidden = !!ids.size;
      if (!ids.size) {
        if (!loaded && !all.length) empty.textContent = loadFailed ? "Your cookbook couldn’t load. Try again when you have a connection." : "Your cookbook is loading…";
        else if (selected.length || search.value.trim()) empty.textContent = "No matching recipes. Try another search or filter.";
        else empty.textContent = "Your cookbook is ready for its first recipe. Choose Add recipe to get started.";
      }
      shoppingUI?.refreshLibrarySelection();
    }
    $("search-form").addEventListener("submit", event => event.preventDefault());
    search.addEventListener("input", render);
    sort.addEventListener("change", () => {
      sortChosen = true;
      render();
    });
    // An installed app can receive a new launch in its existing window.
    window.launchQueue?.setConsumer(() => {
      if (!sortChosen) return;
      if (sheet.open) sheet.close();
      sort.value = "name-asc";
      sortChosen = false;
      render();
    });
    $("clear-search").addEventListener("click", () => { search.value = ""; render(); search.focus(); });
    return { render, clearFilters };
  }

  function tickSet(id, section) {
    const key = id + ":" + section;
    if (!cookingTicks.has(key)) cookingTicks.set(key, new Set());
    return cookingTicks.get(key);
  }

  function recipeDisclosure(recipe, name, title, count, body) {
    const wrapper = el("section", "recipe-section-wrap section-" + name);
    const node = el("details", "recipe-section");
    node.dataset.section = name;
    const key = recipe.id + ":" + name;
    node.open = sectionStates.has(key) ? sectionStates.get(key) : name === "ingredients";
    const summary = el("summary");
    summary.id = "section-heading-" + name;
    wrapper.setAttribute("aria-labelledby", summary.id);
    summary.append(el("span", "section-title", title), el("span", "section-count", count));
    node.append(summary, body);
    node.addEventListener("toggle", () => sectionStates.set(key, node.open));
    wrapper.append(node);
    return wrapper;
  }

  function section(recipe, name, count, content) {
    const body = el("div", "section-body");
    const hint = el("p", "section-hint sr-only", name === "ingredients" ? "Tap ingredients to tick them off" : name === "steps" ? "Tap a step as you go" : "Tips, tweaks and family notes");
    const edit = el("button", "section-edit icon-button");
    edit.type = "button";
    edit.setAttribute("aria-label", "Edit " + name);
    edit.title = "Edit " + name;
    edit.append(icon("edit"));
    edit.dataset.editSection = name;
    edit.dataset.onlineEdit = "";
    edit.disabled = !canEdit();
    edit.addEventListener("click", () => openEditor(recipe.id, name));
    if (count === "0") body.append(el("p", "field-help", name === "ingredients" ? "No ingredients yet." : "No steps yet."));
    else body.append(hint);
    body.append(content);
    if (name !== "notes" && tickSet(recipe.id, name).size) {
      const clear = el("button", "secondary-button clear-ticks", "Clear ticks");
      clear.addEventListener("click", () => { tickSet(recipe.id, name).clear(); renderRecipe(recipe); });
      body.append(clear);
    }
    const wrapper = recipeDisclosure(recipe, name, SECTION_NAMES[name], count, body);
    // A sibling button stays available when collapsed and is separate from
    // the summary's disclosure action for keyboard and touch users.
    wrapper.append(edit);
    return wrapper;
  }

  function cookingLog(recipe) {
    const days = recipe.cookedDates || [];
    const body = el("div", "section-body");
    body.append(cookButton(recipe));
    if (days.length) {
      const list = el("ul", "cooking-log-list");
      for (const day of [...days].reverse()) {
        const row = el("li");
        const date = cookingLogDate(day);
        const remove = el("button", "text-button", "Remove");
        remove.type = "button";
        remove.dataset.removeCook = day;
        remove.setAttribute("aria-label", "Remove cook from " + date.textContent);
        remove.setAttribute("aria-haspopup", "dialog");
        remove.addEventListener("click", () => changeCook(recipe, day));
        row.append(date, remove);
        list.append(row);
      }
      body.append(list);
    } else body.append(el("p", "field-help", "No cooks recorded yet."));
    return recipeDisclosure(recipe, "cooking-log", "Cooking log", String(days.length), body);
  }

  function ingredientsContent(recipe) {
    const content = el("div");
    recipe.ingredients.forEach((group, groupIndex) => {
      const block = el("div", "ingredient-group");
      if (group.title) block.append(el("h3", "", group.title));
      const list = el("ul", "ingredient-list");
      group.items.forEach((text, index) => {
        const row = el("li");
        const label = el("label", "ingredient-line");
        const input = el("input");
        input.type = "checkbox";
        const key = groupIndex + ":" + index;
        input.checked = tickSet(recipe.id, "ingredients").has(key);
        input.addEventListener("change", () => updateTick(recipe, "ingredients", key, input.checked));
        label.append(input, el("span", "", text));
        row.append(label);
        list.append(row);
      });
      block.append(list);
      content.append(block);
    });
    return content;
  }

  function stepCopy(step) {
    const copy = el("span", "step-copy");
    RecipeFields.renderStep(copy, step);
    return copy;
  }

  function stepsContent(recipe) {
    const list = el("ol", "steps-list");
    recipe.steps.forEach((step, index) => {
      const row = el("li");
      const label = el("label", "step-line");
      const input = el("input", "sr-only");
      input.type = "checkbox";
      input.checked = tickSet(recipe.id, "steps").has(index);
      input.addEventListener("change", () => updateTick(recipe, "steps", index, input.checked));
      label.append(input, el("span", "step-number", String(index + 1)), stepCopy(step));
      row.append(label);
      list.append(row);
    });
    return list;
  }

  function updateTick(recipe, name, key, checked) {
    const ticks = tickSet(recipe.id, name);
    if (checked) ticks.add(key); else ticks.delete(key);
    const body = document.querySelector(`[data-section="${name}"] .section-body`);
    let clear = body.querySelector(".clear-ticks");
    // Keep focused checkboxes in place when the cooking checklist changes.
    if (!clear) {
      clear = el("button", "secondary-button clear-ticks", "Clear ticks");
      clear.addEventListener("click", () => { ticks.clear(); renderRecipe(recipe); });
      body.append(clear);
    }
    clear.hidden = !ticks.size;
  }

  function renderRecipe(recipe) {
    const view = $("recipe-view");
    view.replaceChildren();
    if (!recipe) {
      view.append(el("h1", "recipe-title", loaded ? "Recipe not found" : loadFailed ? "Recipe unavailable" : "Loading recipe…"), el("p", "intro", loaded ? "This recipe isn’t in your cookbook. Head back to the collection." : loadFailed ? "Connect to the internet to load the shared cookbook." : "We’re opening your cookbook."));
      return;
    }
    const heading = el("div", "recipe-heading");
    const edit = el("button", "recipe-details-edit icon-button");
    edit.type = "button";
    edit.setAttribute("aria-label", "Edit details");
    edit.title = "Edit recipe details";
    edit.append(icon("edit"));
    edit.dataset.editSection = "details";
    edit.dataset.onlineEdit = "";
    edit.disabled = !canEdit();
    edit.addEventListener("click", () => openEditor(recipe.id, "details"));
    heading.append(el("h1", "recipe-title", recipe.title), edit);
    const overview = el("div", "recipe-overview");
    const details = el("div", "recipe-details");
    details.append(heading);
    const metadata = recipeMetadata(recipe, recipe.tags);
    if (metadata.length) {
      const tags = el("div", "recipe-tags");
      tags.append(...metadata);
      details.append(tags);
    }
    overview.append(details);
    if (recipe.photo) {
      const photo = new Image();
      photo.className = "recipe-photo";
      photo.alt = recipe.photo.alt || recipe.title;
      photo.addEventListener("error", () => { photo.hidden = true; }, { once: true });
      photo.src = recipe.photo.src;
      overview.append(photo);
    }
    const actions = el("div", "recipe-actions");
    if (!recipe.photo) {
      const addPhoto = el("button", "add-photo-pill recipe-action-pill", "Add photo");
      addPhoto.type = "button";
      addPhoto.prepend(icon("camera"));
      addPhoto.dataset.onlineEdit = "";
      addPhoto.disabled = !canEdit();
      addPhoto.addEventListener("click", () => openEditor(recipe.id, "details", true));
      actions.append(addPhoto);
    }
    const headerCookButton = cookButton(recipe);
    headerCookButton.id = "log-cook";
    const ai = el("button", "recipe-action-pill edit-with-ai", "Edit with AI");
    ai.type = "button";
    ai.id = "recipe-edit-ai";
    ai.setAttribute("aria-haspopup", "dialog");
    ai.setAttribute("aria-controls", "ai-edit-dialog");
    ai.dataset.onlineEdit = "";
    ai.disabled = !canEdit();
    const sparkle = icon("sparkle");
    sparkle.classList.add("ai-spark");
    ai.prepend(sparkle);
    ai.addEventListener("click", () => editRecipeWithAI(recipe.id));
    actions.append(headerCookButton, ai);
    overview.append(actions);
    view.append(overview);
    const ingredientsCount = recipe.ingredients.reduce((total, group) => total + group.items.length, 0);
    view.append(section(recipe, "ingredients", String(ingredientsCount), ingredientsContent(recipe)));
    view.append(section(recipe, "steps", String(recipe.steps.length), stepsContent(recipe)));
    const notes = el("p", "notes-copy" + (recipe.notes ? "" : " empty"), recipe.notes || "No notes yet. Add your tips or tweaks here.");
    view.append(section(recipe, "notes", "", notes));
    view.append(cookingLog(recipe));
    updateCookControls();
    document.title = recipe.title + " · Kin's Cookbook";
  }

  function setCardColor(element, color) {
    if (element.dataset.cardColor === (color || undefined)) return;
    if (color) element.dataset.cardColor = color;
    else delete element.dataset.cardColor;
  }

  function syncStatusBarColor() {
    // The floating Add recipe chooser leaves the page header visible.
    const sheet = document.querySelector("#ai-edit-dialog[open]") || document.querySelector('.options-dialog[open], .recipe-sheet[open]:not([data-layout="choice"])');
    themeColor.content = getComputedStyle(sheet || document.documentElement).backgroundColor;
  }

  function recipeDate(value) {
    if (!value) return document.createTextNode("Not recorded");
    const options = { dateStyle: "long" };
    // A date-only value is a calendar day. A timestamp belongs to the viewer's local day.
    if (value.length === 10) options.timeZone = "UTC";
    const time = el("time", "", new Date(value).toLocaleDateString(undefined, options));
    time.dateTime = value;
    return time;
  }

  function cookingLogDate(day) {
    const time = recipeDate(day);
    time.prepend(COOK_WEEKDAYS[new Date(day).getUTCDay()] + ", ");
    return time;
  }

  function render() {
    const id = activeId();
    const recipe = id ? currentRecipe() : undefined;
    setCardColor(document.documentElement, recipe?.cardColor);
    $("back-home").hidden = !id;
    $("library-tools").hidden = !!id;
    $("open-menu").hidden = !!id;
    $("recipe-tools").hidden = !recipe;
    $("recipe-view").inert = !!recipe && deletingRecipeId === id;
    if (recipe) {
      $("recipe-added").replaceChildren(recipeDate(recipe.createdAt));
      $("recipe-edited").replaceChildren(recipeDate(recipe.updatedAt));
      $("recipe-cooked").replaceChildren(recipe.cookedDates?.length ? recipeDate(recipe.cookedDates.at(-1)) : "Not yet cooked");
    } else if ($("recipe-info").open) $("recipe-info").close();
    if ($("cookbook-log").open) renderCookbookLog();
    $("home-view").hidden = !!id;
    $("recipe-view").hidden = !id;
    library.render();
    if (id) renderRecipe(recipe);
    else document.title = "Kin's Cookbook";
    shoppingUI?.refresh();
  }

  function field(labelText, type, value, help) {
    const label = el("label", "field");
    label.append(el("span", "", labelText));
    const input = el(type === "textarea" ? "textarea" : "input");
    if (type !== "textarea") input.type = type;
    if (value !== undefined) input.value = value;
    if (help) label.append(el("small", "field-help", help));
    label.append(input);
    return { label, input };
  }

  function cardColorField(selected = "") {
    const fieldset = el("fieldset", "card-color-field");
    const options = el("div", "card-color-options");
    function revealOption(label) {
      const left = label.offsetLeft;
      const right = left + label.offsetWidth;
      if (left < options.scrollLeft) options.scrollLeft = left;
      else if (right > options.scrollLeft + options.clientWidth) options.scrollLeft = right - options.clientWidth;
    }
    options.addEventListener("focusin", event => revealOption(event.target.parentElement));
    options.addEventListener("input", event => setCardColor(fieldset.closest("dialog"), event.target.value));
    for (const [value, name] of Object.entries({ "": "None", ...M.CARD_COLORS })) {
      const label = el("label", "card-color-option");
      const radio = el("input");
      radio.type = "radio";
      radio.name = "cardColor";
      radio.value = value;
      radio.checked = value === selected;
      radio.setAttribute("aria-label", name);
      label.title = name;
      const swatch = el("span", "card-color-swatch");
      swatch.dataset.cardColor = value;
      swatch.setAttribute("aria-hidden", "true");
      label.append(radio, swatch);
      options.append(label);
      if (radio.checked && selected) requestAnimationFrame(() => revealOption(label));
    }
    fieldset.append(el("legend", "", "Card colour"), options);
    return fieldset;
  }

  function updateIngredientEditors() {
    const groups = $("ingredient-editors");
    const single = groups.childElementCount === 1;
    for (const block of groups.children) {
      const title = block.querySelector(".group-title");
      title.closest("label").hidden = single && !title.value;
      block.querySelector("button").hidden = single;
    }
  }

  function addIngredientEditor(group = { title: "", items: [] }) {
    const block = el("div", "ingredient-editor");
    const heading = field("Group heading", "text", group.title);
    heading.input.placeholder = "e.g. For the sauce";
    heading.input.className = "group-title";
    const items = field("Ingredients", "textarea", group.items.join("\n"), "One ingredient per line, with its quantity.");
    items.input.className = "group-items";
    items.input.rows = Math.min(10, Math.max(3, group.items.length));
    const remove = el("button", "remove-item", "Remove group");
    remove.type = "button";
    remove.addEventListener("click", () => {
      const next = block.nextElementSibling || block.previousElementSibling;
      block.remove();
      updateIngredientEditors();
      editorContext.dirty = true;
      next?.querySelector("textarea").focus();
    });
    block.append(heading.label, items.label, remove);
    $("ingredient-editors").append(block);
    updateIngredientEditors();
  }

  function addStepEditor(step = "") {
    const block = el("div", "step-editor");
    RecipeFields.stepField(block, step, () => {
      const next = block.nextElementSibling || block.previousElementSibling;
      block.remove();
      RecipeFields.numberSteps($("step-editors"));
      editorContext.dirty = true;
      next?.querySelector(".step-input").focus();
    });
    $("step-editors").append(block);
    RecipeFields.numberSteps($("step-editors"));
  }

  function detailsFields(recipe) {
    const fields = $("editor-fields");
    const title = field("Recipe name *", "text", recipe.title);
    title.input.id = "edit-title";
    title.input.required = true;
    const metadata = el("div"), tile = el("div");
    editorContext.readMetadata = RecipeFields.metadata(metadata, "edit", recipe, () => catalogue.recipes, cardColorField(recipe.cardColor));
    const context = editorContext;
    context.photoTile = RecipeFields.photoTile(tile, "edit", {
      select: uploadPhoto,
      readRecipe: () => ({ ...storedRecipe(context.id), ...editorValue() }),
      setGenerating(value) {
        context.generatingPhoto = value;
        updateEditorAvailability();
      },
      remove() {
        context.photo = null;
        context.photoGeneration++;
        context.photoBusy = false;
        updateEditorAvailability();
        context.dirty = true;
        context.photoTile.show(null);
        message("photo-feedback", "Photo removed. Save changes to keep this change.");
      }
    });
    context.photoTile.show(recipe.photo);
    fields.append(title.label, tile, metadata);
  }

  async function preparePhoto(file) {
    if (!/^image\/(jpeg|png|webp)$/.test(file.type)) throw new Error("Choose a JPEG, PNG or WebP photo.");
    if (file.size > 20000000) throw new Error("Choose a photo smaller than 20 MB.");
    let bitmap;
    try {
      bitmap = await createImageBitmap(file);
      const canvas = document.createElement("canvas");
      let size = 1400;
      let src = "";
      for (let attempt = 0; attempt < 8; attempt++) {
        const scale = Math.min(1, size / Math.max(bitmap.width, bitmap.height));
        canvas.width = Math.max(1, Math.round(bitmap.width * scale));
        canvas.height = Math.max(1, Math.round(bitmap.height * scale));
        canvas.getContext("2d").drawImage(bitmap, 0, 0, canvas.width, canvas.height);
        src = canvas.toDataURL("image/webp", Math.max(.58, .82 - attempt * .04));
        if (src.length <= MAX_PHOTO_LENGTH) break;
        size *= .8;
      }
      if (src.length > MAX_PHOTO_LENGTH) throw new Error("That photo is still too large. Choose a smaller image.");
      return { src, alt: "" };
    } finally { if (bitmap) bitmap.close(); }
  }

  async function uploadPhoto(file, alt = "") {
    if (!file || !editorContext || editorContext.saving) return;
    const context = editorContext;
    const generation = ++context.photoGeneration;
    context.photoBusy = true;
    context.dirty = true;
    updateEditorAvailability();
    message("photo-feedback", "Preparing photo…");
    try {
      const photo = await preparePhoto(file);
      if (editorContext !== context || generation !== context.photoGeneration) return;
      context.photo = { ...photo, alt };
      context.photoTile.show(context.photo);
      message("editor-error", "");
      message("photo-feedback", "Photo ready. Save changes to add it to the shared recipe.");
    } catch (error) {
      if (editorContext === context && generation === context.photoGeneration) {
        message("editor-error", error.message || "That photo couldn’t be opened. Try another JPEG, PNG or WebP image.");
        message("photo-feedback", context.photo ? "Current photo kept." : "No photo selected.");
      }
    } finally {
      if (editorContext === context && generation === context.photoGeneration) {
        context.photoBusy = false;
        updateEditorAvailability();
      }
    }
  }

  function populateEditor(recipe) {
    editorContext.photoTile?.stop();
    const name = editorContext.section;
    setCardColor($("editor"), recipe.cardColor);
    editorContext.photoGeneration++;
    editorContext.photoBusy = false;
    editorContext.photo = recipe.photo;
    $("editor-fields").replaceChildren();
    if (name === "details") {
      detailsFields(recipe);
      editorContext.initialDetails = M.normalizeSection("details", editorValue());
    }
    if (name === "ingredients") {
      const groups = el("div");
      groups.id = "ingredient-editors";
      $("editor-fields").append(groups);
      if (recipe.ingredients.length) recipe.ingredients.forEach(addIngredientEditor);
      else addIngredientEditor();
      const add = el("button", "secondary-button", "+ Add ingredient group");
      add.type = "button";
      add.addEventListener("click", () => { addIngredientEditor(); editorContext.dirty = true; groups.lastElementChild.querySelector("input").focus(); });
      $("editor-fields").append(add);
    }
    if (name === "steps") {
      const steps = el("div");
      steps.id = "step-editors";
      $("editor-fields").append(steps);
      if (recipe.steps.length) recipe.steps.forEach(addStepEditor);
      else addStepEditor();
      const add = el("button", "secondary-button", "+ Add step");
      add.type = "button";
      add.addEventListener("click", () => { addStepEditor(); editorContext.dirty = true; steps.lastElementChild.querySelector(".step-input").focus(); });
      $("editor-fields").append(add);
    }
    if (name === "notes") {
      const notes = field("Notes", "textarea", recipe.notes, "Add tips, substitutions or things you’d do differently next time.");
      notes.input.id = "edit-notes";
      notes.input.rows = 3;
      $("editor-fields").append(notes.label);
    }
    RecipeFields.fitTextareas($("editor-fields"));
  }

  function openEditor(id, name, focusPhoto = false) {
    const recipe = recipes().find(item => item.id === id);
    if (!recipe || !canEdit()) { toast("Connect to the internet to edit the shared cookbook."); return; }
    editorContext = {
      id, section: name, originalSection: sharedSection(id, name), originalRecipe: storedRecipe(id),
      dirty: false, photo: recipe.photo, photoGeneration: 0,
      photoBusy: false, saving: false, conflict: false, reviewedSection: null
    };
    $("editor-title").textContent = "Edit " + SECTION_NAMES[name].toLowerCase();
    $("editor").dataset.section = name;
    message("editor-error", "");
    $("editor-conflict").hidden = true;
    populateEditor(recipe);
    updateEditorAvailability();
    const state = { ...history.state, cookbookEditor: { id, section: name } };
    if (history.state?.cookbookEditor) history.replaceState(state, "");
    else history.pushState(state, "");
    $("editor").showModal();
    RecipeFields.fitTextareas($("editor"));
    $("editor").querySelector(".sheet-body").scrollTop = 0;
    if (focusPhoto) $("edit-photo-file").focus();
  }

  function storedRecipe(id) {
    const raw = sharedRecipes.find(item => item.id === id);
    return M.normalizeCatalogue({ schemaVersion: 1, recipes: [raw] }, { shared: true }).recipes[0];
  }

  // Compare the exact stored section, including tag order from older clients.
  function sharedSection(id, name) {
    return M.getSection(sharedRecipes.find(recipe => recipe.id === id), name);
  }

  function sectionPreview(name, value) {
    if (name === "notes") return value || "No notes.";
    if (name === "steps") {
      const preview = document.createDocumentFragment();
      value.forEach((step, index) => preview.append((index ? "\n\n" : "") + (index + 1) + ". ", stepCopy(step)));
      return preview;
    }
    if (name === "ingredients") return value.map(group => [group.title, ...group.items.map(text => "• " + text)].filter(Boolean).join("\n")).join("\n\n");
    return [value.title, "Serves: " + (value.servings || "Not specified"), "Total time: " + (value.totalTime || "Not specified"), "Tags: " + (value.tags.join(", ") || "None"), "Card colour: " + (M.CARD_COLORS[value.cardColor] || "None"), value.excludeFromMealPlans ? "Excluded from meal plans" : "Included in meal plans", value.photo ? "Photo: " + (value.photo.alt || "Attached") : "No photo."].join("\n");
  }

  function showConflict(context, latest) {
    if (latest) acceptCatalogue(latest);
    const current = catalogue.recipes.find(recipe => recipe.id === context.id);
    if (!current) {
      message("editor-error", "This recipe is no longer available online. Your draft is still here to copy.");
      return;
    }
    context.conflict = true;
    context.reviewedSection = M.getSection(current, context.section);
    context.reviewedBase = sharedSection(context.id, context.section);
    context.reviewedRecipe = storedRecipe(context.id);
    $("conflict-latest").replaceChildren(sectionPreview(context.section, context.reviewedSection));
    const photo = context.section === "details" && context.reviewedSection.photo;
    $("conflict-photo").hidden = !photo;
    if (photo) { $("conflict-photo").src = photo.src; $("conflict-photo").alt = photo.alt || "Latest recipe photo"; }
    else $("conflict-photo").removeAttribute("src");
    $("editor-conflict").hidden = false;
    message("editor-error", "");
    $("editor-conflict").scrollIntoView({ block: "nearest" });
  }

  function editorValue() {
    if (editorContext.section === "details") {
      return {
        title: $("edit-title").value,
        ...editorContext.readMetadata(),
        cardColor: $("editor-form").elements.cardColor.value,
        photo: editorContext.photo ? { ...editorContext.photo } : null
      };
    }
    if (editorContext.section === "ingredients") return [...document.querySelectorAll(".ingredient-editor")].map(group => ({ title: group.querySelector(".group-title").value, items: group.querySelector(".group-items").value.split(/\r?\n/).map(value => value.trim()).filter(Boolean) }));
    if (editorContext.section === "steps") return RecipeFields.readSteps($("step-editors"));
    return $("edit-notes").value;
  }

  async function closeEditor(discard = false) {
    const context = editorContext;
    if (!context || context.saving) return;
    if (!discard && context.dirty) {
      const section = SECTION_NAMES[context.section].toLowerCase();
      if (!(await confirmDiscard("Your edits to the " + section + " will be lost."))) return;
    }
    if (editorContext !== context || context.saving) return;
    context.photoTile?.stop();
    editorContext = null;
    $("editor").close();
    if (history.state?.cookbookEditor) history.back();
  }

  window.addEventListener("popstate", event => {
    const aiRecipe = event.state?.cookbookAIRecipe;
    if (aiRecipe && aiRecipe === activeId()) {
      if (!$("ai-edit-dialog").open) editRecipeWithAI(aiRecipe);
      return;
    }
    if ($("ai-edit-dialog").open && !editorContext && !$("create-dialog").open) {
      if ($("ai-edit-close").disabled) history.pushState({ ...event.state, cookbookAIRecipe: activeId() }, "");
      else $("ai-edit-close").click();
      return;
    }
    const entry = event.state?.cookbookEditor;
    if (entry) {
      if (!editorContext && entry.id === activeId() && canEdit() && Object.hasOwn(SECTION_NAMES, entry.section)) {
        openEditor(entry.id, entry.section);
      }
      return;
    }
    if (!editorContext || activeId() !== editorContext.id) return;
    const discard = $("discard-dialog");
    const aiOpen = $("ai-edit-dialog").open;
    if (discard.open || aiOpen || editorContext.dirty || editorContext.saving) {
      // Keep this history entry while a nested dialog or an unsaved edit is still on screen.
      history.pushState({ ...event.state, cookbookEditor: { id: editorContext.id, section: editorContext.section } }, "");
    }
    if (discard.open) discard.close("keep");
    else if (aiOpen) $("ai-edit-close").click();
    else closeEditor();
  });

  function setMenuBusy(value) {
    menuBusy = value;
    for (const id of ["export-recipes", "import-recipes", "close-menu", "menu-blank", "menu-ai-recipe", "menu-staples", "menu-cooking-log"]) $(id).disabled = value;
    for (const button of $("options-dialog").querySelectorAll(".layout-options button")) button.disabled = value;
    $("options-dialog").setAttribute("aria-busy", String(value));
    shoppingUI?.refresh();
  }

  function validatePhotoSize(recipe) {
    if (recipe.photo && recipe.photo.src.length > MAX_PHOTO_LENGTH) throw new Error("Choose a smaller photo.");
  }

  function download(content, filename) {
    const url = URL.createObjectURL(new Blob([content], { type: "application/json" }));
    const link = el("a");
    link.href = url;
    link.download = filename;
    document.body.append(link);
    link.click();
    link.remove();
    setTimeout(() => URL.revokeObjectURL(url), 30000);
  }

  document.querySelector(".skip-link").addEventListener("click", event => { event.preventDefault(); $("main").focus(); });
  library = recipeBrowser($("library-tools"), $("recipe-list"), $("empty-state"));
  $("retry-load").addEventListener("click", refreshCatalogue);
  $("add-recipe").addEventListener("click", event => createUI?.open(event.currentTarget));
  for (const [id, layout] of [["menu-blank", "form"], ["menu-ai-recipe", "paste"]]) {
    $(id).addEventListener("click", () => {
      $("options-dialog").close();
      createUI.open($("open-menu"), layout);
    });
  }

  const cookbookLog = $("cookbook-log");
  let newestCookFirst = true;
  function renderCookbookLog() {
    const entries = catalogue.recipes.flatMap(recipe => (recipe.cookedDates || []).map(day => ({ day, title: recipe.title })));
    entries.sort((a, b) => (newestCookFirst ? b.day.localeCompare(a.day) : a.day.localeCompare(b.day)) || a.title.localeCompare(b.title));
    const order = $("cookbook-log-order");
    order.hidden = entries.length < 2 || entries[0].day === entries.at(-1).day;
    order.textContent = newestCookFirst ? "Newest first ↓" : "Oldest first ↑";
    order.setAttribute("aria-label", newestCookFirst ? "Newest first. Show oldest first" : "Oldest first. Show newest first");
    $("cookbook-log-entries").replaceChildren(...entries.map(({ day, title }) => {
      const row = el("li");
      row.append(el("span", "", title), cookingLogDate(day));
      return row;
    }));
    const empty = $("cookbook-log-empty");
    empty.hidden = !!entries.length;
    empty.textContent = loaded ? "No cooks recorded yet. Tap “Log a meal” on a recipe to add it here." :
      loadFailed ? "The cooking log couldn’t load. Check your connection and try again." : "Loading cooking log…";
  }
  function openCookbookLog() {
    $("options-dialog").close();
    newestCookFirst = true;
    renderCookbookLog();
    if (!history.state?.cookbookLog) history.pushState({ ...history.state, cookbookLog: true }, "");
    cookbookLog.showModal();
  }
  function closeCookbookLog() {
    if (history.state?.cookbookLog) history.back();
    else cookbookLog.close();
  }
  $("menu-cooking-log").addEventListener("click", openCookbookLog);
  $("cookbook-log-order").addEventListener("click", () => {
    newestCookFirst = !newestCookFirst;
    renderCookbookLog();
  });
  $("close-cookbook-log").addEventListener("click", closeCookbookLog);
  cookbookLog.addEventListener("cancel", event => { event.preventDefault(); closeCookbookLog(); });
  cookbookLog.addEventListener("close", () => $("open-menu").focus({ preventScroll: true }));
  window.addEventListener("popstate", event => {
    if (event.state?.cookbookLog && !cookbookLog.open) openCookbookLog();
    else if (!event.state?.cookbookLog && cookbookLog.open) cookbookLog.close();
  });
  if (history.state?.cookbookLog) openCookbookLog();

  const staplesDialog = $("staples-dialog");
  function storedStaples() {
    const names = JSON.parse(localStorage.getItem(STAPLES_KEY) || "[]");
    if (!Array.isArray(names) || !names.every(name => typeof name === "string")) throw new Error("Invalid staples");
    return names;
  }
  function getStaples() {
    try { return storedStaples(); }
    catch { return []; }
  }
  function renderStaples() {
    const list = $("staples-list");
    list.replaceChildren();
    for (const name of getStaples()) {
      const li = el("li","meal-exception");
      const remove = el("button","meal-action meal-ghost","Remove");
      remove.type = "button";
      remove.setAttribute("aria-label","Remove " + name);
      remove.addEventListener("click",() => {
        const position = Array.from(list.children).indexOf(li);
        if (saveStaple(name,false)) {
          const next = list.children[position] || list.lastElementChild;
          (next?.querySelector("button") || $("staples-title")).focus({preventScroll:true});
        }
      });
      li.append(el("span","",name),remove);
      list.append(li);
    }
  }
  function saveStaple(name,add) {
    const key = RecipeShopping.stapleKey(name);
    const feedback = $("staples-feedback");
    if (!key) { feedback.textContent = "Enter an ingredient name."; return false; }
    if (add && RecipeShopping.isTapWater(name)) { feedback.textContent = "Tap water is already assumed."; return false; }
    try {
      const names = storedStaples();
      const same = entry => RecipeShopping.stapleKey(entry) === key;
      if (add && names.some(same)) { feedback.textContent = name + " is already a staple."; return false; }
      localStorage.setItem(STAPLES_KEY,JSON.stringify(add ? [...names,name] : names.filter(entry => entry !== name)));
      renderStaples();
      shoppingUI?.refresh();
      feedback.textContent = name + (add ? " added." : " removed.");
      return true;
    } catch {
      feedback.textContent = "Couldn’t save your staples on this device.";
      return false;
    }
  }
  function openStaples() {
    $("options-dialog").close();
    $("staple-name").value = "";
    $("staples-feedback").textContent = "";
    renderStaples();
    if (!history.state?.cookbookStaples) history.pushState({ ...history.state, cookbookStaples:true },"");
    staplesDialog.showModal();
  }
  $("menu-staples").addEventListener("click",openStaples);
  $("meal-edit-staples").addEventListener("click",openStaples);
  if (history.state?.cookbookStaples) openStaples();
  function closeStaples() {
    if (history.state?.cookbookStaples) history.back();
    else staplesDialog.close();
  }
  $("close-staples").addEventListener("click",closeStaples);
  staplesDialog.addEventListener("cancel",event => { event.preventDefault(); closeStaples(); });
  staplesDialog.addEventListener("close",() => {
    const fromPantry = $("shopping-dialog").open && !$("meal-entry").hidden;
    if (!fromPantry || document.activeElement === document.body) {
      $(fromPantry ? "meal-edit-staples" : "open-menu").focus({preventScroll:true});
    }
  });
  window.addEventListener("popstate",event => {
    if (event.state?.cookbookStaples && !staplesDialog.open) openStaples();
    else if (!event.state?.cookbookStaples && staplesDialog.open) staplesDialog.close();
  });
  window.addEventListener("storage",event => {
    if (event.key !== STAPLES_KEY && event.key !== null) return;
    if (staplesDialog.open) renderStaples();
    shoppingUI?.refresh();
  });
  $("staples-form").addEventListener("submit",event => {
    event.preventDefault();
    const input = $("staple-name");
    if (saveStaple(input.value.trim(),true)) input.value = "";
    input.focus();
  });
  $("open-menu").addEventListener("click", () => { message("menu-message", ""); $("options-dialog").showModal(); });
  $("show-recipe-info").addEventListener("click", () => $("recipe-info").showModal());
  if (!navigator.share) {
    $("share-recipe").title = "Copy recipe link";
    $("share-recipe").setAttribute("aria-label", "Copy recipe link");
  }
  $("share-recipe").addEventListener("click", async () => {
    const recipe = currentRecipe();
    if (!recipe) return;
    const url = new URL(location.href);
    url.search = "";
    try {
      if (navigator.share) await navigator.share({ title: recipe.title, url: url.href });
      else {
        await navigator.clipboard.writeText(url.href);
        toast("Recipe link copied");
      }
    } catch (error) {
      if (error.name !== "AbortError") window.prompt("Copy recipe link", url.href);
    }
  });
  $("close-menu").addEventListener("click", () => $("options-dialog").close());
  $("options-dialog").addEventListener("click", event => {
    if (menuBusy || event.target !== event.currentTarget) return;
    const bounds = event.currentTarget.getBoundingClientRect();
    if (event.clientX > bounds.right || event.clientX < bounds.left) event.currentTarget.close();
  });
  function loadEditAI() {
    return import("./edit-ai.mjs?v=prompt-headings");
  }
  function recipeDraftForAI(original, context) {
    if (!context?.dirty) return original;
    const value = M.normalizeSection(context.section, editorValue());
    if (context.section !== "details") return { ...original, [context.section]: value };

    // Legacy servings and tags can display differently in the form. Include only what the cook changed.
    validatePhotoSize(value);
    const draft = { ...original };
    for (const key of new Set([...Object.keys(context.initialDetails), ...Object.keys(value)])) {
      if (JSON.stringify(value[key]) !== JSON.stringify(context.initialDetails[key])) draft[key] = value[key];
    }
    return draft;
  }
  async function editRecipeWithAI(id, context = null) {
    try {
      const { openEditAI } = await loadEditAI();
      if (activeId() !== id || !canEdit() || editorContext !== context || $("ai-edit-dialog").open) return;
      if (context) {
        if ($("discard-dialog").open || $("editor-edit-ai").disabled || !$("editor-form").reportValidity()) return;
      } else if (document.querySelector("dialog[open]")) return;

      const original = context?.originalRecipe ?? storedRecipe(id);
      const draft = recipeDraftForAI(original, context);
      openEditAI({ original, draft, model: M, apiRequest, acceptCatalogue,
        returnLabel: context ? "Return to " + SECTION_NAMES[context.section].toLowerCase() + " editor" : "Return to recipe",
        storedPhoto: photo => RecipeCreateSave.storedPhoto(photo, API_BASE),
        onSaved() {
          if (context) closeEditor(true);
          toast("Recipe changes saved");
        }
      });
      if (context) return;
      if (history.state?.cookbookAIRecipe !== id) history.pushState({ ...history.state, cookbookAIRecipe: id }, "");
      $("ai-edit-dialog").addEventListener("close", () => {
        if (history.state?.cookbookAIRecipe === id) history.back();
        if (activeId() === id) $("recipe-edit-ai")?.focus({ preventScroll: true });
      }, { once: true });
    } catch (error) {
      const reason = error.message || "Couldn’t open the AI editor. Try again.";
      if (context && editorContext === context) message("editor-error", reason);
      else if (activeId() === id) toast(reason);
    }
  }
  $("editor-edit-ai").addEventListener("click", () => {
    if (editorContext) editRecipeWithAI(editorContext.id, editorContext);
  });
  $("delete-recipe").addEventListener("click", async () => {
    const recipe = currentRecipe();
    if (!recipe || $("delete-recipe").disabled) return;
    try {
      const deleted = await deleteRecipes([recipe.id], () => {
        if (activeId() !== recipe.id) throw new Error("Reopen the recipe to delete it.");
        deletingRecipeId = recipe.id;
        updateEditorAvailability();
      });
      if (deleted && activeId() === recipe.id) {
        history.replaceState(null, "", location.pathname + location.search);
        render();
        $("main").focus({ preventScroll: true });
      }
    } catch (error) {
      toast(error.message);
    } finally {
      deletingRecipeId = null;
      updateEditorAvailability();
    }
  });
  $("close-editor").addEventListener("click", () => closeEditor());
  $("editor").addEventListener("cancel", event => { event.preventDefault(); closeEditor(); });
  $("editor-form").addEventListener("input", () => { if (editorContext) editorContext.dirty = true; });
  $("editor-form").addEventListener("submit", async event => {
    event.preventDefault();
    const context = editorContext;
    if (!context || context.photoBusy || context.generatingPhoto || context.saving || context.conflict) return;
    if (!canEdit()) { message("editor-error", "Connect to the internet to save changes online."); return; }
    try {
      const value = M.normalizeSection(context.section, editorValue());
      if (context.section === "details") validatePhotoSize(value);
      context.saving = true;
      updateEditorAvailability();
      message("editor-error", "");
      const current = catalogue.recipes.find(recipe => recipe.id === context.id);
      const next = await apiRequest("/api/recipes/" + encodeURIComponent(context.id) + "/sections/" + context.section, {
        method: "PATCH",
        body: JSON.stringify({ base: context.originalSection, value: context.section === "details"
          ? M.forSharedApi({ ...value, createdAt: current?.createdAt, cookedDates: current?.cookedDates })
          : M.sharedSection(context.section, value) })
      });
      acceptCatalogue(next);
      context.saving = false;
      if (editorContext !== context) return;
      if (context.section === "details") RecipeFields.rememberTags(context.originalSection.tags, value.tags);
      cookingTicks.delete(context.id + ":" + context.section);
      closeEditor(true);
      render();
      toast("Changes saved");
    } catch (error) {
      if (editorContext === context) {
        if (error.status === 409 && error.catalogue) {
          try { showConflict(context, error.catalogue); }
          catch { message("editor-error", "This section changed online. Your draft is still here. Try saving again to load the latest version."); }
        } else message("editor-error", error.message);
        if (!$("editor-error").hidden) $("editor-error").focus();
      }
    } finally {
      context.saving = false;
      if (editorContext === context) updateEditorAvailability();
    }
  });
  $("reload-latest-section").addEventListener("click", async () => {
    const context = editorContext;
    if (!context?.conflict || context.saving) return;
    if (context.dirty && !(await confirmDiscard("The latest saved version will replace your edits to this section.", "Load latest version?", "Load latest"))) return;
    if (context !== editorContext || !context.conflict) return;
    const recipe = context.section === "details" ? context.reviewedSection
      : { cardColor: recipes().find(item => item.id === context.id)?.cardColor, [context.section]: context.reviewedSection };
    context.originalSection = context.reviewedBase;
    context.originalRecipe = context.reviewedRecipe;
    context.conflict = false;
    context.dirty = false;
    populateEditor(recipe);
    $("editor-conflict").hidden = true;
    message("editor-error", "");
    updateEditorAvailability();
  });
  $("keep-draft").addEventListener("click", () => {
    const context = editorContext;
    if (!context?.conflict || context.saving) return;
    // An explicit review accepts the shown base, but does not publish the draft.
    context.originalSection = context.reviewedBase;
    context.originalRecipe = context.reviewedRecipe;
    if (context.section === "details") context.initialDetails = context.reviewedSection;
    context.conflict = false;
    $("editor-conflict").hidden = true;
    message("editor-error", "Your draft is still below. Review your changes, then Save changes to update the online section.");
    updateEditorAvailability();
  });
  $("export-recipes").addEventListener("click", async () => {
    if (menuBusy) return;
    setMenuBusy(true);
    message("menu-message", "Loading the latest online recipes…");
    try {
      acceptCatalogue(await apiRequest("/api/recipes"));
      download(JSON.stringify({ schemaVersion: 1, recipes: recipes() }, null, 2) + "\n", "kins-cookbook-" + new Date().toISOString().slice(0, 10) + ".json");
      $("options-dialog").close();
      toast("Latest online recipes exported");
    } catch (error) { message("menu-message", error.message); }
    finally { setMenuBusy(false); }
  });
  $("export-recovery").addEventListener("click", () => {
    if (legacyRecovery) download(JSON.stringify(legacyRecovery, null, 2), "kins-cookbook-previous-device-data.json");
  });
  $("import-recipes").addEventListener("click", () => { if (!menuBusy) $("import-file").click(); });
  $("import-file").addEventListener("change", async event => {
    const file = event.target.files[0];
    if (!file || menuBusy) return;
    setMenuBusy(true);
    message("menu-message", "Reading recipe file…");
    try {
      if (file.size > 8000000) throw new Error("Choose a recipe file smaller than 8 MB.");
      const incoming = M.normalizeCatalogue(JSON.parse(await file.text()));
      if (!incoming.recipes.length) throw new Error("This file has no recipes to import.");
      incoming.recipes.forEach(validatePhotoSize);
      acceptCatalogue(await apiRequest("/api/recipes"));
      const baseRevision = catalogue.revision;
      const existing = new Map(catalogue.recipes.map(recipe => [recipe.id, recipe]));
      const replacements = incoming.recipes.filter(recipe => existing.has(recipe.id)).length;
      const prompt = `Import ${incoming.recipes.length} recipe${incoming.recipes.length === 1 ? "" : "s"} into the shared cookbook?` + (replacements ? ` This updates ${replacements} existing recipe${replacements === 1 ? "" : "s"} for everyone.` : " They will be available to everyone with the link.");
      if (!confirm(prompt)) { message("menu-message", ""); return; }
      message("menu-message", "Saving recipes online…");
      const importedAt = new Date().toISOString();
      const recipesForApi = incoming.recipes.map(recipe => {
        const previous = existing.get(recipe.id);
        const createdAt = previous?.createdAt || recipe.createdAt || (previous ? undefined : importedAt);
        return M.forSharedApi({ ...recipe, createdAt, cookedDates: [...(previous?.cookedDates || []), ...(recipe.cookedDates || [])] });
      });
      acceptCatalogue(await apiRequest("/api/recipes/import", {
        method: "POST",
        body: JSON.stringify({ baseRevision, ...incoming, recipes: recipesForApi })
      }));
      cookingTicks.clear();
      $("options-dialog").close();
      render();
      toast("Recipes saved online for everyone");
    } catch (error) {
      if (error.status === 409) {
        if (error.catalogue) { try { acceptCatalogue(error.catalogue); } catch { /* Retain the previous valid view. */ } }
        message("menu-message", "The cookbook changed during the import. Choose the file again to review the latest versions before saving.");
      } else message("menu-message", error.message);
    } finally {
      event.target.value = "";
      setMenuBusy(false);
    }
  });
  $("options-dialog").addEventListener("cancel", event => { if (menuBusy) event.preventDefault(); });
  $("recipe-list").addEventListener("click", event => {
    const card = event.target.closest("a.recipe-card");
    if (!card || event.defaultPrevented || event.button !== 0 || event.metaKey || event.ctrlKey || event.shiftKey || event.altKey) return;
    sourceCard = card;
    libraryScroll = window.scrollY;
  });

  window.addEventListener("hashchange", event => {
    const entering = Boolean(activeId());
    const card = sourceCard;
    const fromCard = card?.isConnected && !card.hidden && card.href === (entering ? event.newURL : event.oldURL);
    const root = document.documentElement;
    function showRoute() {
      if (location.href !== event.newURL) return;
      render();
      window.scrollTo(0, !entering && fromCard ? libraryScroll : 0);
      if (!entering && fromCard) {
        const bounds = card.getBoundingClientRect();
        if (bounds.bottom <= 0 || bounds.top >= innerHeight) card.scrollIntoView({ block: "nearest" });
        card.focus({ preventScroll: true });
      } else $("main").focus({ preventScroll: true });
      if (!entering) void refreshCatalogue();
    }

    // Superseded captures must never repaint or clean up a newer route.
    cardTransition?.skipTransition();
    cardTransition = null;
    $("recipe-list").querySelector(".motion-source")?.classList.remove("motion-source");
    delete root.dataset.cardMotion;
    root.style.removeProperty("--motion-surface");
    if (!fromCard || $("home-view").hidden === entering || !document.startViewTransition ||
        !matchMedia("(prefers-reduced-motion: no-preference)").matches || document.querySelector("dialog[open]")) {
      showRoute();
      return;
    }

    // Only the tapped card and the viewport share this name. The remaining list
    // stays in its own snapshot behind the changing surface.
    if (entering) window.scrollTo(0, libraryScroll);
    root.dataset.cardMotion = entering ? "open" : "return";
    root.style.setProperty("--motion-surface", getComputedStyle(card).backgroundColor);
    card.classList.add("motion-source");
    const transition = document.startViewTransition(showRoute);
    cardTransition = transition;
    transition.finished.finally(() => {
      if (cardTransition !== transition) return;
      cardTransition = null;
      card.classList.remove("motion-source");
      delete root.dataset.cardMotion;
      root.style.removeProperty("--motion-surface");
    });
  });
  window.addEventListener("beforeunload", event => {
    if (editorContext?.dirty || editorContext?.saving || ($("ai-edit-dialog").open && $("ai-edit-prompt").textContent.trim()) || menuBusy) { event.preventDefault(); event.returnValue = ""; }
  });
  window.addEventListener("online", () => {
    for (const img of $("recipe-list").querySelectorAll("img")) {
      if (img.complete && !img.naturalWidth) img.src = img.getAttribute("src");
    }
    void refreshCatalogue();
  });
  window.addEventListener("offline", () => {
    loadFailed = true;
    message("connection-status", "You’re offline. Reconnect to load the cookbook and save changes.");
    $("retry-load").hidden = false;
    updateEditorAvailability();
  });
  document.addEventListener("visibilitychange", () => { if (!document.hidden) void refreshCatalogue(); });
  setInterval(() => { if (!document.hidden && navigator.onLine) void refreshCatalogue(); }, 30000);

  shoppingUI = window.RecipeShoppingUI?.init({ confirmDiscard, deleteRecipes, canEdit, getStaples, getRecipes: recipes, isReady: () => loaded && !menuBusy, recipeThumbnail, recipeMetadata });
  if (shoppingUI) window.RecipeHomeSelection?.init(shoppingUI);
  createUI = window.RecipeCreateUI?.create({
    confirmDiscard,
    loadEditAI,
    openPlanner: trigger => shoppingUI.openPlanner(trigger),
    openShopping: trigger => shoppingUI.open(trigger),
    preparePhoto,
    getRecipes: () => catalogue.recipes,
    cardColorField,
    setCardColor,
    saveRecipe: window.RecipeCreateSave.create({ model: M, apiRequest, onlineCatalogue, acceptCatalogue, apiBase: API_BASE }),
    onSaved: recipe => {
      RecipeFields.rememberTags([], recipe.tags);
      $("search").value = "";
      library.clearFilters();
      location.hash = "#recipe/" + encodeURIComponent(recipe.id);
      render();
      toast("Recipe added");
    }
  });
  const themeObserver = new MutationObserver(syncStatusBarColor);
  themeObserver.observe($("library-tools"), { attributeFilter: ["hidden"] });
  themeObserver.observe(staplesDialog, { attributeFilter: ["open"] });
  themeObserver.observe($("options-dialog"), { attributeFilter: ["open"] });
  themeObserver.observe(document.documentElement, { attributeFilter: ["data-card-color"] });
  for (const sheet of document.querySelectorAll(".recipe-sheet")) {
    themeObserver.observe(sheet, { attributeFilter: ["open", "data-layout", "data-card-color"] });
  }
  syncStatusBarColor();
  discoverPreviousDeviceData();
  render();
  void refreshCatalogue();
  if ("serviceWorker" in navigator) navigator.serviceWorker.register("./sw.js", { updateViaCache: "none" }).catch(() => { /* The online app still works without a cached shell. */ });
})();
