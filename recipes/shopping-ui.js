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
    const cleanup = $("shopping-ai-retry");
    const stop = $("shopping-ai-stop");
    const connect = $("shopping-connect-ai");
    const matching = $("shopping-matching");
    const selected = new Set();
    const pickerList = $("shopping-recipe-options");
    const browser = options.recipeBrowser($("shopping-library-tools"), pickerList, $("shopping-picker-empty"), updateSelection);
    const replaceDialog = $("replace-shopping");
    let listRecipeIds = [];
    let dinnerMenu = [], kitchenStaples = [];
    let returnToList = false;
    let opener;
    let entryUrl;
    let phase = "result";
    let items = null;
    let warnings = [];
    let aiWarning = "";
    let aiCategoriesApplied = false;
    let recoveredGroups = false;
    let cleanedCount = 0;
    let uncategorizedCount = 0;
    let omittedSourceCount = 0;
    let aiStatus = "basic";
    let aiMessage = "";
    let generation = 0;
    let controller = null;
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
      dialog.toggleAttribute("data-phase-change", dialog.open);
      phase = next;
      $("shopping-picker").hidden = next !== "picker";
      $("shopping-result").hidden = next !== "result";
      $("shopping-edit-view").hidden = next !== "edit";
      $("meal-entry").hidden = next !== "meal-entry";
      $("meal-review").hidden = next !== "meal-review";
      $("meal-inspect").hidden = next !== "meal-inspect";
      $("meal-matches-view").hidden = next !== "meal-matches-view";
      const planSubpage = next === "meal-inspect" || next === "meal-matches-view";
      const titles = { "meal-inspect":"Recipe preview", "meal-matches-view":"Pantry matches", "meal-entry": "Plan meals", "meal-review": "Your dinner plan", picker: "Choose recipes", result: "Shopping list", edit: "Edit shopping list" };
      $("shopping-title").textContent = titles[next];
      $("shopping-back").hidden = !(planSubpage || next === "meal-review" || next === "edit" || (next === "picker" && returnToList));
      const backLabel = planSubpage ? "Back to dinner plan" : next === "meal-review" ? "Back to pantry" : "Back to shopping list";
      $("shopping-back").setAttribute("aria-label", backLabel);
      $("shopping-back").title = backLabel;
      $("close-shopping").setAttribute("aria-label", next.startsWith("meal-") ? "Close meal planner" : "Close shopping list");
      const panel = dialog.querySelector(".sheet-panel:not([hidden])");
      panel.querySelector(".sheet-body").scrollTop = 0;
      root.RecipeFields.fitTextareas(panel);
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

    function updateSelection() {
      const available = new Set();
      let canSelectShown = false;
      for (const card of pickerList.children) available.add(card.dataset.id);
      for (const id of selected) if (!available.has(id)) selected.delete(id);
      const full = selected.size === MAX_RECIPES;
      for (const card of pickerList.children) {
        const check = card.querySelector("input");
        check.checked = selected.has(card.dataset.id);
        check.disabled = full && !check.checked;
        if (!card.hidden && !check.checked) canSelectShown = true;
      }
      $("shopping-selected-count").textContent = selected.size + " selected" + (full ? " (maximum)" : "");
      $("shopping-build").disabled = !selected.size || !ready();
      $("shopping-clear-selection").disabled = !selected.size;
      $("shopping-select-shown").disabled = full || !canSelectShown;
    }

    function showShopping() {
      if (dialog.open) return;
      entryUrl = location.href;
      if (!history.state?.cookbookShopping) history.pushState({ cookbookShopping: true }, "");
      dialog.showModal();
    }

    function chooseRecipes(ids, fromLibrary = false, pressedCard) {
      cancelMatching();
      returnToList = dialog.open && phase === "result";
      selected.clear();
      for (const id of ids) selected.add(id);
      browser.reset(fromLibrary);
      say("shopping-picker-error", "");
      setPhase("picker");
      showShopping();
      if (pressedCard) {
        const check = Array.from(pickerList.querySelectorAll("input")).find(input => input.value === pressedCard.dataset.id);
        check?.focus({ preventScroll: true });
        check?.closest("label").scrollIntoView({ block: "nearest" });
      } else {
        $("shopping-title").focus({ preventScroll: true });
      }
    }

    function chooseFromLibrary(card) {
      if (!ready() || dialog.open) return;
      opener = card || $("open-menu");
      chooseRecipes(card ? [card.dataset.id] : [], true, card);
    }

    function renderMatching() {
      const connected = aiAvailable();
      const eligible = remainingItems().some(item => !item.needsCheck);
      const messages = {
        basic: "",
        busy: "Tidying and grouping ingredients…",
        done: "Ready. " + (cleanedCount ? "Ingredient wording tidied. " : "") +
          (aiCategoriesApplied ? "Shopping order applied, with frozen items last." : "Basic shopping order applied.") +
          (warnings.length || recoveredGroups || uncategorizedCount ? " See the item-specific checks below." : ""),
        stopped: aiMessage,
        failed: aiMessage
      };
      const actionHadFocus = matching.contains(document.activeElement);
      let action = connected ? cleanup : connect;
      if (!eligible || aiStatus === "done") action = null;
      else if (aiStatus === "busy") action = stop;
      for (const control of [cleanup, stop, connect]) control.hidden = control !== action;
      matching.hidden = !action;
      matching.setAttribute("aria-busy", String(action === stop));
      $("shopping-ai-status").textContent = eligible ? messages[aiStatus] || messages.basic : "";
      if (actionHadFocus && dialog.open && action !== document.activeElement) {
        (action || $("shopping-edit")).focus({ preventScroll: true });
      }
    }

    function remainingItems() {
      return (items || []).filter(item => !item.have && item.text.trim());
    }

    function updateExportControls() {
      const remaining = remainingItems().length;
      const have = (items || []).length - remaining;
      const checks = remainingItems().filter(item => item.needsCheck).length;
      $("shopping-item-count").textContent = (remaining-checks) + " to buy" + (checks ? " · " + checks + " to check" : "") + (have ? " · " + have + " already have" : "");
      $("shopping-copy").disabled = remaining === 0;
      $("shopping-export").disabled = remaining === 0;
      const shareSupported = typeof navigator.share === "function";
      $("shopping-export").textContent = shareSupported ? "Share list" : "Copy list";
      $("shopping-copy").hidden = !shareSupported;
      $("shopping-share-help").textContent = shareSupported ? "For Google Keep, choose it from Share or paste a copy." : "Paste the copied list into Google Keep or another notes app.";
      $("shopping-no-items").hidden = !!items?.length;
      $("shopping-no-items").textContent = dinnerMenu.length ? "You have everything for these meals." : "Your list is empty. Use Edit list to add an ingredient.";
      const help = $("shopping-items-help");
      const tickingHelp = "Tick anything you already have. Only unticked items are copied or shared.";
      const omissionHelp = "Generated lists omit salt, seasoning pepper, water and cooking oils.";
      help.textContent = [items?.length ? tickingHelp : "", omittedSourceCount ? omissionHelp : ""].filter(Boolean).join(" ");
      help.hidden = !help.textContent;
      $("shopping-manual-copy").hidden = true;
      say("shopping-export-status", "");
    }

    function markManualChange() {
      hasManualChanges = true;
      aiStatus = "basic";
      aiWarning = "";
      cancelMatching();
      renderWarnings();
    }

    function ingredientSources(item, planned) {
      const source = element("details", planned ? "planned-source" : "shopping-source");
      const recipeCount = new Set(item.sources.map(line => line.recipeId).filter(Boolean)).size;
      const summary = element("summary", "", planned ? item.text : "");
      summary.setAttribute("aria-label", "Ingredient sources for " + item.text);
      summary.title = recipeCount ? "From " + recipeCount + " recipe" + (recipeCount === 1 ? "" : "s") : "Shopping list edit";
      const list = element("ul");
      for (const line of item.sources) {
        const row = element("li");
        row.append(element("strong", "", line.recipeTitle || "Shopping list edit"), document.createTextNode(line.originalText || line.text || ""));
        list.append(row);
      }
      source.append(summary,list);
      return source;
    }

    function plannedRow(item) {
      const li = element("li","meal-exception planned-item");
      const copy = element("div","meal-exception-copy");
      copy.append(item.sources?.length ? ingredientSources(item,true) : element("span","",item.text));
      if (item.needsCheck && item.pantryNote) copy.append(element("small","","You listed “" + item.pantryNote + "”"));
      li.append(copy);
      const actions = element("div","meal-actions");
      const have = element("label","meal-action meal-ghost have-item");
      const check = element("input","sr-only");
      check.type = "checkbox";
      check.checked = !!item.have;
      check.setAttribute("aria-label","Already have " + item.text);
      have.append(check,element("span","","Have it"));
      actions.append(have);
      const add = element("button","meal-action meal-add","Add to list");
      add.type = "button";
      add.setAttribute("aria-label","Add to list · " + item.text);
      if (item.needsCheck) actions.append(add);
      add.hidden = !!item.have;
      check.addEventListener("change", () => {
        item.have = check.checked;
        add.hidden = item.have;
        markManualChange();
        updateExportControls();
      });
      add.addEventListener("click",() => {
        item.needsCheck = false;
        markManualChange();
        renderItems();
        focusAfterMove("shopping-check-items");
      });
      li.append(actions);
      return li;
    }
    function focusAfterMove(id) {
      const target = $(id).querySelector("button:not([hidden]), input") || $("shopping-item-count");
      target.focus({preventScroll:true});
    }
    function renderStaples() {
      const group = $("shopping-staples");
      group.hidden = !kitchenStaples.length;
      group.querySelector("summary").textContent = "Kitchen staples · " + kitchenStaples.length;
      const list = group.querySelector("ul");
      list.replaceChildren(...kitchenStaples.map(item => {
        const li = element("li","meal-exception");
        const add = element("button","meal-action meal-add","Add to list");
        add.type = "button";
        add.setAttribute("aria-label","Add to list · " + item.text);
        add.addEventListener("click",() => {
          kitchenStaples = kitchenStaples.filter(staple => staple !== item);
          items.push(item);
          markManualChange();
          renderItems();
          (group.querySelector("button") || $("shopping-item-count")).focus({preventScroll:true});
        });
        li.append(element("span","",item.text),add);
        return li;
      }));
    }
    function renderItems() {
      const fragment = document.createDocumentFragment(), checks = document.createDocumentFragment();
      for (const item of items || []) {
        if (dinnerMenu.length) {
          (item.needsCheck ? checks : fragment).append(plannedRow(item));
          continue;
        }
        const li = element("li", item.sources?.length ? "shopping-item has-sources" : "shopping-item");
        const label = element("label", "ingredient-line shopping-item-check");
        const check = element("input");
        check.type = "checkbox";
        check.checked = !!item.have;
        check.setAttribute("aria-label", "Already have " + item.text);
        check.addEventListener("change", () => {
          item.have = check.checked;
          markManualChange();
          updateExportControls();
        });
        label.append(check, element("span", "shopping-item-text", item.text));
        li.append(label);
        if (item.sources?.length) li.append(ingredientSources(item,false));
        (item.needsCheck ? checks : fragment).append(li);
      }
      $("shopping-check-section").hidden = !checks.childElementCount;
      $("shopping-check-section").querySelector("summary").textContent = "Check at home · " + checks.childElementCount;
      $("shopping-check-items").replaceChildren(checks);
      $("shopping-items").replaceChildren(fragment);
      renderStaples();
      updateExportControls();
    }

    function renderWarnings() {
      const checks = [...new Set([...warnings, ...(aiWarning ? [aiWarning] : [])])];
      $("shopping-warning-list").replaceChildren(...checks.map(warning => element("li", "", String(warning))));
      $("shopping-warnings").querySelector("summary").textContent = "Check these ingredients" + (checks.length ? " (" + checks.length + ")" : "");
      $("shopping-warnings").hidden = !checks.length;
    }

    function renderResult() {
      $("shopping-menu").hidden = !dinnerMenu.length;
      $("shopping-menu").querySelector("ol").replaceChildren(...dinnerMenu.map(meal => element("li","",meal.title)));
      $("shopping-change-recipes").textContent = dinnerMenu.length ? "Plan again" : "Change recipes";
      const recipeCount = listRecipeIds.length;
      $("shopping-recipe-summary").textContent = "Ingredients from " + recipeCount + " recipe" + (recipeCount === 1 ? "" : "s");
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
    }

    async function refine() {
      if (phase !== "result" || !dialog.open || !remainingItems().length || !aiAvailable() || aiStatus === "busy" || aiStatus === "done") return;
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
        const eligible = items.filter(item => !item.have && !item.needsCheck);
        // A planned row's recipe sources describe the whole meal. Cleanup must
        // consume its residual shopping text; keep recipe provenance for display.
        const prepared = root.RecipeShopping.prepareListCleanup(dinnerMenu.length ?
          eligible.map(item => ({ ...item, sources: [] })) : eligible);
        const plan = await root.RecipeShoppingAI.normalize(prepared.sources, { signal: ownController.signal });
        if (ownGeneration !== generation || ownController.signal.aborted) return;
        const cleaned = root.RecipeShopping.buildShoppingItems(prepared, plan);
        if (dinnerMenu.length) {
          const provenance = new Map(prepared.sources.map((source,i) => [source.id,eligible[i].sources || []]));
          for (const item of cleaned.items) item.sources = item.sourceIds.flatMap(id => provenance.get(id) || []);
        }
        const checked = items.filter(item => item.have || item.needsCheck);
        acceptList(cleaned);
        items.push(...checked);
        aiStatus = "done";
        controller = null;
        renderResult();
      } catch (error) {
        if (ownGeneration !== generation || ownController.signal.aborted) return;
        aiStatus = "failed";
        aiWarning = error?.message || "AI cleanup and matching couldn’t finish. Your current list is still available; try again when you’re connected.";
        aiMessage = "Cleanup couldn’t finish. See Check these ingredients for details.";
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
      const list = root.RecipeShopping.buildForShopping(recipes);
      cancelMatching();
      dinnerMenu = []; kitchenStaples = [];
      listRecipeIds = recipes.map(recipe => recipe.id);
      omittedSourceCount = list.omittedSourceCount;
      acceptList(list);
      hasManualChanges = false;
      aiStatus = "basic";
      aiMessage = "";
      showResult("shopping-title");
    }

    function build() {
      if (replaceDialog.open) replaceDialog.close();
      say("shopping-picker-error", "");
      try {
        buildList(selected);
      } catch (error) {
        say("shopping-picker-error", error.message || "This list could not be created. Choose your recipes again.");
      }
    }

    function exportText() {
      const remaining = remainingItems();
      const buy = remaining.filter(item => !item.needsCheck).map(item => item.text);
      const checks = remaining.filter(item => item.needsCheck).map(item => item.text);
      return ["Shopping list",buy.join("\n"),checks.length ? "Check at home\n" + checks.join("\n") : ""].filter(Boolean).join("\n\n");
    }

    async function copy(mealsOnly = false) {
      if (!(mealsOnly ? dinnerMenu : remainingItems()).length) return;
      if (aiStatus === "busy") cancelMatching();
      const ownGeneration = generation;
      const text = mealsOnly ? dinnerMenu.map((meal,i) => "Night " + (i+1) + " · " + meal.title).join("\n") : exportText();
      try {
        if (!navigator.clipboard?.writeText) throw new Error("Clipboard unavailable");
        await navigator.clipboard.writeText(text);
        if (ownGeneration !== generation || !dialog.open || phase !== "result") return;
        say("shopping-export-status", mealsOnly ? "Meals copied." : "Shopping list copied.");
      } catch {
        if (ownGeneration !== generation || !dialog.open || phase !== "result") return;
        $("shopping-copy-text").value = text;
        $("shopping-manual-copy").hidden = false;
        root.RecipeFields.fitTextareas($("shopping-manual-copy"));
        say("shopping-export-status", "Automatic copy isn’t available. Select and copy the text below.");
        $("shopping-copy-text").focus();
        $("shopping-copy-text").select();
      }
    }

    async function share() {
      if (!remainingItems().length) return;
      if (aiStatus === "busy") cancelMatching();
      const ownGeneration = generation;
      const data = { title: "Kin's Cookbook shopping list", text: exportText() };
      try {
        if (!navigator.share || (navigator.canShare && !navigator.canShare(data))) throw new Error("Share unavailable");
        await navigator.share(data);
        if (ownGeneration === generation && dialog.open && phase === "result") say("shopping-export-status", "List handed to the sharing app.");
      } catch (error) {
        if (error?.name !== "AbortError" && ownGeneration === generation && dialog.open && phase === "result") {
          say("shopping-export-status", "Sharing isn’t available here. Use Copy list instead.");
          $("shopping-copy").focus();
        }
      }
    }

    function editableLines() {
      if (!dinnerMenu.length || !items.some(item => item.needsCheck)) return (items || []).map(item => item.text).join("\n");
      return [...items.filter(item => !item.needsCheck).map(item => item.text), "", "Check at home",
        ...items.filter(item => item.needsCheck).map(item => item.text)].join("\n").trim();
    }

    function editList() {
      cancelMatching("AI stopped while you edit. Your list is ready to use.");
      $("shopping-edit-text").value = editableLines();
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
      let needsCheck = false;
      items = lines.flatMap((text, index) => {
        if (dinnerMenu.length && text === "Check at home") { needsCheck = true; return []; }
        const match = old.findIndex(item => item.text === text);
        if (match >= 0) return { ...old.splice(match, 1)[0], needsCheck };
        return { id: "edited-" + index, text, sources: [], have: false, needsCheck };
      });
      hasManualChanges = true;
      aiStatus = "stopped";
      aiMessage = "Ready. Your shopping-list edits are included.";
      warnings = [];
      aiWarning = "";
      showResult("shopping-edit");
    }

    function showResult(focus) {
      renderResult();
      setPhase("result");
      showShopping();
      $(focus).focus({ preventScroll: true });
    }

    const planner = root.MealUI.create({
      getRecipes: options.getRecipes, setPhase, recipeThumbnail:options.recipeThumbnail, recipeMetadata:options.recipeMetadata,
      async accept(menu, groceries, staples) {
        if (hasManualChanges && !(await options.confirmDiscard("This meal plan will replace your edited shopping list.", "Replace shopping list?", "Replace list"))) return false;
        if (!dialog.open || phase !== "meal-review") return false;
        cancelMatching();
        dinnerMenu = menu; kitchenStaples = staples;
        $("shopping-staples").open = false;
        $("shopping-check-section").open = false;
        listRecipeIds = [...new Set(menu.map(meal => meal.id))];
        omittedSourceCount = 0;
        acceptList({ items: groceries });
        aiStatus = "basic";
        aiMessage = "";
        hasManualChanges = false;
        $("shopping-menu").open = false;
        showResult("shopping-title");
        return true;
      }
    });

    function openPlanner(trigger) {
      opener = trigger;
      if ($("options-dialog").open) $("options-dialog").close();
      cancelMatching();
      planner.start();
      showShopping();
      $("shopping-title").focus({ preventScroll: true });
    }

    function open(trigger) {
      if (!ready()) return;
      opener = trigger;
      if ($("options-dialog").open) $("options-dialog").close();
      if (items === null) chooseRecipes([]);
      else showResult("shopping-title");
    }

    async function close(stepBack = false) {
      if (phase === "edit") {
        const original = editableLines();
        if ($("shopping-edit-text").value !== original && !(await options.confirmDiscard("Your edits to the shopping list will be lost."))) return;
      }
      if (stepBack && !$("shopping-back").hidden) {
        if (phase === "meal-inspect" || phase === "meal-matches-view") { planner.returnToReview(); return; }
        if (phase === "meal-review") { planner.back(); return; }
        showResult(phase === "edit" ? "shopping-edit" : "shopping-change-recipes");
      } else {
        cancelMatching();
        planner.clear();
        dialog.close();
        if (history.state?.cookbookShopping) history.back();
        if (opener?.isConnected) opener.focus({ preventScroll: true });
      }
    }

    function refresh() {
      const available = ready();
      for (const id of ["menu-plan","choice-plan"]) $(id).disabled = !options.isReady();
      for (const id of ["menu-shopping", "choice-shopping", "start-selection"]) $(id).disabled = !available;
      if (dialog.open && phase === "picker") browser.render();
      if (dialog.open && phase === "result") renderMatching();
    }

    $("menu-plan").addEventListener("click", () => openPlanner($("open-menu")));
    $("shopping-copy-meals").addEventListener("click", () => { void copy(true); });
    $("menu-shopping").addEventListener("click", () => open($("open-menu")));
    $("start-selection").addEventListener("click", () => {
      $("options-dialog").close();
      chooseFromLibrary();
    });
    $("shopping-back").addEventListener("click", () => close(true));
    $("close-shopping").addEventListener("click", () => close());
    dialog.addEventListener("cancel", event => { event.preventDefault(); close(phase === "meal-inspect" || phase === "meal-matches-view"); });
    // Browser Back returns to the previous step and runs the same discard check as the header controls.
    window.addEventListener("popstate", event => {
      if (event.state?.cookbookShopping) {
        if (!dialog.open && ready()) {
          opener = $("add-recipe");
          if (items === null) chooseRecipes([]);
          else showResult("shopping-title");
        }
      } else if (dialog.open && location.href === entryUrl) {
        const toolbarSheet = dialog.querySelector(".toolbar-sheet[open]");
        if ($("discard-dialog").open) $("discard-dialog").close("keep");
        else if (toolbarSheet) toolbarSheet.close();
        else if (replaceDialog.open) replaceDialog.close();
        else close(true);
        if (dialog.open) history.pushState({ cookbookShopping: true }, "");
      }
    });
    pickerList.addEventListener("change", event => {
      const check = event.target;
      if (check.checked && selected.size < MAX_RECIPES) selected.add(check.value);
      else selected.delete(check.value);
      updateSelection();
    });
    $("shopping-select-shown").addEventListener("click", () => {
      for (const card of pickerList.children) {
        if (!card.hidden && selected.size < MAX_RECIPES) selected.add(card.dataset.id);
      }
      updateSelection();
    });
    $("shopping-clear-selection").addEventListener("click", () => { selected.clear(); updateSelection(); });
    $("shopping-build").addEventListener("click", () => {
      if (hasManualChanges) replaceDialog.showModal();
      else build();
    });
    $("confirm-shopping").addEventListener("click", build);
    $("keep-shopping").addEventListener("click", () => replaceDialog.close());
    $("shopping-change-recipes").addEventListener("click", () => dinnerMenu.length ? openPlanner(opener) : chooseRecipes(listRecipeIds));
    $("shopping-ai-stop").addEventListener("click", () => cancelMatching());
    $("shopping-ai-retry").addEventListener("click", () => { void refine(); });
    $("shopping-edit").addEventListener("click", editList);
    $("shopping-edit-save").addEventListener("click", saveEdits);
    $("shopping-copy").addEventListener("click", () => { void copy(); });
    $("shopping-export").addEventListener("click", () => { void (typeof navigator.share === "function" ? share() : copy()); });
    window.addEventListener("focus", refresh);
    root.MiniAppsConnection?.onChange(() => {
      planner.connectionChanged();
      cancelMatching("The AI connection changed. Your current list is still here; try AI cleanup again when you’re connected.");
      refresh();
    });
    refresh();
    return { refresh, chooseFromLibrary, open, openPlanner };
  }

  root.RecipeShoppingUI = { init };
})(window);
