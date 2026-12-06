(function () {
  "use strict";

  const M = window.RecipeModel;
  const $ = id => document.getElementById(id);
  const KEYS = { edits: "family-table.edits.v1", catalogue: "family-table.catalogue.v1" };
  const SECTION_NAMES = { details: "Recipe details", ingredients: "Ingredients", steps: "Steps", notes: "Notes" };
  let catalogue = { schemaVersion: 1, recipes: [] };
  let state = M.emptyState();
  let loaded = false;
  let loadFailed = false;
  let refreshing = false;
  let lastRefresh = 0;
  let unreadableEdits = null;
  let editorContext = null;
  let deferredStorageSync = false;
  let toastTimer;
  const sectionStates = new Map();
  const cookingTicks = new Map();

  function el(tag, className, text) {
    const node = document.createElement(tag);
    if (className) node.className = className;
    if (text !== undefined) node.textContent = text;
    return node;
  }

  function icon(name) {
    const drawings = {
      chevron: '<path d="m6 9 6 6 6-6"/>',
      right: '<path d="m9 5 7 7-7 7"/>',
      back: '<path d="m10 5-7 7 7 7M3 12h18"/>',
      edit: '<path d="m16 3 5 5-12 12-6 1 1-6ZM13 6l5 5"/>',
      sprig: '<path d="M12 22V10M12 16C5 16 3 12 3 7c6 0 9 3 9 9ZM12 11c0-6 3-9 9-9 0 6-3 9-9 9"/>'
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

  function toast(text) {
    clearTimeout(toastTimer);
    message("toast", text);
    toastTimer = setTimeout(() => message("toast", ""), 4200);
  }

  function recipes() {
    return M.mergeRecipes(catalogue, state).sort((a, b) => a.title.localeCompare(b.title, "en"));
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

  function initialiseStorage() {
    try {
      const raw = localStorage.getItem(KEYS.edits);
      try { state = M.normalizeState(raw ? JSON.parse(raw) : null); }
      catch {
        unreadableEdits = raw;
        message("storage-status", "Your saved edits couldn’t be read. They’ve been kept, and you can download them from Recipe options. Saving is paused to protect them.");
        $("export-recovery").hidden = false;
      }
      const cached = localStorage.getItem(KEYS.catalogue);
      if (cached) {
        try { catalogue = M.normalizeCatalogue(JSON.parse(cached)); loaded = true; }
        catch { /* A fresh, validated download can replace only the recipe cache. */ }
      }
    } catch {
      message("storage-status", "This browser is blocking saved data. You can read recipes, but changes may not save.");
    }
  }

  function latestSavedState() {
    let raw;
    try { raw = localStorage.getItem(KEYS.edits); }
    catch { throw new Error("Saved data couldn’t be read on this device. Keep this editor open and try again when browser storage is available."); }
    let latest;
    try { latest = M.normalizeState(raw === null ? null : JSON.parse(raw)); }
    catch {
      unreadableEdits = raw;
      $("export-recovery").hidden = false;
      message("storage-status", "Your saved edits couldn’t be read. They’ve been kept, and you can download them from Recipe options. Saving is paused to protect them.");
      throw new Error("Saving is paused because the saved edits could not be read. Your draft is still here. Download the saved data from Recipe options so it can be recovered.");
    }
    unreadableEdits = null;
    $("export-recovery").hidden = true;
    return latest;
  }

  function syncSavedState() {
    try {
      const latest = latestSavedState();
      const before = recipes();
      state = latest;
      clearChangedTicks(before, recipes());
      message("storage-status", "");
      render();
    } catch (error) { message("storage-status", error.message); }
  }

  function checkEditorVersion(latest) {
    const latestRecipe = M.mergeRecipes(catalogue, latest).find(recipe => recipe.id === editorContext.id);
    const latestSection = latestRecipe ? M.getSection(latestRecipe, editorContext.section) : null;
    if (JSON.stringify(latestSection) !== JSON.stringify(editorContext.originalSection)) {
      throw new Error("This section changed in another tab, so it hasn’t been overwritten. Your draft is still here. Copy any changes you want to keep, then Cancel and reopen this section to review the latest version.");
    }
  }

  function persist(change) {
    // Apply edits to the latest saved cookbook, including other tabs' changes.
    // Neither the on-screen state nor earlier stored data changes if this fails.
    const latest = latestSavedState();
    const next = change(latest);
    const before = recipes();
    try { localStorage.setItem(KEYS.edits, JSON.stringify(next)); }
    catch { throw new Error("Your changes couldn’t be saved on this device. Storage may be full or blocked. Your earlier saved version is safe; keep this editor open and try again."); }
    state = next;
    clearChangedTicks(before, recipes());
    message("storage-status", "");
  }

  async function refreshCatalogue() {
    if (refreshing || document.hidden || editorContext) return;
    refreshing = true;
    lastRefresh = Date.now();
    const controller = new AbortController();
    const timer = setTimeout(() => controller.abort(), 10000);
    try {
      const response = await fetch("./recipes.json", { cache: "no-cache", signal: controller.signal });
      if (!response.ok) throw new Error("Recipes could not be loaded.");
      const next = M.normalizeCatalogue(await response.json());
      // Do not change the source underneath an editor opened during the fetch.
      if (editorContext) return;
      const changed = JSON.stringify(next) !== JSON.stringify(catalogue);
      const before = recipes();
      catalogue = next;
      clearChangedTicks(before, recipes());
      loaded = true;
      loadFailed = false;
      try { localStorage.setItem(KEYS.catalogue, JSON.stringify(next)); } catch { /* This optional cache is separate from saved edits. */ }
      const fromCache = response.headers.get("X-Family-Table-Cache") === "1";
      message("connection-status", fromCache ? "Showing saved recipes. We’ll check for updates when you’re back online." : "");
      $("retry-load").hidden = true;
      if (changed || !$("recipe-list").childElementCount) render();
    } catch {
      loadFailed = true;
      message("connection-status", loaded ? "Couldn’t check for updates. Your saved recipes and edits are still here." : "Couldn’t load the recipe collection. Check your connection and try again.");
      $("retry-load").hidden = false;
      render();
    } finally {
      clearTimeout(timer);
      refreshing = false;
    }
  }

  function renderHome() {
    const all = recipes();
    const query = $("search").value;
    const matches = M.filterRecipes(all, query);
    $("clear-search").hidden = !query;
    $("recipe-count").textContent = !loaded && !all.length ? (loadFailed ? "Unavailable" : "Loading…") : query.trim() ? `${matches.length} of ${all.length}` : `${all.length} recipe${all.length === 1 ? "" : "s"}`;
    $("recipe-list").replaceChildren(...matches.map(recipe => {
      const link = el("a", "recipe-card");
      link.href = "#recipe/" + encodeURIComponent(recipe.id);
      const thumbnail = el("span", "card-image");
      thumbnail.setAttribute("aria-hidden", "true");
      thumbnail.append(icon("sprig"));
      if (recipe.photo) {
        const img = new Image();
        img.alt = "";
        img.loading = "lazy";
        img.addEventListener("load", () => thumbnail.replaceChildren(img), { once: true });
        img.src = recipe.photo.src;
      }
      const copy = el("div", "card-copy");
      const meta = el("div", "card-meta");
      if (recipe.servings) meta.append(el("span", "", "Serves " + recipe.servings));
      for (const tag of recipe.tags.slice(0, 2)) meta.append(el("span", "", tag));
      copy.append(el("h3", "card-title", recipe.title), meta);
      const arrow = icon("right");
      arrow.classList.add("card-arrow");
      link.append(thumbnail, copy, arrow);
      return link;
    }));
    $("empty-state").hidden = !!matches.length;
    $("empty-state").textContent = !loaded && !all.length ? (loadFailed ? "Your cookbook couldn’t load. Try again when you have a connection." : "Your cookbook is loading…") : query.trim() ? "No recipes found. Try a dish name or an ingredient, like tahini." : "Your cookbook is ready for its first recipe. Add one through ChatGPT or import a recipe file.";
  }

  function tickSet(id, section) {
    const key = id + ":" + section;
    if (!cookingTicks.has(key)) cookingTicks.set(key, new Set());
    return cookingTicks.get(key);
  }

  function section(recipe, name, count, content) {
    const node = el("details", "recipe-section");
    node.dataset.section = name;
    const key = recipe.id + ":" + name;
    node.open = sectionStates.has(key) ? sectionStates.get(key) : name === "ingredients";
    const summary = el("summary");
    const chevron = icon("chevron");
    chevron.classList.add("chevron");
    summary.append(el("span", "section-title", SECTION_NAMES[name]), el("span", "section-count", count), chevron);
    const body = el("div", "section-body");
    const tools = el("div", "section-tools");
    const hint = el("p", "section-hint", name === "ingredients" ? "Tap ingredients to tick them off" : name === "steps" ? "Tap a step as you go" : "Tips, tweaks and family notes");
    const edit = el("button", "text-button", "Edit");
    edit.setAttribute("aria-label", "Edit " + name);
    edit.prepend(icon("edit"));
    edit.addEventListener("click", () => openEditor(recipe.id, name));
    tools.append(hint, edit);
    body.append(tools, content);
    if (name !== "notes" && tickSet(recipe.id, name).size) {
      const clear = el("button", "text-button clear-ticks", "Clear ticks");
      clear.addEventListener("click", () => { tickSet(recipe.id, name).clear(); renderRecipe(recipe); });
      body.append(clear);
    }
    if (M.sectionConflict(catalogue.recipes.find(item => item.id === recipe.id), state, recipe.id, name)) {
      body.append(el("p", "notice warning", "The shared version of this section has changed. Your edit is kept. Open Edit to review or restore it."));
    }
    node.append(summary, body);
    node.addEventListener("toggle", () => sectionStates.set(key, node.open));
    return node;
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

  function stepsContent(recipe) {
    const list = el("ol", "steps-list");
    recipe.steps.forEach((text, index) => {
      const row = el("li");
      const label = el("label", "step-line");
      const input = el("input", "sr-only");
      input.type = "checkbox";
      input.checked = tickSet(recipe.id, "steps").has(index);
      input.addEventListener("change", () => updateTick(recipe, "steps", index, input.checked));
      label.append(input, el("span", "step-number", String(index + 1)), el("span", "step-copy", text));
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
      clear = el("button", "text-button clear-ticks", "Clear ticks");
      clear.addEventListener("click", () => { ticks.clear(); renderRecipe(recipe); });
      body.append(clear);
    }
    clear.hidden = !ticks.size;
  }

  function renderRecipe(recipe) {
    const view = $("recipe-view");
    view.replaceChildren();
    const nav = el("div", "recipe-nav");
    const back = el("a", "back-link", "Recipes");
    back.href = "#";
    back.prepend(icon("back"));
    nav.append(back);
    view.append(nav);
    if (!recipe) {
      view.append(el("h1", "recipe-title", loaded ? "Recipe not found" : loadFailed ? "Recipe unavailable" : "Loading recipe…"), el("p", "intro", loaded ? "This recipe isn’t in your cookbook. Head back to the collection." : loadFailed ? "Connect to the internet to load this recipe for the first time." : "We’re opening your cookbook."));
      return;
    }
    const edit = el("button", "text-button", "Edit details");
    edit.addEventListener("click", () => openEditor(recipe.id, "details"));
    nav.append(edit);
    if (recipe.photo) {
      const photo = new Image();
      photo.className = "recipe-photo";
      photo.alt = recipe.photo.alt || recipe.title;
      photo.addEventListener("error", () => { photo.hidden = true; }, { once: true });
      photo.src = recipe.photo.src;
      view.append(photo);
    }
    view.append(el("p", "eyebrow", "From our cookbook"), el("h1", "recipe-title", recipe.title));
    const tags = el("div", "recipe-tags");
    if (recipe.servings) tags.append(el("span", "pill servings", "Serves " + recipe.servings));
    for (const tag of recipe.tags) tags.append(el("span", "pill", tag));
    if (!recipe.photo) {
      const addPhoto = el("button", "text-button", "+ Add photo");
      addPhoto.addEventListener("click", () => openEditor(recipe.id, "details", true));
      tags.append(addPhoto);
    }
    view.append(tags);
    const ingredientsCount = recipe.ingredients.reduce((total, group) => total + group.items.length, 0);
    view.append(section(recipe, "ingredients", String(ingredientsCount), ingredientsContent(recipe)));
    view.append(section(recipe, "steps", String(recipe.steps.length), stepsContent(recipe)));
    const notes = el("p", "notes-copy" + (recipe.notes ? "" : " empty"), recipe.notes || "No notes yet. Add your tips or tweaks here.");
    view.append(section(recipe, "notes", "", notes));
    if (state.overrides[recipe.id] || state.customRecipes[recipe.id]) view.append(el("p", "local-note", "Includes changes saved on this device. Export your cookbook to keep a backup."));
    document.title = recipe.title + " · Family Table";
  }

  function render() {
    const id = activeId();
    $("home-view").hidden = !!id;
    $("recipe-view").hidden = !id;
    renderHome();
    if (id) renderRecipe(currentRecipe());
    else document.title = "Family Table";
  }

  function field(labelText, type, value, help) {
    const label = el("label", "field");
    label.append(el("span", "", labelText));
    const input = el(type === "textarea" ? "textarea" : "input");
    if (type !== "textarea") input.type = type;
    if (value !== undefined) input.value = value;
    label.append(input);
    if (help) label.append(el("small", "field-help", help));
    return { label, input };
  }

  function addIngredientEditor(group = { title: "", items: [] }) {
    const block = el("div", "ingredient-editor");
    const heading = field("Group heading", "text", group.title, "Optional — for example, For the sauce.");
    heading.input.className = "group-title";
    const items = field("Ingredients", "textarea", group.items.join("\n"), "One ingredient per line, including its quantity.");
    items.input.className = "group-items";
    items.input.rows = Math.min(10, Math.max(3, group.items.length));
    const remove = el("button", "remove-item", "Remove group");
    remove.type = "button";
    remove.addEventListener("click", () => { block.remove(); editorContext.dirty = true; });
    block.append(heading.label, items.label, remove);
    $("ingredient-editors").append(block);
  }

  function numberStepEditors() {
    document.querySelectorAll(".step-editor").forEach((block, index) => {
      block.querySelector(".step-label").textContent = "Step " + (index + 1);
      block.querySelector("textarea").setAttribute("aria-label", "Step " + (index + 1));
      block.querySelector("button").setAttribute("aria-label", "Remove step " + (index + 1));
    });
  }

  function addStepEditor(text = "") {
    const block = el("div", "step-editor");
    const heading = el("div", "editor-row-heading");
    const remove = el("button", "remove-item", "Remove");
    remove.type = "button";
    remove.addEventListener("click", () => { block.remove(); numberStepEditors(); editorContext.dirty = true; });
    heading.append(el("span", "step-label"), remove);
    const value = field("", "textarea", text);
    value.input.rows = 3;
    block.append(heading, value.label);
    $("step-editors").append(block);
    numberStepEditors();
  }

  function detailsFields(recipe) {
    const fields = $("editor-fields");
    const title = field("Recipe name", "text", recipe.title);
    title.input.id = "edit-title";
    title.input.required = true;
    const servings = field("Serves", "text", recipe.servings, "Keep ranges as written, such as 2–3.");
    servings.input.id = "edit-servings";
    const tags = field("Tags", "text", recipe.tags.join(", "), "Separate tags with commas.");
    tags.input.id = "edit-tags";
    const photo = field("Photo address", "text", recipe.photo && !recipe.photo.src.startsWith("data:") ? recipe.photo.src : "", "Optional. Paste an https image address, or choose a photo below.");
    photo.input.id = "edit-photo-url";
    photo.input.addEventListener("input", () => {
      editorContext.photoGeneration++;
      editorContext.photoBusy = false;
      $("save-editor").disabled = false;
      editorContext.photo = photo.input.value.trim() ? { src: photo.input.value.trim(), alt: $("edit-photo-alt").value } : null;
      message("photo-feedback", photo.input.value.trim() ? "Photo address updated. Save changes to keep it." : "No photo selected.");
    });
    const upload = field("Choose a photo", "file", undefined, "A smaller copy is saved on this device and included in exports.");
    upload.input.id = "edit-photo-file";
    upload.input.accept = "image/jpeg,image/png,image/webp";
    upload.input.addEventListener("change", uploadPhoto);
    const alt = field("Photo description", "text", recipe.photo?.alt || "");
    alt.input.id = "edit-photo-alt";
    const remove = el("button", "text-button", "Remove photo");
    remove.type = "button";
    remove.addEventListener("click", () => {
      editorContext.photo = null;
      editorContext.photoGeneration++;
      editorContext.photoBusy = false;
      $("save-editor").disabled = false;
      editorContext.dirty = true;
      photo.input.value = "";
      upload.input.value = "";
      message("photo-feedback", "Photo removed. Save changes to keep this change.");
    });
    const feedback = el("p", "field-help");
    feedback.id = "photo-feedback";
    feedback.textContent = recipe.photo ? "This recipe has a photo." : "No photo added yet.";
    fields.append(title.label, servings.label, tags.label, photo.label, upload.label, feedback, alt.label, remove);
  }

  async function uploadPhoto(event) {
    const file = event.target.files[0];
    if (!file || !editorContext) return;
    const context = editorContext;
    const generation = ++context.photoGeneration;
    context.photoBusy = false;
    $("save-editor").disabled = false;
    if (!/^image\/(jpeg|png|webp)$/.test(file.type)) { message("editor-error", "Choose a JPEG, PNG or WebP photo."); return; }
    if (file.size > 20000000) { message("editor-error", "Choose a photo smaller than 20 MB."); return; }
    context.photoBusy = true;
    $("save-editor").disabled = true;
    message("photo-feedback", "Preparing photo…");
    try {
      const bitmap = await createImageBitmap(file);
      const scale = Math.min(1, 1400 / Math.max(bitmap.width, bitmap.height));
      const canvas = document.createElement("canvas");
      canvas.width = Math.max(1, Math.round(bitmap.width * scale));
      canvas.height = Math.max(1, Math.round(bitmap.height * scale));
      canvas.getContext("2d").drawImage(bitmap, 0, 0, canvas.width, canvas.height);
      bitmap.close();
      const src = canvas.toDataURL("image/webp", .82);
      if (editorContext !== context || generation !== context.photoGeneration) return;
      context.photo = { src, alt: $("edit-photo-alt").value };
      context.dirty = true;
      $("edit-photo-url").value = "";
      message("editor-error", "");
      message("photo-feedback", "Photo ready. Save changes to keep it.");
    } catch { if (editorContext === context && generation === context.photoGeneration) message("editor-error", "That photo couldn’t be opened. Try another JPEG, PNG or WebP image."); }
    finally {
      if (editorContext === context && generation === context.photoGeneration) { context.photoBusy = false; $("save-editor").disabled = false; }
    }
  }

  function openEditor(id, name, focusPhoto = false) {
    const recipe = recipes().find(item => item.id === id);
    if (!recipe) return;
    editorContext = { id, section: name, originalSection: M.getSection(recipe, name), dirty: false, photo: recipe.photo, photoGeneration: 0, photoBusy: false };
    $("editor-title").textContent = "Edit " + SECTION_NAMES[name].toLowerCase();
    $("editor-fields").replaceChildren();
    $("save-editor").disabled = false;
    message("editor-error", "");
    $("restore-section").hidden = !state.overrides[id]?.[name];
    $("restore-section").textContent = state.customRecipes[id] && !catalogue.recipes.some(item => item.id === id) ? "Restore imported version" : "Restore shared version";
    const base = catalogue.recipes.find(item => item.id === id);
    $("editor-conflict").hidden = !M.sectionConflict(base, state, id, name);
    if (name === "details") detailsFields(recipe);
    if (name === "ingredients") {
      const groups = el("div");
      groups.id = "ingredient-editors";
      $("editor-fields").append(groups);
      recipe.ingredients.forEach(addIngredientEditor);
      const add = el("button", "secondary-button", "+ Add ingredient group");
      add.type = "button";
      add.addEventListener("click", () => { addIngredientEditor(); editorContext.dirty = true; groups.lastElementChild.querySelector("input").focus(); });
      $("editor-fields").append(add);
    }
    if (name === "steps") {
      const steps = el("div");
      steps.id = "step-editors";
      $("editor-fields").append(steps);
      recipe.steps.forEach(addStepEditor);
      const add = el("button", "secondary-button", "+ Add step");
      add.type = "button";
      add.addEventListener("click", () => { addStepEditor(); editorContext.dirty = true; steps.lastElementChild.querySelector("textarea").focus(); });
      $("editor-fields").append(add);
    }
    if (name === "notes") {
      const notes = field("Notes", "textarea", recipe.notes, "Add tips, substitutions or things you’d do differently next time.");
      notes.input.id = "edit-notes";
      notes.input.rows = 9;
      $("editor-fields").append(notes.label);
    }
    $("editor").showModal();
    $("editor").scrollTop = 0;
    if (focusPhoto) $("edit-photo-file").focus();
  }

  function editorValue() {
    if (editorContext.section === "details") {
      return {
        title: $("edit-title").value,
        servings: $("edit-servings").value,
        tags: $("edit-tags").value.split(",").map(value => value.trim()).filter(Boolean),
        photo: editorContext.photo ? { ...editorContext.photo, alt: $("edit-photo-alt").value } : null
      };
    }
    if (editorContext.section === "ingredients") return [...document.querySelectorAll(".ingredient-editor")].map(group => ({ title: group.querySelector(".group-title").value, items: group.querySelector(".group-items").value.split(/\r?\n/).map(value => value.trim()).filter(Boolean) }));
    if (editorContext.section === "steps") return [...document.querySelectorAll(".step-editor textarea")].map(input => input.value);
    return $("edit-notes").value;
  }

  function closeEditor(discard = false) {
    if (!editorContext) return;
    if (!discard && editorContext.dirty && !confirm("Discard your unsaved changes?")) return;
    editorContext = null;
    $("editor").close();
    if (deferredStorageSync) {
      deferredStorageSync = false;
      syncSavedState();
    }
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
  $("search-form").addEventListener("submit", event => event.preventDefault());
  $("search").addEventListener("input", renderHome);
  $("clear-search").addEventListener("click", () => { $("search").value = ""; renderHome(); $("search").focus(); });
  $("retry-load").addEventListener("click", refreshCatalogue);
  $("open-menu").addEventListener("click", () => { message("menu-message", ""); $("options-dialog").showModal(); });
  $("close-menu").addEventListener("click", () => $("options-dialog").close());
  $("close-editor").addEventListener("click", () => closeEditor());
  $("cancel-editor").addEventListener("click", () => closeEditor());
  $("editor").addEventListener("cancel", event => { event.preventDefault(); closeEditor(); });
  $("editor-form").addEventListener("input", () => { if (editorContext) editorContext.dirty = true; });
  $("editor-form").addEventListener("submit", event => {
    event.preventDefault();
    if (!editorContext || editorContext.photoBusy) return;
    try {
      const { id, section: name } = editorContext;
      const value = editorValue();
      persist(latest => {
        checkEditorVersion(latest);
        return M.updateSection(catalogue, latest, id, name, value);
      });
      cookingTicks.delete(id + ":" + name);
      closeEditor(true);
      render();
      toast("Changes saved on this device");
    } catch (error) { message("editor-error", error.message); }
  });
  $("restore-section").addEventListener("click", () => {
    if (!editorContext || !confirm("Replace your edit of this section with the original version?")) return;
    try {
      const { id, section: name } = editorContext;
      persist(latest => {
        checkEditorVersion(latest);
        return M.resetSection(latest, id, name);
      });
      cookingTicks.delete(id + ":" + name);
      closeEditor(true);
      render();
      toast("Original section restored");
    } catch (error) { message("editor-error", error.message); }
  });
  $("export-recipes").addEventListener("click", () => {
    if (!loaded && !recipes().length) { message("menu-message", "Load your cookbook before exporting it."); return; }
    download(JSON.stringify({ schemaVersion: 1, recipes: recipes() }, null, 2) + "\n", "family-table-" + new Date().toISOString().slice(0, 10) + ".json");
    $("options-dialog").close();
    toast("Recipe export prepared");
  });
  $("export-recovery").addEventListener("click", () => download(unreadableEdits || "", "family-table-saved-data.json"));
  $("import-recipes").addEventListener("click", () => $("import-file").click());
  $("import-file").addEventListener("change", async event => {
    const file = event.target.files[0];
    if (!file) return;
    try {
      if (file.size > 15000000) throw new Error("Choose a recipe file smaller than 15 MB.");
      const incoming = M.normalizeCatalogue(JSON.parse(await file.text()));
      if (!incoming.recipes.length) throw new Error("This file has no recipes to import.");
      const beforeImport = M.mergeRecipes(catalogue, latestSavedState());
      const existing = new Set(beforeImport.map(recipe => recipe.id));
      const replacements = incoming.recipes.filter(recipe => existing.has(recipe.id)).length;
      const prompt = `Import ${incoming.recipes.length} recipe${incoming.recipes.length === 1 ? "" : "s"} on this device?` + (replacements ? ` This will replace your local version of ${replacements} matching recipe${replacements === 1 ? "" : "s"}. Export first if you want to keep the current versions.` : "");
      if (!confirm(prompt)) return;
      persist(latest => {
        const latestRecipes = M.mergeRecipes(catalogue, latest);
        for (const recipe of incoming.recipes) {
          const before = beforeImport.find(item => item.id === recipe.id) || null;
          const after = latestRecipes.find(item => item.id === recipe.id) || null;
          if (JSON.stringify(before) !== JSON.stringify(after)) {
            throw new Error("A matching recipe changed in another tab while you were importing. Nothing has been replaced. Choose the file again to review the latest versions.");
          }
        }
        return M.importRecipes(catalogue, latest, incoming);
      });
      cookingTicks.clear();
      $("options-dialog").close();
      render();
      toast("Recipes imported on this device");
    } catch (error) { message("menu-message", "Couldn’t import: " + error.message); }
    finally { event.target.value = ""; }
  });
  window.addEventListener("hashchange", () => { render(); window.scrollTo(0, 0); $("main").focus({ preventScroll: true }); });
  window.addEventListener("beforeunload", event => { if (editorContext?.dirty) { event.preventDefault(); event.returnValue = ""; } });
  window.addEventListener("online", refreshCatalogue);
  window.addEventListener("offline", () => message("connection-status", "You’re offline. Saved recipes and edits still work on this device."));
  document.addEventListener("visibilitychange", () => { if (!document.hidden && Date.now() - lastRefresh > 60000) void refreshCatalogue(); });
  window.addEventListener("storage", event => {
    if (event.key !== KEYS.edits && event.key !== null) return;
    if (editorContext) { deferredStorageSync = true; return; }
    syncSavedState();
  });

  initialiseStorage();
  render();
  void refreshCatalogue();
  if ("serviceWorker" in navigator) navigator.serviceWorker.register("./sw.js", { updateViaCache: "none" }).catch(() => { /* Reading and editing still work without offline installation. */ });
})();
