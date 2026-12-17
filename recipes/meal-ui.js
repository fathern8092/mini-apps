(function (root) {
  "use strict";
  const M = root.MealModel;
  const $ = id => document.getElementById(id);
  function node(tag, text, className) {
    const el = document.createElement(tag);
    if (text) el.textContent = text;
    if (className) el.className = className;
    return el;
  }
  function button(text, click, label) {
    const el = node("button",text,"meal-action");
    el.type = "button";
    if (label) el.setAttribute("aria-label",label);
    el.addEventListener("click",click);
    return el;
  }
  function create({ getRecipes, getStaples, setPhase, limitStage, accept, recipeThumbnail, recipeMetadata }) {
    let book = [], pantry = [], meals = [], rows = [], locks = new Set(), overrides = new Map();
    let reviewController, reviewKey = "", canAssess = false;
    let controller = null, sequence = 0, generatedInput = "";
    let entryController = null, entryIssue = "";
    let hasRecipes = false, shownStaples = null;
    let originals = new Map(), reviewScroll = 0, reviewFocus = null;
    const pantryRows = new Map(), matches = new Map();
    const swappedOut = new Set();
    const noRecipes = "Add a recipe with ingredients or turn off “Exclude from meal plans” on an existing recipe.";
    function planningRecipes() {
      return getRecipes().filter(recipe => !recipe.excludeFromMealPlans && recipe.ingredients.some(group => group.items.length));
    }
    function updateEntryControls() {
      const busy = Boolean(controller);
      const hasInput = /[^\s,;]/.test($("meal-pantry").value);
      $("meal-generate").disabled = busy || Boolean(entryController) || !hasRecipes || !hasInput;
      $("meal-pantry").readOnly = busy;
      $("meal-nights").disabled = busy;
      $("meal-edit-staples").disabled = busy;
    }
    function refreshEntry() {
      hasRecipes = planningRecipes().length > 0;
      if (!hasRecipes) $("meal-status").textContent = noRecipes;
      else if ($("meal-status").textContent === noRecipes) $("meal-status").textContent = "";
      updateEntryControls();

      const staples = getStaples();
      if (shownStaples && staples.length === shownStaples.length && staples.every((name,i) => name === shownStaples[i])) return;
      shownStaples = staples;
      if (generatedInput) limitStage(1);
      const count = staples.length;
      $("meal-staple-count").textContent = count ? "Using " + count + " saved kitchen staple" + (count === 1 ? "" : "s") : "No saved kitchen staples";
      $("meal-staple-names").replaceChildren(...staples.map(name => node("li",name)));
      $("meal-staple-names").hidden = !count;
      $("meal-staples-empty").hidden = Boolean(count);
    }
    function stop() {
      controller?.abort();
      controller = null;
      sequence++;
      updateEntryControls();
    }
    function cancelReview() {
      reviewController?.abort();
      reviewController = null;
      reviewKey = "";
      $("meal-accept").disabled = false;
    }
    function clear() {
      entryController?.abort();
      entryController = null;
      cancelReview();
      $("meal-pantry").value = "";
      stop();
      generatedInput = "";
      book = []; pantry = []; meals = []; rows = []; locks.clear(); overrides.clear();
      swappedOut.clear();
      $("meal-status").textContent = "";
      $("meal-match-status").textContent = "";
      $("meal-nights").querySelector("input[checked]").checked = true;
      $("meal-saved-staples").open = false;
      pantryRows.clear(); matches.clear();
      for (const id of ["pantry-matched-items","pantry-unmatched-items","meal-dinners","meal-decisions","meal-products","meal-staples","meal-options"]) $(id).replaceChildren();
      originals.clear();
      $("meal-inspect-body").replaceChildren();
      reviewFocus = null; reviewScroll = 0;

    }
    function entryMode(issue) {
      entryIssue = issue;
      const basic = Boolean(issue);
      const pending = Boolean(entryController);
      $("meal-entry-mode").hidden = !basic && !pending;
      const reason = issue === "disconnected" ? "AI isn’t connected." : root.MealAI.errorMessage({reason:issue});
      $("meal-entry-connection").textContent = pending ? "Checking AI connection…" : basic
        ? reason + " For basic matching, separate ingredients with commas." : "";
      $("meal-entry-settings").hidden = !basic;
      $("meal-generate").classList.toggle("ai-primary",!basic && !pending);
      $("meal-generate").querySelector("svg").toggleAttribute("hidden",basic || pending);
      updateEntryControls();
    }
    async function checkEntry() {
      entryController?.abort();
      entryController = null;
      const connection = root.MiniAppsConnection?.read();
      if (!connection) { entryMode("disconnected"); return; }
      const task = new AbortController();
      entryController = task;
      entryMode("");
      let issue;
      try { issue = await root.MealAI.checkConnection(connection,task.signal); }
      catch { issue = "service"; }
      if (entryController !== task) return;
      entryController = null;
      entryMode(issue);
    }
    function enterPantry() {
      if (reviewController) cancelReview();
      setPhase("meal-entry");
      refreshEntry();
      checkEntry();
    }
    function start() {
      clear();
      enterPantry();
    }
    function fixedMeals() {
      return new Map(meals.flatMap((r,i) => locks.has(i) ? [[i,r.id]] : []));
    }
    function recommendDinners(nights, fixed, omit) {
      const eligible = book.filter(recipe => !swappedOut.has(recipe.id));
      return M.recommend(eligible,pantry,nights,fixed,omit,matchFor);
    }
    function openSubpage(phase, focus = () => $("meal-matches")) {
      reviewFocus = focus;
      reviewScroll = $("meal-review").querySelector(".sheet-body").scrollTop;
      setPhase(phase);
      $("shopping-title").focus({ preventScroll:true });
    }
    function returnToReview() {
      if (reviewController) cancelReview();
      renderDinners();
      setPhase("meal-review");
      const target = reviewFocus?.();
      $("meal-review").querySelector(".sheet-body").scrollTop = reviewScroll;
      (target || $("shopping-title")).focus({ preventScroll:true });
    }
    function inspect(recipe, day) {
      const body = $("meal-inspect-body");
      body.dataset.cardColor = recipe.cardColor || "";
      const meta = node("div",null,"card-meta");
      meta.append(...recipeMetadata(recipe,recipe.tags));
      body.replaceChildren(node("h3",recipe.title,"recipe-title"),meta);
      if (recipe.photo) body.append(window.RecipePhotoViewer.trigger(recipe));
      body.append(node("h4","Ingredients"));
      for (const group of recipe.ingredients) {
        if (group.title) body.append(node("h5",group.title));
        const list = node("ul");
        list.append(...group.items.map(item => node("li",item)));
        body.append(list);
      }
      if (recipe.steps.length) {
        const list = node("ol");
        for (const step of recipe.steps) {
          const li = node("li");
          root.RecipeFields.renderStep(li,step);
          list.append(li);
        }
        body.append(node("h4","Steps"),list);
      }
      if (recipe.notes) body.append(node("h4","Notes"),node("p",recipe.notes,"notes-copy"));
      openSubpage("meal-inspect",() => $("meal-dinners").children[day]?.querySelector(".meal-open"));
    }
    function matchFor(recipe) {
      if (!matches.has(recipe.id)) matches.set(recipe.id,M.recipeMatch(recipe,pantry));
      return matches.get(recipe.id);
    }
    function ingredientDisclosure(match) {
      const details = node("details",null,"ingredient-match");
      const summary = node("summary");
      const ring = node("span",null,"match-ring");
      ring.setAttribute("aria-hidden","true");
      ring.style.setProperty("--match-angle",(match.fraction || 0) + "turn");
      summary.append(ring,node("span",match.percent === null ? "No ingredients to match" : match.percent + "% pantry match"));
      const body = node("div",null,"match-breakdown");
      details.append(summary,body);
      details.addEventListener("toggle",() => {
        if (!details.open || body.childElementCount) return;
        if (match.total) body.append(node("p",match.matched + " of " + match.total +
          (match.total === 1 ? " ingredient" : " ingredients") + " matched. Saved staples and pantry items with uncertain amounts count toward this match.","field-help"));
        for (const [status,label] of [["covered","Have enough"],["check","Check amount"],["buy","Still needed"],["staple","Kitchen staples"]]) {
          const group = match.rows.filter(row => row.status === status);
          if (!group.length) continue;
          const list = node("ul");
          for (const row of group) {
            const item = node("li",row.text);
            if (status === "check" && row.pantryNote) item.append(node("small","You listed “" + row.pantryNote + "”"));
            list.append(item);
          }
          body.append(node("h4",label),list);
        }
      });
      return details;
    }
    function chooseRecipe(day = null) {
      const adding = day === null;
      const candidates = adding ? book : book.filter(recipe => recipe.id !== meals[day].id);
      const ranked = M.rankRecipes(candidates,matchFor);
      const options = ranked.map(({recipe}) => {
        const full = originals.get(recipe.id);
        const item = node("li"), heading = node("div",null,"meal-option-heading");
        item.dataset.cardColor = full.cardColor || "";
        const nights = meals.flatMap((meal,i) => meal.id === recipe.id ? [i+1] : []);
        const copy = node("div",null,"meal-card-heading");
        copy.append(node("h3",recipe.title,"card-title"));
        const meta = node("span",null,"card-meta");
        meta.append(...recipeMetadata(full,[]));
        copy.append(meta);
        heading.append(recipeThumbnail(full),copy);
        item.append(heading,ingredientDisclosure(matchFor(recipe)));
        if (nights.length) {
          if (!adding) {
            item.classList.add("meal-option-planned");
            const status = node("div",null,"meal-plan-status");
            const check = node("span","✓","meal-status-check");
            check.setAttribute("aria-hidden","true");
            status.append(check,node("strong","Already in meal plan"));
            heading.append(status);
            return item;
          }
          const nightLabel = (nights.length === 1 ? "Night " : "Nights ") + nights.join(", ");
          copy.append(node("small",nightLabel));
        }
        const select = button(adding ? "Add" : "Choose",() => {
          swappedOut.delete(recipe.id);
          if (adding) meals.push(recipe);
          else {
            const outgoing = meals[day].id;
            swappedOut.add(outgoing);
            const fixed = new Map();
            meals.forEach((meal,i) => {
              if (meal.id === outgoing) locks.delete(i);
              else fixed.set(i,meal.id);
            });
            fixed.set(day,recipe.id);
            meals = recommendDinners(meals.length,fixed);
          }
          renderReview();
          returnToReview();
        },(adding ? "Add " : "Choose ") + recipe.title);
        select.classList.add("meal-swap");
        select.disabled = adding && nights.length > 0 && book.length > meals.length;
        heading.append(select);
        return item;
      });
      $("meal-options").replaceChildren(...options);
      openSubpage("meal-choices",() => adding && !$("meal-add-dinner").hidden ? $("meal-add-dinner") :
        $("meal-dinners").children[day ?? meals.length-1]?.querySelector(adding ? ".meal-open" : ".meal-swap"));
      $("shopping-title").textContent = adding ? "Add a dinner" : "Swap night " + (day+1);
    }
    function removeDinner(day) {
      meals.splice(day,1);
      locks = new Set([...locks].filter(i => i !== day).map(i => i > day ? i-1 : i));
      renderReview();
      $("meal-dinners").children[Math.min(day,meals.length-1)].querySelector(".meal-open").focus();
    }
    function renderDinners() {
      const list = $("meal-dinners");
      list.replaceChildren(...meals.map((recipe,day) => {
        const full = originals.get(recipe.id);
        const li = node("li"), heading = node("h3"), actions = node("div",null,"meal-actions");
        li.dataset.cardColor = full.cardColor || "";
        li.dataset.recipeId = full.id;
        const open = button("",() => inspect(full,day),"View recipe · " + recipe.title);
        open.className = "meal-open";
        const title = node("span",null,"meal-card-heading");
        const meta = node("span",null,"card-meta");
        meta.append(...recipeMetadata(full,[]));
        const night = node("span","Night " + (day+1));
        const top = node("div",null,"meal-night-top");
        top.append(night);
        night.id = "meal-night-" + day;
        meta.id = "meal-meta-" + day;
        open.setAttribute("aria-describedby",night.id + " " + meta.id);
        title.append(node("span",recipe.title,"card-title"),meta);
        const previous = list.children[day];
        const thumbnail = previous?.dataset.recipeId === full.id ? previous.querySelector(".card-image") : recipeThumbnail(full,"eager");
        open.append(thumbnail,title,node("span",null,"meal-chevron"));
        heading.append(open);
        const lock = button(locks.has(day) ? "Locked" : "Lock", () => {
          if (locks.has(day)) locks.delete(day); else locks.add(day);
          renderDinners(); $("meal-dinners").children[day].querySelector(".meal-lock").focus({preventScroll:true});
        }, "Lock " + recipe.title);
        lock.classList.add("meal-lock");
        lock.setAttribute("aria-pressed",String(locks.has(day)));
        const swap = button("Swap",() => chooseRecipe(day),"Swap " + recipe.title);
        swap.classList.add("meal-swap");
        swap.disabled = locks.has(day) || book.length === 1;
        actions.append(lock,swap);
        if (meals.length > 1) {
          const remove = button("×",() => removeDinner(day),"Remove " + recipe.title);
          remove.disabled = locks.has(day);
          remove.className = "meal-remove";
          top.append(remove);
        }
        const match = matchFor(recipe);
        const summary = M.nightSummary(rows,day,pantry,overrides);
        const disclosure = ingredientDisclosure(match);
        disclosure.open = previous?.dataset.recipeId === full.id && previous.querySelector("details")?.open === true;
        const footer = node("div",null,"meal-card-footer");
        footer.append(node("span","+" + summary.purchases + " to buy","meal-buys"),actions);
        li.append(top,heading,node("p",summary.uses,"meal-uses"),disclosure,footer);
        return li;
      }));
      $("meal-add-dinner").hidden = meals.length >= 7;
      $("meal-next").disabled = !meals.length;
      const selectedIds = new Set(meals.map(meal => meal.id));
      const unlocked = meals.filter((_,day) => !locks.has(day));
      const hasFallback = unlocked.some(recipe => !matchFor(recipe).fraction);
      $("meal-replan").disabled = !unlocked.length || !book.some(recipe =>
        !swappedOut.has(recipe.id) && !selectedIds.has(recipe.id) && (matchFor(recipe).fraction > 0 || hasFallback));
    }
    function statusOf(row) { return overrides.get(row.signature) || row.status; }
    function updateShoppingTotal() {
      const count = rows.filter(row => statusOf(row) === "buy").length;
      $("meal-accept").replaceChildren(node("span","Make shopping list"),node("span",count + " to buy","meal-cta-count"));
    }

    function purchaseOption(row) {
      const line = node("div",null,"meal-exception");
      const copy = node("div",null,"meal-exception-copy");
      copy.append(node("strong",row.text));
      if (row.status === "check" && row.pantryNote) copy.append(node("small","You listed “" + row.pantryNote + "”"));
      const toggle = button("",() => {
        if (overrides.has(row.signature)) overrides.delete(row.signature);
        else overrides.set(row.signature,"buy");
        syncToggle();
        updateShoppingTotal();
      });
      toggle.classList.add("meal-add","purchase-toggle");
      function syncToggle() {
        const added = statusOf(row) === "buy";
        toggle.textContent = added ? "Added" : "Add to list";
        toggle.setAttribute("aria-pressed",String(added));
        toggle.setAttribute("aria-label",toggle.textContent + " · " + row.text);
        toggle.title = added ? "Remove from the shopping list" : "Add to the shopping list";
      }
      syncToggle();
      line.append(copy,toggle);
      return line;
    }

    function renderDecisions() {
      const checks = rows.filter(row => row.status === "check");
      const staples = rows.filter(row => row.status === "staple");
      const optional = new Set([...checks,...staples].map(row => row.signature));
      for (const signature of overrides.keys()) if (!optional.has(signature)) overrides.delete(signature);
      const hint = checks.length ? "Assumed on hand. Add anything you’re running low on." : "Nothing needs checking for these dinners.";
      $("meal-decisions").replaceChildren(node("h3","Check at home"),node("p",hint,"field-help"),...checks.map(purchaseOption));
      $("meal-staples").hidden = !staples.length;
      $("meal-staples").replaceChildren(node("h3","Kitchen staples"),node("p","Add any staples you need to buy.","field-help"),...staples.map(purchaseOption));
      updateShoppingTotal();
      $("meal-accept").disabled = false;
    }
    function planKey() {
      return JSON.stringify([meals.map(m => m.id),pantry.map(p => [p.raw,p.name,p.confirmedIdentity])]);
    }
    function renderReview() {
      if (planKey() !== reviewKey) {
        limitStage(2);
        cancelReview();
        rows = M.decisions(meals,pantry);
      }
      renderDinners();
      showUnmatched();
    }
    async function openChecks() {
      openSubpage("meal-checks",() => $("meal-next"));
      const key = planKey();
      if (reviewKey === key) { renderDecisions(); return; }
      cancelReview();
      rows = M.decisions(meals,pantry);
      $("meal-check-status").textContent = "";
      if (canAssess && rows.some(row => !row.exact && row.status !== "staple")) {
        const task = new AbortController();
        reviewController = task;
        $("meal-accept").disabled = true;
        $("meal-accept").textContent = "Make shopping list";
        $("meal-decisions").replaceChildren();
        $("meal-staples").hidden = true;
        $("meal-check-status").textContent = "Checking your pantry against the selected dinners…";
        try {
          const result = await root.MealAI.assess(rows,pantry,task.signal);
          if (task.signal.aborted) return;
          rows = result;
          $("meal-check-status").textContent = "";
        } catch (error) {
          if (task.signal.aborted) return;
          $("meal-check-status").textContent = "Using basic shopping estimates. " + root.MealAI.errorMessage(error);
        } finally {
          if (reviewController === task) reviewController = null;
        }
      }
      reviewKey = key;
      renderDecisions();
      showUnmatched();
    }
    function recalculate() {
      matches.clear();
      meals = recommendDinners(meals.length,fixedMeals());
      renderReview();
    }
    function showUnmatched() {
      const matched = M.matchedPantry(book,pantry);
      for (const row of rows) for (const stock of row.stocks) matched.add(stock);
      const count = pantry.filter(stock => !matched.has(stock)).length;
      $("meal-unmatched").hidden = !count;
      $("meal-unmatched").textContent = count ? count + " unmatched" : "";
      const focused = $("meal-pantry-review").contains(document.activeElement) ? document.activeElement : null;
      for (const [stock,row] of pantryRows) {
        const list = matched.has(stock) ? $("pantry-matched-items") : $("pantry-unmatched-items");
        if (row.parentElement !== list) list.append(row);
      }
      for (const group of ["unmatched","matched"]) {
        const list = $("pantry-" + group + "-items");
        list.parentElement.hidden = !list.childElementCount;
        $("pantry-" + group + "-count").textContent = list.childElementCount;
      }
      if (focused && focused !== document.activeElement) focused.focus({preventScroll:true});
    }
    function renderPantry() {
      const names = [...new Set(book.flatMap(recipe=>recipe.lines.map(line=>M.displayProduct(line.name))))].sort();
      $("meal-products").replaceChildren(...names.map(name=>{const item=node("option");item.value=name;return item;}));
      $("pantry-matched-items").replaceChildren();
      $("pantry-unmatched-items").replaceChildren();
      pantryRows.clear();
      for (const stock of pantry) {
        const row = node("details",null,"pantry-item");
        const summary = node("summary"), name = node("span",M.displayProduct(stock.name),"pantry-name");
        const priority = node("span","Use soon","pantry-priority");
        priority.hidden = !stock.urgent;
        summary.append(name,priority);
        const form = node("form",null,"pantry-edit");
        const label = node("label","Cookbook ingredient","field");
        const input = node("input"); input.type = "text"; input.maxLength = 120;
        input.setAttribute("list","meal-products");
        input.placeholder = "Find an ingredient";
        label.append(input);
        const flag = node("label",null,"ingredient-line");
        const check = node("input"); check.type="checkbox";
        flag.append(check,node("span","Use soon"));
        const save = node("button","Save","secondary-button");
        save.type = "submit";
        const actions = node("div",null,"pantry-edit-actions");
        actions.append(flag,save);
        form.append(node("p","You listed “" + stock.raw + "”","field-help"),label,actions);
        row.append(summary,form);
        summary.addEventListener("click",() => {
          if (row.open) return;
          input.value = row.parentElement === $("pantry-matched-items") ? M.displayProduct(stock.name) : "";
          check.checked = stock.urgent;
        });
        form.addEventListener("submit",event => {
          event.preventDefault();
          const chosen = input.value.trim();
          if (chosen && chosen !== M.displayProduct(stock.name)) {
            Object.assign(stock,M.ingredient(stock.raw,{...stock, confirmed:true, name:chosen}));
            name.textContent = M.displayProduct(stock.name);
            overrides.clear();
          }
          stock.urgent = check.checked;
          priority.hidden = !stock.urgent;
          const previousGroup = row.parentElement;
          const neighbour = row.nextElementSibling || row.previousElementSibling;
          row.open = false;
          recalculate();
          const next = row.parentElement !== previousGroup && neighbour ? neighbour.querySelector("summary") : summary;
          next.focus({preventScroll:true});
        });
        pantryRows.set(stock,row);
      }
    }
    async function generate() {
      if (controller || $("meal-generate").disabled) return;
      const text = $("meal-pantry").value.trim();
      if (!text) { $("meal-status").textContent = "Enter what you have at home to plan meals."; $("meal-pantry").focus(); return; }
      const n = Number($("meal-nights").querySelector(":checked").value);
      const staples = getStaples();
      const recipes = planningRecipes();
      const inputKey = JSON.stringify([text,n,staples,recipes.map(recipe => recipe.id)]);
      if (generatedInput === inputKey) {
        setPhase("meal-review");
        $("shopping-title").focus();
        return;
      }
      const current = ++sequence;
      controller = new AbortController();
      $("meal-status").textContent = "Checking cookbook ingredients…";
      updateEntryControls();
      try {
        originals = new Map(recipes.map(recipe => [recipe.id,recipe]));
        const result = await root.MealAI.interpret(recipes,text,controller.signal, message => {
          if (sequence === current) $("meal-status").textContent = message;
        },entryIssue,staples);
        if (sequence !== current) return;
        book = result.book; pantry = result.pantry; matches.clear();
        if (!book.length) { $("meal-status").textContent = noRecipes; return; }
        cancelReview();
        locks.clear(); overrides.clear();
        meals = recommendDinners(n);
        $("meal-match-status").textContent = result.basic && entryIssue === "disconnected" ? "Basic matching active" : result.message || "";
        $("meal-match-notice").hidden = !$("meal-match-status").textContent;
        canAssess = !result.basic && result.allowCoverage !== false;
        $("meal-connection-settings").hidden = !result.settings;
        $("meal-dinners").replaceChildren();
        renderPantry(); renderReview();
        generatedInput = inputKey;
        $("meal-status").textContent = "";
        setPhase("meal-review");
        $("shopping-title").focus();
      } catch {
        if (sequence === current) $("meal-status").textContent = "Planning stopped. Your ingredients are still here.";
      } finally { if (sequence === current) stop(); }
    }
    $("meal-matches").addEventListener("click",() => openSubpage("meal-matches-view"));
    $("meal-next").addEventListener("click",openChecks);
    $("meal-add-dinner").addEventListener("click",() => chooseRecipe());
    $("meal-generate").addEventListener("click",generate);
    $("meal-replan").addEventListener("click",() => {
      const day = meals.findLastIndex((_,i)=>!locks.has(i));
      if (day < 0) return;
      meals = recommendDinners(meals.length,fixedMeals(),new Map([[day,meals[day].id]]));
      renderReview();
    });
    async function finish() {
      if (reviewController || reviewKey !== planKey()) return;
      const menu = meals.map(({ id,title })=>({ id,title }));
      const groceries = [];
      for (const [i,row] of rows.entries()) {
        const status = statusOf(row);
        if (status !== "buy") continue;
        const item = { id: "meal-"+i, text: row.text, have: false,
          sources: row.sources.map(({ recipeId,recipeTitle,originalText })=>({ recipeId,recipeTitle,originalText })) };
        // Where the entire recipe amount is wanted, give cleanup each original
        // component separately. A shortfall or a selected staple uses row.text.
        if (!row.exact && !row.sources[0].staple && row.text === row.required) {
          item.purchaseInputs = row.sources.map((line,index) => ({ text: line.raw, sources: [item.sources[index]] }));
        }
        groceries.push(item);
      }
      await accept(menu,groceries);
    }
    $("meal-accept").addEventListener("click",finish);
    $("meal-pantry").addEventListener("input",() => { limitStage(1); updateEntryControls(); });
    $("meal-nights").addEventListener("change",() => limitStage(1));
    return { start, clear, refreshEntry, returnToReview, openChecks, finish, back() { stop(); enterPantry(); $("meal-pantry").focus(); },
      connectionChanged() {
        generatedInput = "";
        if (reviewController) {
          cancelReview(); canAssess = false; reviewKey = planKey(); renderDecisions();
          $("meal-check-status").textContent = "AI connection changed. Using basic shopping estimates.";
        }
        if (controller) { stop(); $("meal-status").textContent="AI connection changed. Tap Plan meals to try again."; }
        if ($("shopping-dialog").open && !$("meal-entry").hidden) checkEntry();
      } };
  }
  root.MealUI = { create };
})(window);
