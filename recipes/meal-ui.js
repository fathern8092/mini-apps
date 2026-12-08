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
    let book = [], pantry = [], meals = [], rows = [], locks = new Set(), overrides = new Map(), choices = new Map();
    let controller = null, sequence = 0;
    function stop() {
      controller?.abort();
      controller = null;
      sequence++;
      $("meal-generate").disabled = false;
      $("meal-pantry").readOnly = false;
      $("meal-nights").disabled = false;
    }
    function clear() {
      stop();
      book = []; pantry = []; meals = []; rows = []; locks.clear(); overrides.clear(); choices.clear();
      $("meal-pantry").value = "";
      $("meal-status").textContent = "";
      $("meal-match-status").textContent = "";
      $("meal-nights").value = "3";
      for (const id of ["meal-pantry-review","meal-dinners","meal-decisions","meal-products"]) $(id).replaceChildren();
      $("meal-review").querySelector("details").open = false;
      $("meal-choices").open = false;
      $("meal-choices").querySelector("div").replaceChildren();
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
        li.append(top,node("p",M.reason(recipe,pantry,meals.slice(0,day)),"field-help"),actions);
        return li;
      }));
      const replaceable = meals.length - locks.size;
      $("meal-replan").disabled = book.length < 2 || !replaceable ||
        (replaceable === 1 && meals.length === book.length);
    }
    function renderDecisions() {
      rows = M.decisions(meals,pantry,choices);
      const active = new Set(rows.map(r=>r.signature));
      for (const key of overrides.keys()) if (!active.has(key)) overrides.delete(key);
      const fragment = document.createDocumentFragment();
      for (const [status,label] of [["check","Check at home"],["buy","To buy"],["covered","Covered"]]) {
        const entries = rows.filter(row => (overrides.get(row.signature) || row.status) === status);
        if (!entries.length) continue;
        const group = node("details",null,"meal-details");
        group.open = status === "check";
        group.append(node("summary",label + " · " + entries.length));
        for (const row of entries) {
          const line = node("div",null,"meal-row");
          line.append(node("strong",row.text));
          if (row.status === "check") {
            line.append(node("p","You listed “" + row.pantryNote + "”","field-help"));
            const actions = node("div",null,"meal-actions");
            const choices = status === "check" ? [["covered","Have enough"],["buy","Add to list"]] : [["check","Undo"]];
            for (const [value,title] of choices) actions.append(button(title, () => {
              if (value === "check") overrides.delete(row.signature); else overrides.set(row.signature,value);
              renderDecisions();
              $("meal-decisions").querySelector("summary")?.focus();
            },title + " · " + row.name));
            line.append(actions);
          }
          group.append(line);
        }
        fragment.append(group);
      }
      $("meal-decisions").replaceChildren(fragment);
    }
    function renderReview() {
      renderDinners();
      const controls = new Map();
      for (const line of meals.flatMap(meal => meal.lines)) {
        const options = M.alternatives(line);
        if (!options.length || controls.has(line.raw)) continue;
        const label = node("label",line.raw,"field meal-row");
        const select = node("select");
        const either = node("option","Leave as a choice"); either.value = "";
        select.append(either,...options.map(text=>{const option=node("option",text);option.value=text;return option;}));
        select.value = choices.get(line.raw) || "";
        select.addEventListener("change",()=>{
          if (select.value) choices.set(line.raw,select.value); else choices.delete(line.raw);
          renderDecisions();
        });
        label.append(select); controls.set(line.raw,label);
      }
      for (const key of choices.keys()) if (!controls.has(key)) choices.delete(key);
      $("meal-choices").hidden = !controls.size;
      $("meal-choices").querySelector("div").replaceChildren(...controls.values());
      renderDecisions();
    }
    function recalculate() {
      meals = M.recommend(book,pantry,meals.length,fixedMeals());
      renderReview();
    }
    function renderPantry() {
      const names = [...new Set(book.flatMap(recipe=>recipe.lines.map(line=>line.name)))].sort();
      $("meal-products").replaceChildren(...names.map(name=>{const item=node("option");item.value=name;return item;}));
      $("meal-pantry-review").replaceChildren(...pantry.map(stock => {
        const row = node("div",null,"meal-row");
        const label = node("label",stock.raw,"field");
        const input = node("input"); input.type = "text"; input.maxLength = 120; input.value = stock.name;
        input.setAttribute("list","meal-products");
        input.setAttribute("aria-label","Ingredient match for " + stock.raw);
        input.addEventListener("change",() => {
          if (!input.value.trim()) { input.value = stock.name; return; }
          const updated = M.ingredient(stock.raw,{ ...stock, confirmed: true, name: input.value.trim() });
          Object.assign(stock,updated,{ urgent: stock.urgent });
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
        locks.clear(); overrides.clear(); choices.clear();
        meals = M.recommend(book,pantry,n);
        $("meal-match-status").textContent = result.message || "";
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
        if (status === "covered") return [];
        return [{ id: "meal-"+i, text: row.text, needsCheck: status === "check", have: false,
          sources: row.sources.map(({ recipeId,recipeTitle,originalText })=>({ recipeId,recipeTitle,originalText })) }];
      });
      if (await accept(menu,items)) clear();
    });
    return { start, clear, back() { stop(); setPhase("meal-entry"); $("meal-pantry").focus(); },
      connectionChanged() { if (controller) { stop(); $("meal-status").textContent="AI connection changed. Tap Plan meals to try again."; } } };
  }
  root.MealUI = { create };
})(window);
