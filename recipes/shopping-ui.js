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
    let dinnerMenu = [];
    let returnToList = false;
    const libraryList = $("recipe-list");
    let building = false;
    let browseScrollRestoration;
    let deleting = false;
    let opener;
    let entryUrl;
    let phase = "result";
    let items = null;
    let warnings = [];
    let aiWarning = "";
    let organised = false;
    let sortUndo = null;
    let reachedStage = 0;
    let acceptedPlan = null;
    let aiStatus = "basic";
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

    function canOpenList() {
      return options.isReady() && (items !== null || options.getRecipes().length > 0);
    }

    function aiAvailable() {
      try { return !!root.RecipeShoppingAI?.available(); }
      catch { return false; }
    }

    const stages = { "meal-entry":1, "meal-review":2, "meal-inspect":2, "meal-choices":2, "meal-checks":3, result:4, edit:4 };

    function renderStages() {
      const step = stages[phase];
      const bar = $("meal-stage");
      bar.hidden = !reachedStage || !step;
      if (bar.hidden) return;
      for (const control of bar.children) {
        const value = Number(control.dataset.step);
        control.disabled = value > reachedStage;
        control.classList.toggle("completed",value < step);
        if (value === step) control.setAttribute("aria-current","step");
        else control.removeAttribute("aria-current");
      }
    }

    function limitStage(lastValid) {
      reachedStage = Math.min(reachedStage,lastValid);
      renderStages();
    }

    function setPhase(next) {
      if (phase === "library") leaveLibrarySelection();
      dialog.toggleAttribute("data-phase-change", dialog.open);
      phase = next;
      $("shopping-picker").hidden = next !== "picker";
      $("shopping-result").hidden = next !== "result";
      $("shopping-edit-view").hidden = next !== "edit";
      const plannerPanels = ["meal-entry","meal-review","meal-inspect","meal-matches-view","meal-choices","meal-checks"];
      for (const id of plannerPanels) $(id).hidden = next !== id;
      const planSubpage = ["meal-inspect","meal-matches-view","meal-choices","meal-checks"].includes(next);
      const titles = { "meal-inspect":"Recipe preview", "meal-matches-view":"Pantry matches", "meal-entry":"Your pantry",
        "meal-review":"Choose dinners", "meal-checks":"Check items", "meal-choices":"Choose a recipe",
        picker:"Choose recipes", result:"Shopping list", edit:"Edit shopping list" };
      $("shopping-title").textContent = titles[next];
      if (reachedStage && stages[next]) reachedStage = Math.max(reachedStage,stages[next]);
      renderStages();
      const plannedList = reachedStage > 0 && next === "result";
      $("shopping-back").hidden = !(plannedList || planSubpage || next === "meal-review" || next === "edit" || (next === "picker" && returnToList));
      const backLabel = plannedList ? "Back to checks" : planSubpage ? "Back to chosen dinners" : next === "meal-review" ? "Back to pantry" : "Back to shopping list";
      $("shopping-back").setAttribute("aria-label", backLabel);
      $("shopping-back").title = backLabel;
      $("close-shopping").setAttribute("aria-label", next.startsWith("meal-") ? "Close meal planner" : "Close shopping list");
      const panel = dialog.querySelector(".sheet-panel:not([hidden])");
      panel.querySelector(".sheet-body").scrollTop = 0;
      root.RecipeFields.fitTextareas(panel);
    }

    function cancelMatching() {
      generation++;
      if (controller) controller.abort();
      controller = null;
      if (building) setBuilding(false);
      if (aiStatus === "busy") aiStatus = organised ? "edited" : "basic";
      renderMatching();
    }

    function setBuilding(active) {
      building = active;
      $("shopping-picker").querySelector(".sheet-body").inert = active && phase === "picker";
      $(phase === "library" ? "library-build" : "shopping-build").textContent = active ? "Matching kitchen staples…" : "Make shopping list";
      updateSelection();
    }

    function availableRecipes() {
      return options.getRecipes();
    }

    function updateSelection() {
      const home = phase === "library";
      const cards = (home ? libraryList : pickerList).children;
      const available = new Set(Array.from(cards, card => card.dataset.id));
      for (const id of selected) if (!available.has(id)) selected.delete(id);
      const full = selected.size >= MAX_RECIPES;
      let canSelectShown = false;
      for (const card of cards) {
        const checked = selected.has(card.dataset.id);
        const disabled = (full && !checked) || deleting || building;
        if (home) {
          card.removeAttribute("href");
          card.tabIndex = 0;
          card.setAttribute("role", "checkbox");
          card.setAttribute("aria-checked", String(checked));
          card.setAttribute("aria-disabled", String(disabled));
        } else {
          const check = card.querySelector("input");
          check.checked = checked;
          check.disabled = disabled;
        }
        if (!card.hidden && !checked && !disabled) canSelectShown = true;
      }
      const prefix = home ? "library-" : "shopping-";
      $(prefix + "selected-count").textContent = selected.size + " selected" + (full ? " (maximum)" : "");
      $(prefix + "select-shown").disabled = !canSelectShown;
      $(prefix + "build").disabled = !selected.size || !ready() || building || deleting;
      if (home) {
        $("library-delete").disabled = $("library-build").disabled || !options.canEdit();
        $("selection-cancel").disabled = deleting;
      } else $("shopping-clear-selection").disabled = !selected.size;
    }

    function showShopping() {
      if (dialog.open) return;
      entryUrl = location.href;
      if (history.state?.cookbookSelecting) history.replaceState({ cookbookShopping: true }, "");
      else if (!history.state?.cookbookShopping) history.pushState({ cookbookShopping: true }, "");
      dialog.showModal();
    }

    function chooseRecipes(ids) {
      cancelMatching();
      returnToList = dialog.open && phase === "result";
      setPhase("picker");
      selected.clear();
      for (const id of ids) selected.add(id);
      browser.reset();
      say("shopping-picker-error", "");
      showShopping();
      $("shopping-title").focus({ preventScroll: true });
    }

    function chooseFromLibrary(card) {
      if (!ready() || phase === "library" || $("home-view").hidden || dialog.open) return;
      cancelMatching();
      opener = card || $("open-menu");
      selected.clear();
      if (card) selected.add(card.dataset.id);
      phase = "library";
      if (!history.state?.cookbookSelecting) {
        // Returning to the same grid should keep even the scrolling done during selection.
        browseScrollRestoration = history.scrollRestoration;
        history.scrollRestoration = "manual";
        history.pushState({ cookbookSelecting: true }, "");
        history.scrollRestoration = browseScrollRestoration;
      }
      $("library-selection").hidden = false;
      say("library-selection-error", "");
      updateSelection();
      (card || $("selection-cancel")).focus({ preventScroll: true });
    }

    function leaveLibrarySelection() {
      cancelMatching();
      $("library-selection").hidden = true;
      for (const card of libraryList.children) {
        card.href = "#recipe/" + encodeURIComponent(card.dataset.id);
        for (const attr of ["tabindex", "role", "aria-checked", "aria-disabled"]) card.removeAttribute(attr);
      }
      selected.clear();
      phase = "result";
    }

    function cancelLibrarySelection() {
      if (phase !== "library" || deleting) return;
      leaveLibrarySelection();
      (opener?.isConnected && !opener.hidden ? opener : $("open-menu")).focus({ preventScroll: true });
      if (history.state?.cookbookSelecting) history.back();
    }

    function refreshLibrarySelection() {
      if (phase !== "library") return;
      if ($("home-view").hidden) leaveLibrarySelection();
      else updateSelection();
    }

    function renderMatching() {
      const connected = aiAvailable();
      const eligible = remainingItems().some(item => !item.needsCheck);
      const undo = $("shopping-ai-undo");
      const status = $("shopping-ai-status");
      const oldFocus = matching.contains(document.activeElement) ? document.activeElement : null;
      const mode = aiStatus === "done" ? "done" : !eligible ? "hidden" :
        !connected ? "connect" : aiStatus;
      matching.hidden = mode === "hidden";
      matching.dataset.mode = mode;
      $("shopping-items").setAttribute("aria-busy", String(mode === "busy"));
      const labels = {
        busy: "Cleaning up...",
        done: "✔️ List cleaned",
        edited: "List edited",
        failed: "Couldn’t clean up list"
      };
      status.textContent = labels[mode] || "";
      cleanup.hidden = !["basic","failed","edited"].includes(mode);
      cleanup.querySelector("span").textContent = mode === "failed" ? "Retry" : "Clean up list";
      stop.hidden = mode !== "busy";
      connect.hidden = mode !== "connect";
      undo.hidden = mode !== "done" || !sortUndo;
      if (oldFocus?.hidden && dialog.open && phase === "result") {
        (matching.querySelector("button:not([hidden]), a:not([hidden])") || $("shopping-edit")).focus({ preventScroll:true });
      }
    }

    function resetSorting() {
      organised = false;
      sortUndo = null;
      aiStatus = "basic";
      aiWarning = "";
    }

    function remainingItems() {
      return (items || []).filter(item => !item.have && item.text.trim());
    }

    function updateExportControls() {
      const remaining = remainingItems().length;
      $("shopping-item-count").textContent = remaining + (remaining === 1 ? " item" : " items");
      $("shopping-copy").disabled = remaining === 0;
      const shareSupported = typeof navigator.share === "function";
      $("shopping-share").className = shareSupported ? "primary-button" : "secondary-button";
      $("shopping-copy").className = shareSupported ? "secondary-button" : "primary-button";
      $("shopping-share").disabled = remaining === 0 || !shareSupported;
      $("shopping-share").title = shareSupported ? "" : "Sharing is unavailable in this browser.";
      $("shopping-no-items").hidden = dinnerMenu.length ? remaining > 0 : !!items?.length;
      $("shopping-no-items").textContent = dinnerMenu.length ? "Nothing left to buy." : "Your list is empty. Use Edit to add an ingredient.";
      $("shopping-manual-copy").hidden = true;
      say("shopping-export-status", "");
    }

    function markManualChange() {
      hasManualChanges = true;
      markListEdited();
    }

    function markListEdited() {
      sortUndo = null;
      aiStatus = organised ? "edited" : "basic";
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
      copy.append(!item.have && item.sources?.length ? ingredientSources(item,true) : element("span","",item.text));
      if (item.needsCheck && item.pantryNote) copy.append(element("small","","You listed “" + item.pantryNote + "”"));
      li.append(copy);
      const actions = element("div","meal-actions");
      const have = element("button","meal-action meal-ghost",item.have ? "Restore" : "Have it");
      have.type = "button";
      have.setAttribute("aria-label",have.textContent + " · " + item.text);
      actions.append(have);
      const add = element("button","meal-action meal-add","Add to list");
      add.type = "button";
      add.setAttribute("aria-label","Add to list · " + item.text);
      if (item.needsCheck && !item.have) actions.append(add);
      have.addEventListener("click", () => {
        const list = li.parentElement;
        const position = Array.from(list.children).indexOf(li);
        item.have = !item.have;
        markManualChange();
        renderItems();
        const neighbour = list.children[position] || list.lastElementChild;
        const fallback = $("shopping-removed").hidden ? $("shopping-item-count") : $("shopping-removed").querySelector("summary");
        (neighbour?.querySelector(".meal-ghost") || fallback).focus({preventScroll:true});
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
    function renderItems() {
      const fragment = document.createDocumentFragment(), checks = document.createDocumentFragment(), removed = document.createDocumentFragment();
      for (const item of items || []) {
        if (dinnerMenu.length) {
          (item.have ? removed : item.needsCheck ? checks : fragment).append(plannedRow(item));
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
      const group = $("shopping-removed");
      group.hidden = !removed.childElementCount;
      if (group.hidden) group.open = false;
      group.querySelector("summary").textContent = "Removed · " + removed.childElementCount;
      group.querySelector("ul").replaceChildren(removed);
      updateExportControls();
    }

    function renderWarnings() {
      const checks = [...new Set([...warnings, ...(aiWarning ? [aiWarning] : [])])];
      const box = $("shopping-warnings");
      const wasOpen = box.querySelector("details")?.open;
      box.replaceChildren();
      box.hidden = !checks.length;
      if (!checks.length) return;
      const many = checks.length > 2;
      const group = many ? element("details") : box;
      const title = element(many ? "summary" : "h4","","Needs review" + (many ? " · " + checks.length : ""));
      const list = element("ul");
      for (const message of checks) {
        const li = element("li");
        const split = message.indexOf(": ");
        if (split > 0) li.append(element("strong","",message.slice(0,split)),document.createTextNode(" · " + message.slice(split + 2)));
        else li.textContent = message;
        list.append(li);
      }
      group.append(title,list);
      if (many) { group.open = !!wasOpen; box.append(group); }
    }

    function renderResult() {
      const planned = dinnerMenu.length > 0;
      $("shopping-menu").hidden = !planned;
      $("shopping-meal-count").textContent = "· " + dinnerMenu.length;
      $("shopping-menu").querySelector("ol").replaceChildren(...dinnerMenu.map(meal => element("li","",meal.title)));
      $("shopping-change-recipes").textContent = planned ? "Start new plan" : "Change recipes";
      const recipeCount = listRecipeIds.length;
      $("shopping-recipe-summary").hidden = planned;
      $("shopping-recipe-summary").textContent = recipeCount + (recipeCount === 1 ? " recipe" : " recipes");
      renderMatching();
      renderWarnings();
      renderItems();
    }

    function acceptList(list) {
      items = list.items.map(item => ({ ...item, text: String(item.text), have: false }));
      warnings = list.warnings || [];
      aiWarning = "";
    }

    async function refine() {
      if (phase !== "result" || !dialog.open || !remainingItems().length || !aiAvailable() || aiStatus === "busy" || aiStatus === "done") return;
      cancelMatching();
      const ownGeneration = ++generation;
      const ownController = new AbortController();
      controller = ownController;
      aiStatus = "busy";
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
        sortUndo = { items, warnings, organised };
        organised = true;
        acceptList(cleaned);
        items.push(...checked);
        aiStatus = "done";
        controller = null;
        renderResult();
      } catch (error) {
        if (ownGeneration !== generation || ownController.signal.aborted) return;
        aiStatus = "failed";
        aiWarning = error?.message || "AI cleanup and matching couldn’t finish. Your current list is still available; try again when you’re connected.";
        controller = null;
        renderMatching();
        renderWarnings();
      }
    }

    async function buildList(ids) {
      const recipes = availableRecipes().filter(recipe => ids.has(recipe.id));
      if (!ready() || !recipes.length || recipes.length !== ids.size || ids.size > MAX_RECIPES) {
        throw new Error("Choose up to " + MAX_RECIPES + " available recipes.");
      }
      // Finish the new list before replacing any edits or stopping a previous request.
      const staples = options.getStaples();
      let prepared = root.RecipeShopping.prepareForShopping(recipes,staples);
      let stapleIssue;
      if (staples.length && prepared.sources.length) {
        const task = new AbortController();
        controller = task;
        try {
          const result = await root.MealAI.matchStaples(prepared.sources.map(s => s.text),staples,
            root.MiniAppsConnection?.read(),task.signal,() => setBuilding(true));
          if (task.signal.aborted) return;
          prepared = root.RecipeShopping.prepareForShopping(recipes,options.getStaples(),result.aliases);
          stapleIssue = result.issue;
        } catch (error) {
          if (task.signal.aborted) return;
          throw error;
        } finally {
          if (controller === task) { controller = null; setBuilding(false); }
        }
      }
      const list = root.RecipeShopping.buildShoppingItems(prepared);
      if (stapleIssue) list.warnings.push("Kitchen staples: AI matching was unavailable for some ingredients. They remain on the list for you to check.");
      cancelMatching();
      reachedStage = 0;
      acceptedPlan = null;
      dinnerMenu = [];
      listRecipeIds = recipes.map(recipe => recipe.id);
      acceptList(list);
      hasManualChanges = false;
      resetSorting();
      showResult("shopping-title");
    }

    async function build() {
      if (controller || deleting || !["picker", "library"].includes(phase)) return;
      const errorSlot = phase === "library" ? "library-selection-error" : "shopping-picker-error";
      if (replaceDialog.open) replaceDialog.close();
      say(errorSlot, "");
      try {
        await buildList(new Set(selected));
      } catch (error) {
        say(errorSlot, error.message || "This list could not be created. Choose your recipes again.");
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
        say("shopping-export-status", "Automatic copy isn’t available. Copy the selected text.");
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
      cancelMatching();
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
      if ($("shopping-edit-text").value === editableLines()) { showResult("shopping-edit"); return; }
      const old = [...(items || [])];
      let needsCheck = false;
      items = lines.flatMap((text, index) => {
        if (dinnerMenu.length && text === "Check at home") { needsCheck = true; return []; }
        const match = old.findIndex(item => item.text === text);
        if (match >= 0) return { ...old.splice(match, 1)[0], needsCheck };
        return { id: "edited-" + index, text, sources: [], have: false, needsCheck };
      });
      warnings = [];
      markManualChange();
      showResult("shopping-edit");
    }

    function showResult(focus) {
      renderResult();
      setPhase("result");
      showShopping();
      $(focus).focus({ preventScroll: true });
    }

    const planner = root.MealUI.create({
      getRecipes: options.getRecipes, getStaples: options.getStaples, setPhase, limitStage, recipeThumbnail:options.recipeThumbnail, recipeMetadata:options.recipeMetadata,
      async accept(menu, groceries) {
        if (!dialog.open || !reachedStage) return;
        const sameMenu = acceptedPlan && JSON.stringify(menu) === JSON.stringify(dinnerMenu);
        const keys = new Set(groceries.map(item => JSON.stringify(item)));
        if (sameMenu && [...acceptedPlan].every(key => keys.has(key))) {
          // An extra staple or a newly confirmed purchase can be appended even
          // after the user has merged, renamed or ticked off other rows.
          const extra = groceries.filter(item => !acceptedPlan.has(JSON.stringify(item)));
          if (extra.length) {
            items.push(...extra);
            markListEdited();
          }
          acceptedPlan = keys;
          showResult("shopping-title");
          return;
        }
        if ((hasManualChanges || organised) && !(await options.confirmDiscard("The new ingredients will replace your current shopping list.", "Replace shopping list?", "Replace list"))) return;
        if (!dialog.open || !reachedStage) return;
        cancelMatching();
        acceptedPlan = keys;
        dinnerMenu = menu;
        $("shopping-check-section").open = false;
        listRecipeIds = [...new Set(menu.map(meal => meal.id))];
        acceptList({ items: groceries });
        resetSorting();
        hasManualChanges = false;
        $("shopping-menu").open = false;
        showResult("shopping-title");
      }
    });

    function openPlanner(trigger) {
      opener = trigger;
      if ($("options-dialog").open) $("options-dialog").close();
      cancelMatching();
      reachedStage = 1;
      acceptedPlan = null;
      planner.start();
      showShopping();
      $("shopping-title").focus({ preventScroll: true });
    }

    function open(trigger) {
      if (!canOpenList()) return;
      opener = trigger;
      if ($("options-dialog").open) $("options-dialog").close();
      if (items === null) chooseRecipes([]);
      else showResult("shopping-title");
    }

    function canLeaveEditor() {
      return $("shopping-edit-text").value === editableLines() ||
        options.confirmDiscard("Your edits to the shopping list will be lost.");
    }

    async function close(stepBack = false) {
      if (deleting) return;
      if (phase === "picker") cancelMatching();
      if (phase === "edit" && !(await canLeaveEditor())) return;
      if (stepBack && !$("shopping-back").hidden) {
        if (phase === "result" && reachedStage) { cancelMatching(); planner.openChecks(); return; }
        if (phase.startsWith("meal-") && phase !== "meal-review") { planner.returnToReview(); return; }
        if (phase === "meal-review") { planner.back(); return; }
        showResult(phase === "edit" ? "shopping-edit" : "shopping-change-recipes");
      } else {
        cancelMatching();
        reachedStage = 0;
        acceptedPlan = null;
        planner.clear();
        dialog.close();
        if (history.state?.cookbookShopping) history.back();
        if (opener?.isConnected) opener.focus({ preventScroll: true });
      }
    }

    function refresh() {
      const available = ready();
      for (const id of ["menu-plan","choice-plan"]) $(id).disabled = !options.isReady();
      for (const id of ["menu-shopping", "choice-shopping"]) $(id).disabled = !canOpenList();
      $("start-selection").disabled = !available;
      refreshLibrarySelection();
      if (dialog.open && phase === "meal-entry") planner.refreshEntry();
      if (dialog.open && phase === "picker") browser.render();
      if (dialog.open && phase === "result") renderMatching();
    }

    $("meal-stage").addEventListener("click",async event => {
      const control = event.target.closest("button");
      if (!control || control.disabled) return;
      const step = Number(control.dataset.step);
      if (phase === "edit") {
        if (!(await canLeaveEditor())) return;
        if (step === 4) { showResult("shopping-edit"); return; }
      } else if (step === stages[phase] && !["meal-choices","meal-inspect"].includes(phase)) return;
      cancelMatching();
      if (step === 1) planner.back();
      if (step === 2) planner.returnToReview();
      if (step === 3) planner.openChecks();
      if (step === 4) planner.finish();
    });
    $("shopping-ai-undo").addEventListener("click",() => {
      if (!sortUndo) return;
      const before = sortUndo;
      items = before.items;
      warnings = before.warnings;
      resetSorting();
      organised = before.organised;
      if (organised) aiStatus = "edited";
      renderResult();
      (cleanup.hidden ? $("shopping-edit") : cleanup).focus({preventScroll:true});
    });
    $("menu-plan").addEventListener("click", () => openPlanner($("open-menu")));
    $("shopping-copy-meals").addEventListener("click", () => { void copy(true); });
    $("menu-shopping").addEventListener("click", () => open($("open-menu")));
    $("start-selection").addEventListener("click", () => {
      $("options-dialog").close();
      chooseFromLibrary();
    });
    $("shopping-back").addEventListener("click", () => close(true));
    $("close-shopping").addEventListener("click", () => close());
    dialog.addEventListener("cancel",event => {
      event.preventDefault();
      close(reachedStage > 0 && phase !== "meal-entry");
    });
    // Browser Back returns to the previous step and runs the same discard check as the header controls.
    window.addEventListener("popstate", event => {
      if (phase === "library" && !event.state?.cookbookSelecting) {
        const overlay = $("discard-dialog").open ? $("discard-dialog") : document.querySelector("dialog[open]");
        if (overlay || deleting) {
          if (overlay?.requestClose) overlay.requestClose();
          else if (overlay?.dispatchEvent(new Event("cancel", { cancelable: true }))) overlay.close();
          history.pushState({ cookbookSelecting: true }, "");
          return;
        }
        cancelLibrarySelection();
      }
      if (browseScrollRestoration && !event.state?.cookbookSelecting && !event.state?.cookbookShopping) {
        // The browser applies the destination entry's scroll policy after popstate.
        const entry = location.href;
        setTimeout(() => {
          if (location.href === entry && !history.state?.cookbookSelecting && !history.state?.cookbookShopping) {
            history.scrollRestoration = browseScrollRestoration;
            browseScrollRestoration = undefined;
          }
        }, 0);
      }
      if (event.state?.cookbookSelecting) {
        chooseFromLibrary();
      } else if (event.state?.cookbookShopping) {
        if (!dialog.open && canOpenList()) {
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
    function selectShown() {
      for (const card of (phase === "library" ? libraryList : pickerList).children) {
        if (!card.hidden && selected.size < MAX_RECIPES) selected.add(card.dataset.id);
      }
      updateSelection();
    }
    $("shopping-select-shown").addEventListener("click", selectShown);
    $("library-select-shown").addEventListener("click", selectShown);
    $("selection-cancel").addEventListener("click", cancelLibrarySelection);
    document.addEventListener("keydown", event => {
      if (event.key === "Escape" && phase === "library" && !document.querySelector("dialog[open]")) {
        event.preventDefault();
        cancelLibrarySelection();
      }
    });
    function toggleLibraryCard(event) {
      const card = event.target.closest('[role="checkbox"]');
      if (phase !== "library" || !card) return;
      event.preventDefault();
      if (card.getAttribute("aria-disabled") === "true" || event.repeat) return;
      if (selected.has(card.dataset.id)) selected.delete(card.dataset.id);
      else selected.add(card.dataset.id);
      updateSelection();
    }
    libraryList.addEventListener("click", toggleLibraryCard, true);
    libraryList.addEventListener("keydown", event => {
      if (event.key === " " || event.key === "Enter") toggleLibraryCard(event);
    });
    $("library-delete").addEventListener("click", async () => {
      if (phase !== "library" || $("library-delete").disabled) return;
      say("library-selection-error", "");
      try {
        const deleted = await options.deleteRecipes([...selected], () => {
          deleting = true;
          $("library-tools").inert = $("open-menu").disabled = true;
          updateSelection();
        });
        if (deleted) {
          deleting = false;
          $("open-menu").disabled = false;
          cancelLibrarySelection();
        }
      } catch (error) {
        say("library-selection-error", error.message);
      } finally {
        deleting = false;
        $("library-tools").inert = $("open-menu").disabled = false;
        refreshLibrarySelection();
      }
    });
    $("shopping-clear-selection").addEventListener("click", () => { selected.clear(); updateSelection(); });
    function requestBuild() {
      if (hasManualChanges) replaceDialog.showModal();
      else build();
    }
    $("shopping-build").addEventListener("click", requestBuild);
    $("library-build").addEventListener("click", requestBuild);
    $("confirm-shopping").addEventListener("click", build);
    $("keep-shopping").addEventListener("click", () => replaceDialog.close());
    $("shopping-change-recipes").addEventListener("click", () => dinnerMenu.length ? openPlanner(opener) : chooseRecipes(listRecipeIds));
    $("shopping-ai-stop").addEventListener("click", () => cancelMatching());
    $("shopping-ai-retry").addEventListener("click", () => { void refine(); });
    $("shopping-edit").addEventListener("click", editList);
    $("shopping-edit-save").addEventListener("click", saveEdits);
    $("shopping-copy").addEventListener("click", () => { void copy(); });
    $("shopping-share").addEventListener("click", share);
    window.addEventListener("focus", refresh);
    root.MiniAppsConnection?.onChange(() => {
      planner.connectionChanged();
      cancelMatching();
      refresh();
    });
    refresh();
    return { refresh, refreshLibrarySelection, chooseFromLibrary, open, openPlanner };
  }

  root.RecipeShoppingUI = { init };
})(window);
