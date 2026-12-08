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
  function create({ getRecipes, setPhase, accept, recipeThumbnail, recipeMetadata }) {
    let book = [], pantry = [], meals = [], rows = [], locks = new Set(), overrides = new Map();
    let reviewController, reviewKey = "", canAssess = false, matchMessage = "";
    let controller = null, sequence = 0;
    let entryController = null, entryIssue = "";
    let originals = new Map(), reviewScroll = 0, inspectedDay = null;
    const pantryRows = new Map();
    function stop() {
      controller?.abort();
      controller = null;
      sequence++;
      $("meal-generate").disabled = false;
      $("meal-pantry").readOnly = false;
      $("meal-nights").disabled = false;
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
      stop();
      book = []; pantry = []; meals = []; rows = []; locks.clear(); overrides.clear();
      $("meal-pantry").value = "";
      $("meal-status").textContent = "";
      $("meal-match-status").textContent = "";
      $("meal-nights").value = "3";
      pantryRows.clear();
      for (const id of ["pantry-matched-items","pantry-unmatched-items","meal-dinners","meal-decisions","meal-products"]) $(id).replaceChildren();
      originals.clear();
      $("meal-inspect-body").replaceChildren();
      inspectedDay = null; reviewScroll = 0;

    }
    function entryMode(issue, pending = false) {
      entryIssue = issue;
      const basic = Boolean(issue);
      const hint = issue === "disconnected" ? "AI isn’t connected." : root.MealAI.errorMessage({reason:issue});
      $("meal-entry-hint").textContent = pending ? "Checking AI connection…" : basic
        ? hint + " For basic matching, enter short ingredients separated by commas, such as 2 aubergines, feta, garlic."
        : "AI can match a pantry note to your cookbook. Mention anything you want to use first.";
      $("meal-entry-settings").hidden = !basic;
      $("meal-generate").classList.toggle("ai-primary",!basic && !pending);
      $("meal-generate").querySelector("svg").toggleAttribute("hidden",basic || pending);
      const hasRecipes = getRecipes().some(recipe => recipe.ingredients.some(g => g.items.length));
      $("meal-generate").disabled = pending || !hasRecipes;
      if (!hasRecipes) $("meal-status").textContent = "Add a recipe with ingredients to plan your dinners.";
    }
    async function checkEntry() {
      entryController?.abort();
      const connection = root.MiniAppsConnection?.read();
      if (!connection) { entryMode("disconnected"); return; }
      const task = new AbortController();
      entryController = task;
      entryMode("",true);
      try {
        const issue = await root.MealAI.checkConnection(connection,task.signal);
        if (!task.signal.aborted) entryMode(issue);
      } catch (error) { if (!task.signal.aborted) entryMode("service"); }
      finally { if (entryController === task) entryController = null; }
    }
    function enterPantry() {
      setPhase("meal-entry");
      checkEntry();
    }
    function start() {
      clear();
      enterPantry();
    }
    function fixedMeals(except, keepAll = false) {
      return new Map(meals.flatMap((r,i) => i !== except && (keepAll || locks.has(i)) ? [[i,r.id]] : []));
    }
    function openSubpage(phase, day = null) {
      inspectedDay = day;
      reviewScroll = $("meal-review").querySelector(".sheet-body").scrollTop;
      setPhase(phase);
      $("shopping-title").focus({ preventScroll:true });
    }
    function returnToReview() {
      setPhase("meal-review");
      const target = inspectedDay === null ? $("meal-matches") : $("meal-dinners").children[inspectedDay]?.querySelector(".meal-open");
      $("meal-review").querySelector(".sheet-body").scrollTop = reviewScroll;
      (target || $("shopping-title")).focus({ preventScroll:true });
    }
    function inspect(recipe, day) {
      const body = $("meal-inspect-body");
      body.dataset.cardColor = recipe.cardColor || "";
      const meta = node("div",null,"card-meta");
      meta.append(...recipeMetadata(recipe,recipe.tags));
      body.replaceChildren(node("h3",recipe.title,"recipe-title"),meta);
      if (recipe.photo) {
        const photo = new Image();
        photo.alt = recipe.photo.alt || recipe.title;
        photo.className = "recipe-photo";
        photo.addEventListener("error",() => { photo.hidden = true; },{ once:true });
        photo.src = recipe.photo.src;
        body.append(photo);
      }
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
      openSubpage("meal-inspect",day);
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
        const night = node("small","Night " + (day+1));
        night.id = "meal-night-" + day;
        meta.id = "meal-meta-" + day;
        open.setAttribute("aria-describedby",night.id + " " + meta.id);
        title.append(night,node("span",recipe.title,"card-title"),meta);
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
        const swap = button("Swap", () => {
          meals = M.recommend(book,pantry,meals.length,fixedMeals(day,true),new Map([[day,recipe.id]]));
          renderReview(); $("meal-dinners").children[day]?.querySelector(".meal-swap")?.focus();
        }, "Swap " + recipe.title);
        swap.classList.add("meal-swap");
        swap.disabled = locks.has(day) || !book.some(r => r.id !== recipe.id &&
          (book.length < meals.length || !meals.some(other => other.id === r.id)));
        actions.append(lock,swap);
        const summary = M.nightSummary(rows,day,pantry,overrides);
        const footer = node("div",null,"meal-card-footer");
        if (!reviewController) footer.append(node("span","+" + summary.purchases + " to buy","meal-buys"));
        footer.append(actions);
        li.append(heading,node("p",summary.uses,"meal-uses"),footer);
        return li;
      }));
      const replaceable = meals.length - locks.size;
      $("meal-replan").disabled = book.length < 2 || !replaceable ||
        (replaceable === 1 && meals.length === book.length);
    }
    function statusOf(row) { return overrides.get(row.signature) || row.status; }
    function renderDecisions(focusIndex) {
      const buyCount = rows.filter(row => statusOf(row) === "buy").length;
      const checks = rows.filter(row => row.status === "check");
      const container = $("meal-decisions");
      container.replaceChildren();
      const remaining = checks.filter(row => statusOf(row) === "check").length;
      const count = node("span",buyCount + " to buy","meal-cta-count");
      if (remaining) count.append(node("small",remaining + " to check"));
      $("meal-accept").replaceChildren(node("span","Make shopping list"),count);
      if (!checks.length) return;
      container.append(node("h3","Check at home"),node("p",remaining ?
        remaining + (remaining === 1 ? " item can" : " items can") + " be checked later in Shopping list." :
        "All checks resolved.","field-help"));
      for (const [index,row] of checks.slice(0,2).entries()) {
        const line = node("div",null,"meal-exception");
        const copy = node("div",null,"meal-exception-copy");
        copy.append(node("strong",row.text));
        const status = statusOf(row);
        copy.append(node("small",status === "check" ? "You listed “" + row.pantryNote + "”" :
          status === "buy" ? "Added to shopping list" : "Already have"));
        const actions = node("div",null,"meal-actions");
        function action(label, next, style) {
          const control = button(label,() => {
            if (next === row.status) overrides.delete(row.signature);
            else overrides.set(row.signature,next);
            renderDinners(); renderDecisions(index);
          },label + " · " + row.name);
          control.classList.add(style);
          actions.append(control);
        }
        if (status === "check") {
          action("Have it","covered","meal-ghost");
          action("Add to list","buy","meal-add");
        } else action("Undo","check","meal-ghost");
        line.append(copy,actions);
        container.append(line);
      }
      if (focusIndex !== undefined) container.querySelectorAll(".meal-exception")[focusIndex]?.querySelector("button")?.focus({preventScroll:true});
    }
    async function renderReview() {
      const key = JSON.stringify([meals.map(m => m.id),pantry.map(p => [p.raw,p.name,p.confirmedIdentity])]);
      if (key === reviewKey) { renderDinners(); return; }
      cancelReview();
      reviewKey = key;
      rows = M.decisions(meals,pantry);
      const active = new Set(rows.map(row => row.signature));
      for (const key of overrides.keys()) if (!active.has(key)) overrides.delete(key);
      $("meal-match-status").textContent = matchMessage;
      if (canAssess && rows.some(row => !row.exact && row.status !== "staple")) {
        showUnmatched();
        const task = new AbortController();
        reviewController = task;
        $("meal-accept").disabled = true;
        $("meal-accept").textContent = "Checking shopping list…";
        $("meal-decisions").replaceChildren();
        $("meal-match-status").textContent = "Checking what you have for these dinners…";
        renderDinners();
        try {
          const result = await root.MealAI.assess(rows,pantry,task.signal);
          if (task.signal.aborted) return;
          rows = result;
          $("meal-match-status").textContent = matchMessage;
        } catch (error) {
          if (task.signal.aborted) return;
          $("meal-match-status").textContent = "Using basic shopping estimates. " + root.MealAI.errorMessage(error);
        } finally {
          if (reviewController === task) { reviewController = null; $("meal-accept").disabled = false; }
        }
      }
      renderDinners();
      renderDecisions();
      showUnmatched();
    }
    function recalculate() {
      meals = M.recommend(book,pantry,meals.length,fixedMeals());
      renderReview();
    }
    function showUnmatched() {
      const matched = M.matchedPantry(book,pantry);
      for (const row of rows) for (const stock of row.stocks) matched.add(stock);
      const count = pantry.filter(stock => !matched.has(stock)).length;
      $("meal-unmatched").hidden = !count;
      $("meal-unmatched").textContent = count ? count + " unmatched" : "";
      const slot = count ? $("meal-match-warning") : $("meal-plan-tools");
      if ($("meal-matches").parentElement !== slot) slot.append($("meal-matches"));
      $("meal-match-warning").hidden = !count;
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
      const n = Number($("meal-nights").value);
      const current = ++sequence;
      controller = new AbortController();
      $("meal-status").textContent = "Checking cookbook ingredients…";
      $("meal-generate").disabled = true;
      $("meal-pantry").readOnly = true;
      $("meal-nights").disabled = true;
      try {
        const recipes = getRecipes();
        originals = new Map(recipes.map(recipe => [recipe.id,recipe]));
        const result = await root.MealAI.interpret(recipes,text,controller.signal, message => {
          if (sequence === current) $("meal-status").textContent = message;
        },entryIssue);
        if (sequence !== current) return;
        book = result.book; pantry = result.pantry;
        if (!book.length) { $("meal-status").textContent="Add a recipe with ingredients to plan your dinners."; return; }
        cancelReview();
        locks.clear(); overrides.clear();
        meals = M.recommend(book,pantry,n);
        matchMessage = result.message || "";
        canAssess = !result.basic && result.allowCoverage !== false;
        $("meal-connection-settings").hidden = !result.settings;
        $("meal-dinners").replaceChildren();
        renderPantry(); renderReview();
        setPhase("meal-review");
        $("shopping-title").focus();
      } catch {
        if (sequence === current) $("meal-status").textContent = "Planning stopped. Your ingredients are still here.";
      } finally { if (sequence === current) stop(); }
    }
    $("meal-matches").addEventListener("click",() => openSubpage("meal-matches-view"));
    $("meal-generate").addEventListener("click",generate);
    $("meal-replan").addEventListener("click",() => {
      const day = meals.findIndex((_,i)=>!locks.has(i));
      if (day < 0) return;
      meals = M.recommend(book,pantry,meals.length,fixedMeals(),new Map([[day,meals[day].id]]));
      renderReview();
    });
    $("meal-accept").addEventListener("click",async () => {
      const menu = meals.map(({ id,title })=>({ id,title }));
      const groceries = [], staples = [];
      for (const [i,row] of rows.entries()) {
        const status = statusOf(row);
        if (status === "covered") continue;
        const item = { id: "meal-"+i, text: row.text, needsCheck: status === "check", have: false,
          pantryNote: status === "check" ? row.pantryNote : "",
          sources: row.sources.map(({ recipeId,recipeTitle,originalText })=>({ recipeId,recipeTitle,originalText })) };
        (status === "staple" ? staples : groceries).push(item);
      }
      if (await accept(menu,groceries,staples)) clear();
    });
    return { start, clear, returnToReview, back() { cancelReview(); stop(); enterPantry(); $("meal-pantry").focus(); },
      connectionChanged() {
        if (reviewController) {
          cancelReview(); canAssess = false; renderDinners(); renderDecisions();
          $("meal-match-status").textContent = "AI connection changed. Using basic shopping estimates.";
        }
        if (controller) { stop(); $("meal-status").textContent="AI connection changed. Tap Plan meals to try again."; }
        if ($("shopping-dialog").open && !$("meal-entry").hidden) checkEntry();
      } };
  }
  root.MealUI = { create };
})(window);
