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
  function create({ getRecipes, setPhase, accept }) {
    let book = [], pantry = [], meals = [], rows = [], locks = new Set(), overrides = new Map();
    let reviewController, reviewKey = "", canAssess = false, matchMessage = "";
    let controller = null, sequence = 0;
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
      cancelReview();
      stop();
      book = []; pantry = []; meals = []; rows = []; locks.clear(); overrides.clear();
      $("meal-pantry").value = "";
      $("meal-status").textContent = "";
      $("meal-match-status").textContent = "";
      $("meal-nights").value = "3";
      for (const id of ["meal-pantry-review","meal-dinners","meal-decisions","meal-products"]) $(id).replaceChildren();
      $("meal-review").querySelector("details").open = false;

    }
    function start() {
      clear();
      setPhase("meal-entry");
      if (!getRecipes().some(recipe=>recipe.ingredients.some(g=>g.items.length))) {
        $("meal-status").textContent = "Add a recipe with ingredients to plan your dinners.";
        $("meal-generate").disabled = true;
      }
    }
    function fixedMeals(except, keepAll = false) {
      return new Map(meals.flatMap((r,i) => i !== except && (keepAll || locks.has(i)) ? [[i,r.id]] : []));
    }
    function renderDinners() {
      $("meal-dinners").replaceChildren(...meals.map((recipe,day) => {
        const li = node("li"), top = node("div",null,"meal-night"), actions = node("div",null,"meal-actions");
        top.append(node("small","Night " + (day+1) + (recipe.servings ? " · Serves " + recipe.servings : "")),node("h3",recipe.title));
        const lock = button(locks.has(day) ? "Locked" : "Lock", () => {
          if (locks.has(day)) locks.delete(day); else locks.add(day);
          renderDinners(); $("meal-dinners").children[day].querySelector("button").focus();
        }, "Lock " + recipe.title);
        lock.setAttribute("aria-pressed",String(locks.has(day)));
        const swap = button("Swap", () => {
          meals = M.recommend(book,pantry,meals.length,fixedMeals(day,true),new Map([[day,recipe.id]]));
          renderReview(); $("meal-dinners").children[day]?.querySelector("button:last-child")?.focus();
        }, "Swap " + recipe.title);
        swap.disabled = locks.has(day) || !book.some(r => r.id !== recipe.id &&
          (book.length < meals.length || !meals.some(other => other.id === r.id)));
        actions.append(lock,swap);
        const summary = M.nightSummary(rows,day,pantry,overrides);
        li.append(top,node("p",summary.uses,"meal-uses"));
        if (!reviewController) li.append(node("p","+" + summary.purchases + " to buy","meal-buys"));
        li.append(actions);
        return li;
      }));
      const replaceable = meals.length - locks.size;
      $("meal-replan").disabled = book.length < 2 || !replaceable ||
        (replaceable === 1 && meals.length === book.length);
    }
    function renderDecisions(focusStatus) {
      const previouslyOpen = new Map([...$("meal-decisions").children].map(group => [group.dataset.status,group.open]));
      const fragment = document.createDocumentFragment();
      for (const [status,label] of [["buy","To buy"],["check","Check at home"],["staple","Kitchen staples"],["covered","Covered"]]) {
        const entries = rows.filter(row => (overrides.get(row.signature) || row.status) === status);
        if (!entries.length) continue;
        const group = node("details",null,"meal-details");
        group.dataset.status = status;
        group.open = previouslyOpen.get(status) ?? (status === "check");
        group.append(node("summary",label + " · " + entries.length));
        for (const row of entries) {
          const line = node("div",null,"meal-row");
          line.append(node("strong",row.text));
          if (status === "check") line.append(node("p","You listed “" + row.pantryNote + "”","field-help"));
          const actions = node("div",null,"meal-actions");
          function move(title, next) {
            actions.append(button(title, () => {
              if (next === row.status) overrides.delete(row.signature);
              else overrides.set(row.signature,next);
              renderDinners(); renderDecisions(status);
            },title + " · " + row.name));
          }
          if (status === "check") { move("Have enough","covered"); move("Add to list","buy"); }
          if (status === "buy") move("Have it","covered");
          if (status === "staple") move("Add to list","buy");
          if (overrides.has(row.signature)) move("Undo",row.status);
          if (actions.childElementCount) line.append(actions);
          group.append(line);
        }
        fragment.append(group);
      }
      $("meal-decisions").replaceChildren(fragment);
      if (focusStatus) {
        const target = $("meal-decisions").querySelector('[data-status="' + focusStatus + '"] summary') ||
          $("meal-decisions").querySelector("summary");
        target?.focus({preventScroll:true});
      }
    }
    async function renderReview() {
      const key = JSON.stringify([meals.map(m => m.id),pantry.map(p => [p.raw,p.name])]);
      if (key === reviewKey) { renderDinners(); return; }
      cancelReview();
      reviewKey = key;
      rows = M.decisions(meals,pantry);
      const active = new Set(rows.map(row => row.signature));
      for (const key of overrides.keys()) if (!active.has(key)) overrides.delete(key);
      $("meal-match-status").textContent = matchMessage;
      if (canAssess && rows.some(row => !row.exact && row.status !== "staple")) {
        const task = new AbortController();
        reviewController = task;
        $("meal-accept").disabled = true;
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
    }
    function recalculate() {
      meals = M.recommend(book,pantry,meals.length,fixedMeals());
      renderReview();
    }
    function renderPantry() {
      const names = [...new Set(book.flatMap(recipe=>recipe.lines.map(line=>M.displayProduct(line.name))))].sort();
      $("meal-products").replaceChildren(...names.map(name=>{const item=node("option");item.value=name;return item;}));
      $("meal-pantry-review").replaceChildren(...pantry.map(stock => {
        const row = node("div",null,"meal-row");
        const label = node("label",stock.raw,"field");
        const input = node("input"); input.type = "text"; input.maxLength = 120; input.value = M.displayProduct(stock.name);
        input.setAttribute("list","meal-products");
        input.setAttribute("aria-label","Ingredient match for " + stock.raw);
        input.addEventListener("change",() => {
          if (!input.value.trim()) { input.value = M.displayProduct(stock.name); return; }
          const updated = M.ingredient(stock.raw,{ ...stock, confirmed: true, name: input.value.trim() });
          Object.assign(stock,updated,{ urgent: stock.urgent });
          overrides.clear();
          recalculate();
        });
        label.append(input);
        const flag = node("label",null,"ingredient-line");
        const check = node("input"); check.type="checkbox"; check.checked=stock.urgent;
        check.addEventListener("change",()=>{ stock.urgent=check.checked; recalculate(); });
        flag.append(check,node("span","Use soon"));
        row.append(label,flag);
        return row;
      }));
    }
    async function generate() {
      if (controller) return;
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
        const result = await root.MealAI.interpret(getRecipes(),text,controller.signal, message => {
          if (sequence === current) $("meal-status").textContent = message;
        });
        if (sequence !== current) return;
        book = result.book; pantry = result.pantry;
        if (!book.length) { $("meal-status").textContent="Add a recipe with ingredients to plan your dinners."; return; }
        locks.clear(); overrides.clear();
        meals = M.recommend(book,pantry,n);
        matchMessage = result.message || "";
        canAssess = !result.basic && result.allowCoverage !== false;
        $("meal-connection-settings").hidden = !result.settings;
        renderPantry(); renderReview();
        setPhase("meal-review");
        $("shopping-title").focus();
      } catch {
        if (sequence === current) $("meal-status").textContent = "Planning stopped. Your ingredients are still here.";
      } finally { if (sequence === current) stop(); }
    }
    $("meal-generate").addEventListener("click",generate);
    $("meal-replan").addEventListener("click",() => {
      const day = meals.findIndex((_,i)=>!locks.has(i));
      if (day < 0) return;
      meals = M.recommend(book,pantry,meals.length,fixedMeals(),new Map([[day,meals[day].id]]));
      renderReview();
    });
    $("meal-accept").addEventListener("click",async () => {
      const menu = meals.map(({ id,title })=>({ id,title }));
      const items = rows.flatMap((row,i) => {
        const status = overrides.get(row.signature) || row.status;
        if (status === "covered" || status === "staple") return [];
        return [{ id: "meal-"+i, text: row.text, needsCheck: status === "check", have: false,
          sources: row.sources.map(({ recipeId,recipeTitle,originalText })=>({ recipeId,recipeTitle,originalText })) }];
      });
      if (await accept(menu,items)) clear();
    });
    return { start, clear, back() { cancelReview(); stop(); setPhase("meal-entry"); $("meal-pantry").focus(); },
      connectionChanged() {
        if (reviewController) {
          cancelReview(); canAssess = false; renderDinners(); renderDecisions();
          $("meal-match-status").textContent = "AI connection changed. Using basic shopping estimates.";
        }
        if (controller) { stop(); $("meal-status").textContent="AI connection changed. Tap Plan meals to try again."; } } };
  }
  root.MealUI = { create };
})(window);
