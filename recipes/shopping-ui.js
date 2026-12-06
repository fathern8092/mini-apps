(function (root) {
  "use strict";

  const MAX_RECIPES = 20;
  const MAX_EDIT_ITEMS = 500;
  const $ = id => document.getElementById(id);

  function element(tag, className, text) {
    const node = document.createElement(tag);
    if (className) node.className = className;
    if (text !== undefined) node.textContent = text;
    return node;
  }

  function init(options) {
    if (!$("shopping-dialog") || !root.RecipeShopping) return null;
    const dialog = $("shopping-dialog");
    const selected = new Set();
    let phase = "picker";
    let selectedRecipes = [];
    let items = null;
    let warnings = [];
    let aiWarning = "";
    let aiCategoriesApplied = false;
    let recoveredGroups = false;
    let cleanedCount = 0;
    let uncategorizedCount = 0;
    let eligibleSourceCount = 0;
    let omittedSourceCount = 0;
    let aiStatus = "basic";
    let aiMessage = "";
    let generation = 0;
    let controller = null;
    let pickerFingerprint = "";
    let hasManualChanges = false;

    function say(id, text) {
      $(id).textContent = text || "";
      $(id).hidden = !text;
    }

    function ready() {
      return options.isReady() && options.getRecipes().length > 0;
    }

    function aiAvailable() {
      try { return !!root.RecipeShoppingAI?.available(); }
      catch { return false; }
    }

    function setPhase(next) {
      phase = next;
      $("shopping-picker").hidden = next !== "picker";
      $("shopping-result").hidden = next !== "result";
      $("shopping-edit-view").hidden = next !== "edit";
      $("shopping-title").textContent = next === "edit" ? "Edit shopping list" : "Shopping list";
      dialog.scrollTop = 0;
    }

    function cancelMatching(reason) {
      generation++;
      if (controller) controller.abort();
      controller = null;
      if (aiStatus === "busy") {
        aiStatus = "stopped";
        aiMessage = reason || "AI cleanup and matching stopped. Your current list is ready to use.";
      }
      renderMatching();
    }

    function availableRecipes() {
      return options.getRecipes();
    }

    function shownRecipes() {
      const all = availableRecipes();
      return root.RecipeModel.filterRecipes(all, $("shopping-search").value);
    }

    function updateSelectionControls() {
      const allIds = new Set(availableRecipes().map(recipe => recipe.id));
      for (const id of selected) if (!allIds.has(id)) selected.delete(id);
      $("shopping-selected-count").textContent = selected.size + " selected" + (selected.size === MAX_RECIPES ? " (maximum)" : "");
      $("shopping-build").disabled = selected.size === 0 || !ready();
      $("shopping-clear-selection").disabled = selected.size === 0;
      const shown = shownRecipes();
      $("shopping-select-shown").disabled = !shown.length || selected.size >= MAX_RECIPES || shown.every(recipe => selected.has(recipe.id));
      $("shopping-back-to-list").hidden = items === null;
      for (const input of $("shopping-recipe-options").querySelectorAll("input")) {
        input.disabled = !input.checked && selected.size >= MAX_RECIPES;
      }
    }

    function renderPicker() {
      const shown = shownRecipes();
      const fragment = document.createDocumentFragment();
      for (const recipe of shown) {
        const label = element("label", "shopping-recipe-option");
        const input = element("input");
        input.type = "checkbox";
        input.value = recipe.id;
        input.checked = selected.has(recipe.id);
        input.setAttribute("aria-label", "Include " + recipe.title);
        input.addEventListener("change", () => {
          if (input.checked) selected.add(recipe.id);
          else selected.delete(recipe.id);
          updateSelectionControls();
        });
        const copy = element("span", "shopping-recipe-copy");
        copy.append(element("strong", "", recipe.title));
        if (recipe.servings) copy.append(element("small", "", "Serves " + recipe.servings));
        label.append(input, copy);
        fragment.append(label);
      }
      $("shopping-recipe-options").replaceChildren(fragment);
      say("shopping-picker-empty", shown.length ? "" : availableRecipes().length ? "No recipes match that search." : "Load your cookbook to choose recipes.");
      updateSelectionControls();
      pickerFingerprint = JSON.stringify(availableRecipes().map(recipe => [recipe.id, recipe.title, recipe.servings]));
    }

    function renderMatching() {
      const connected = aiAvailable();
      const eligible = eligibleSourceCount > 0;
      const messages = {
        basic: connected ? "Basic shopping order applied. Matching names and quantities combined." : "Basic shopping order applied. Connect AI to tidy ingredient wording, match names and refine categories.",
        busy: "AI is tidying ingredient wording, matching names and checking shopping order… Your list is already usable.",
        done: "Ready. " + (cleanedCount ? "Ingredient wording tidied. " : "") +
          (aiCategoriesApplied ? "Shopping order applied, with frozen items last." : "Basic shopping order applied.") +
          (warnings.length || recoveredGroups || uncategorizedCount ? " See the item-specific checks below." : ""),
        stopped: aiMessage,
        failed: aiMessage
      };
      $("shopping-matching").hidden = !eligible;
      $("shopping-ai-status").textContent = eligible ? messages[aiStatus] || messages.basic : "";
      $("shopping-ai-stop").hidden = !eligible || aiStatus !== "busy";
      $("shopping-ai-retry").hidden = !eligible || !connected || !items || aiStatus === "busy" || aiStatus === "done" || hasManualChanges;
      $("shopping-ai-retry").textContent = aiStatus === "failed" ? "Retry AI cleanup & matching" : "Try AI cleanup & matching";
      $("shopping-ai-stop").textContent = "Stop AI";
      $("shopping-connect-ai").hidden = !eligible || connected || aiStatus === "busy";
      $("shopping-matching").setAttribute("aria-busy", String(eligible && aiStatus === "busy"));
    }

    function remainingItems() {
      return (items || []).filter(item => !item.have && item.text.trim());
    }

    function updateExportControls() {
      const remaining = remainingItems().length;
      const have = (items || []).length - remaining;
      $("shopping-item-count").textContent = remaining + " to buy" + (have ? " · " + have + " already have" : "");
      $("shopping-copy").disabled = remaining === 0;
      $("shopping-share").disabled = remaining === 0;
      const shareSupported = typeof navigator.share === "function";
      $("shopping-share").hidden = !shareSupported;
      $("shopping-copy").className = shareSupported ? "secondary-button" : "primary-button";
      $("shopping-share-help").textContent = shareSupported ? "For Google Keep, choose it from Share or paste a copy." : "Paste the copied list into Google Keep or another notes app.";
      $("shopping-no-items").hidden = !!items?.length;
      const help = $("shopping-result").querySelector(".shopping-help");
      const tickingHelp = "Tick anything you already have. Only unticked items are copied or shared.";
      const omissionHelp = "Generated lists omit salt, seasoning pepper, water and cooking oils.";
      help.textContent = [items?.length ? tickingHelp : "", omittedSourceCount ? omissionHelp : ""].filter(Boolean).join(" ");
      help.hidden = !help.textContent;
      $("shopping-manual-copy").hidden = true;
      say("shopping-export-status", "");
    }

    function markManualChange() {
      hasManualChanges = true;
      cancelMatching("AI stopped to keep your changes. Your list is ready to use.");
    }

    function renderItems() {
      const fragment = document.createDocumentFragment();
      for (const item of items || []) {
        const li = element("li", "shopping-item" + (item.have ? " have" : "") + (item.sources?.length ? " has-sources" : ""));
        const label = element("label", "shopping-item-check");
        const check = element("input");
        check.type = "checkbox";
        check.checked = !!item.have;
        check.setAttribute("aria-label", "Already have " + item.text);
        check.addEventListener("change", () => {
          item.have = check.checked;
          li.classList.toggle("have", item.have);
          markManualChange();
          updateExportControls();
        });
        label.append(check, element("span", "shopping-item-text", item.text));
        li.append(label);
        if (item.sources?.length) {
          const source = element("details", "shopping-source");
          const recipeCount = new Set(item.sources.map(line => line.recipeId)).size;
          const summary = element("summary");
          summary.setAttribute("aria-label", "Ingredient sources for " + item.text);
          summary.title = "From " + recipeCount + " recipe" + (recipeCount === 1 ? "" : "s");
          const info = element("span", "shopping-info-mark", "i");
          info.setAttribute("aria-hidden", "true");
          summary.append(info);
          source.append(summary);
          const list = element("ul");
          for (const line of item.sources) {
            const row = element("li");
            row.append(element("strong", "", line.recipeTitle || "Recipe"), document.createTextNode(line.originalText || line.text || ""));
            list.append(row);
          }
          source.append(list);
          li.append(source);
        }
        fragment.append(li);
      }
      $("shopping-items").replaceChildren(fragment);
      updateExportControls();
    }

    function renderWarnings() {
      const checks = [...new Set([...warnings, ...(aiWarning ? [aiWarning] : [])])];
      $("shopping-warning-list").replaceChildren(...checks.map(warning => element("li", "", String(warning))));
      $("shopping-warnings").querySelector("summary").textContent = "Check these ingredients" + (checks.length ? " (" + checks.length + ")" : "");
      $("shopping-warnings").hidden = !checks.length;
    }

    function renderResult() {
      $("shopping-recipe-summary").textContent = "Ingredients from " + selectedRecipes.length + " recipe" + (selectedRecipes.length === 1 ? "" : "s");
      renderMatching();
      renderWarnings();
      renderItems();
    }

    function acceptList(list) {
      items = list.items.map(item => ({ ...item, text: String(item.text), have: false }));
      warnings = list.warnings || [];
      aiWarning = "";
      aiCategoriesApplied = list.aiCategoriesApplied === true;
      recoveredGroups = list.recoveredGroups === true;
      cleanedCount = Number.isSafeInteger(list.cleanedCount) ? list.cleanedCount : 0;
      uncategorizedCount = Number.isSafeInteger(list.uncategorizedCount) ? list.uncategorizedCount : 0;
      eligibleSourceCount = Number.isSafeInteger(list.sourceCount) ? list.sourceCount : 0;
      omittedSourceCount = Number.isSafeInteger(list.omittedSourceCount) ? list.omittedSourceCount : 0;
    }

    async function refine() {
      if (!items || !eligibleSourceCount || !aiAvailable() || hasManualChanges) return;
      cancelMatching();
      const ownGeneration = ++generation;
      const ownController = new AbortController();
      controller = ownController;
      aiStatus = "busy";
      aiMessage = "";
      aiWarning = "";
      renderMatching();
      renderWarnings();
      try {
        const prepared = root.RecipeShopping.prepareForShopping(selectedRecipes);
        if (!prepared.sources.length) {
          eligibleSourceCount = 0;
          omittedSourceCount = prepared.omittedSourceCount || 0;
          controller = null;
          aiStatus = "basic";
          renderResult();
          return;
        }
        const plan = await root.RecipeShoppingAI.normalize(prepared.sources, { signal: ownController.signal });
        if (ownGeneration !== generation || ownController.signal.aborted || hasManualChanges) return;
        const list = root.RecipeShopping.buildForShopping(selectedRecipes, plan);
        if (ownGeneration !== generation) return;
        acceptList(list);
        aiStatus = "done";
        controller = null;
        renderResult();
      } catch (error) {
        if (ownGeneration !== generation || ownController.signal.aborted) return;
        aiStatus = "failed";
        aiWarning = error?.message || "AI cleanup and matching couldn’t finish. Your current list is still available; try again when you’re connected.";
        aiMessage = "Your list is still usable in basic shopping order. See the details under Check these ingredients.";
        controller = null;
        renderMatching();
        renderWarnings();
      }
    }

    function buildList(ids) {
      const recipes = availableRecipes().filter(recipe => ids.has(recipe.id));
      if (!ready() || !recipes.length || recipes.length !== ids.size || ids.size > MAX_RECIPES) {
        throw new Error("Choose up to " + MAX_RECIPES + " available recipes.");
      }
      // Finish the new list before replacing any edits or stopping a previous request.
      const snapshot = JSON.parse(JSON.stringify(recipes));
      const list = root.RecipeShopping.buildForShopping(snapshot);
      cancelMatching();
      selected.clear();
      for (const recipe of recipes) selected.add(recipe.id);
      selectedRecipes = snapshot;
      acceptList(list);
      hasManualChanges = false;
      aiStatus = "basic";
      aiMessage = "";
      renderResult();
      setPhase("result");
      if (!dialog.open) dialog.showModal();
      $("shopping-change-recipes").focus({ preventScroll: true });
      if (eligibleSourceCount && aiAvailable()) void refine();
    }

    function build() {
      say("shopping-picker-error", "");
      try {
        buildList(selected);
      } catch (error) {
        say("shopping-picker-error", error.message || "This list could not be created. Choose your recipes again.");
      }
    }

    function exportText() {
      return "Shopping list\n\n" + remainingItems().map(item => item.text.trim()).join("\n");
    }

    async function copy() {
      if (!remainingItems().length) return;
      if (aiStatus === "busy") cancelMatching();
      const ownGeneration = generation;
      const text = exportText();
      try {
        if (!navigator.clipboard?.writeText) throw new Error("Clipboard unavailable");
        await navigator.clipboard.writeText(text);
        if (ownGeneration !== generation || !dialog.open || phase !== "result") return;
        say("shopping-export-status", "Shopping list copied.");
      } catch {
        if (ownGeneration !== generation || !dialog.open || phase !== "result") return;
        $("shopping-copy-text").value = text;
        $("shopping-manual-copy").hidden = false;
        say("shopping-export-status", "Automatic copy isn’t available. Select and copy the text below.");
        $("shopping-copy-text").focus();
        $("shopping-copy-text").select();
      }
    }

    async function share() {
      if (!remainingItems().length) return;
      if (aiStatus === "busy") cancelMatching();
      const ownGeneration = generation;
      const data = { title: "Family Table shopping list", text: exportText() };
      try {
        if (!navigator.share || (navigator.canShare && !navigator.canShare(data))) throw new Error("Share unavailable");
        await navigator.share(data);
        if (ownGeneration === generation && dialog.open && phase === "result") say("shopping-export-status", "List handed to the sharing app.");
      } catch (error) {
        if (error?.name !== "AbortError" && ownGeneration === generation && dialog.open && phase === "result") {
          say("shopping-export-status", "Sharing isn’t available here. Use Copy list instead.");
        }
      }
    }

    function editList() {
      cancelMatching("AI stopped while you edit. Your list is ready to use.");
      $("shopping-edit-text").value = (items || []).map(item => item.text).join("\n");
      say("shopping-edit-error", "");
      setPhase("edit");
      $("shopping-edit-text").focus({ preventScroll: true });
    }

    function saveEdits() {
      const lines = $("shopping-edit-text").value.split(/\r?\n/).map(line => line.trim()).filter(Boolean);
      if (lines.length > MAX_EDIT_ITEMS || lines.some(line => line.length > 1000)) {
        say("shopping-edit-error", "Use up to 500 ingredients, with each line no longer than 1,000 characters.");
        return;
      }
      const old = [...(items || [])];
      items = lines.map((text, index) => {
        const match = old.findIndex(item => item.text === text);
        if (match >= 0) return old.splice(match, 1)[0];
        return { id: "edited-" + index, text, sources: [], have: false };
      });
      hasManualChanges = true;
      aiStatus = "stopped";
      aiMessage = "Ready. Your shopping-list edits are included.";
      warnings = [];
      aiWarning = "";
      renderResult();
      setPhase("result");
      $("shopping-edit").focus({ preventScroll: true });
    }

    function open() {
      if (!ready()) return;
      if ($("options-dialog")?.open) $("options-dialog").close();
      if (items === null) {
        renderPicker();
        setPhase("picker");
      } else {
        renderResult();
        setPhase("result");
      }
      dialog.showModal();
    }

    function close() {
      cancelMatching();
      dialog.close();
    }

    function refresh() {
      const available = ready();
      $("open-shopping").disabled = !available;
      $("menu-shopping").disabled = !available;
      if (dialog.open && phase === "picker") {
        const nextFingerprint = JSON.stringify(availableRecipes().map(recipe => [recipe.id, recipe.title, recipe.servings]));
        if (nextFingerprint !== pickerFingerprint) renderPicker();
        else updateSelectionControls();
      }
      if (dialog.open && phase === "result") renderMatching();
    }

    $("open-shopping").addEventListener("click", open);
    $("menu-shopping").addEventListener("click", open);
    $("close-shopping").addEventListener("click", close);
    dialog.addEventListener("cancel", () => cancelMatching());
    dialog.addEventListener("close", () => cancelMatching());
    $("shopping-search").addEventListener("input", renderPicker);
    $("shopping-select-shown").addEventListener("click", () => {
      for (const recipe of shownRecipes()) if (selected.size < MAX_RECIPES) selected.add(recipe.id);
      renderPicker();
    });
    $("shopping-clear-selection").addEventListener("click", () => { selected.clear(); renderPicker(); });
    $("shopping-build").addEventListener("click", build);
    $("shopping-change-recipes").addEventListener("click", () => {
      cancelMatching();
      renderPicker();
      setPhase("picker");
      $("shopping-search").focus({ preventScroll: true });
    });
    $("shopping-back-to-list").addEventListener("click", () => { renderResult(); setPhase("result"); });
    $("shopping-ai-stop").addEventListener("click", () => cancelMatching());
    $("shopping-ai-retry").addEventListener("click", () => { void refine(); });
    $("shopping-edit").addEventListener("click", editList);
    $("shopping-edit-cancel").addEventListener("click", () => { renderResult(); setPhase("result"); });
    $("shopping-edit-save").addEventListener("click", saveEdits);
    $("shopping-copy").addEventListener("click", () => { void copy(); });
    $("shopping-share").addEventListener("click", () => { void share(); });
    window.addEventListener("focus", refresh);
    root.MiniAppsConnection?.onChange(() => {
      cancelMatching("The AI connection changed. Your current list is still here; try AI cleanup again when you’re connected.");
      refresh();
    });
    refresh();
    return { refresh, open, buildList, hasEditedList: () => hasManualChanges, maxRecipes: MAX_RECIPES };
  }

  root.RecipeShoppingUI = { init };
})(window);
