/* Pure meal ranking and shopping decisions. All numerical evidence comes from the source text. */
(function (root) {
  "use strict";
  const shopping = root.RecipeShopping || require("./shopping.js");
  const urgent = /\b(?:use (?:(?:those|these|it|them) )?(?:up|soon|first)|using up|needs? using|going off|go(?:ing)? (?:a (?:bit|little) )?soft|on (?:their|its) last legs|use by|wilting|expir\w+)\b/i;
  const supporting = /^(?:garlic|onion|salt|(?:black )?pepper|oil|olive oil|water|flour|sugar|chilli flakes|soy sauce|ground .+)$/i;
  const perishables = /\b(?:mushroom|aubergine|onion|leek|carrot|pepper|tomato|spinach|feta|paneer|milk|yoghurt|cream|egg|coriander|parsley|basil|chives|lettuce|celery|cucumber|courgette|lemon|lime|cheese|potato)\b/i;
  function identity(value) {
    return shopping.canonicalName(value).replace(/\b(chive|shallot)s\b/g, "$1").replace(/\b(?:finely |roughly |thinly )?(?:chopped|sliced|diced|grated)\b/g, "")
      .replace(/\bgreek[- ]style yoghurt\b/g, "greek yoghurt").replace(/^chilli crisp oil$/, "chilli crisp").replace(/\s+/g," ").trim();
  }
  function perishableCandidate(key) {
    return perishables.test(key) && !/\b(?:dried|ground|tinned|canned|powder)\b/.test(key);
  }
  function pantryWording(raw) {
    return raw.trim().replace(/^(?:(?:in (?:the|my|our) (?:cupboard|fridge|pantry)(?:[, ]+|$))|(?:also|plus|and)\s+|(?:(?:I|we)(?:['’]ve| have)?\s+)?(?:have(?: got)?|got)\s+|there(?: is| are|['’]s)\s+)+/i, "")
      .replace(/\s+(?:(?:(?:that|which) (?:are|is) )?(?:(?:starting to )?go(?:ing)? (?:a (?:bit|little) )?soft|on (?:their|its) last legs))\b.*$/i, "")
      .replace(/\s+left[.!]?$/i, "").replace(/^a (?:bit|little) of\s+/i, "")
      .replace(/^(\d+) or (\d+)\b/i, "$1–$2")
      .replace(/^(?:a|an) (?:pack|block|bag|tub|punnet) of (.+?)\s*\(((?:about |approx\.? )?\d+(?:\.\d+)?\s*(?:g|kg|oz|ml|l))\)$/i, "$2 $1")
      .replace(/^(a|an) (?:big|small|large) (?=(?:pack|block|bag|tub|punnet) of )/i, "$1 ");
  }
  function ingredient(raw, hint, title = "", first = false) {
    const text = (title ? raw.trim() : pantryWording(raw)).replace(/^[-•]\s*/, "");
    // Both forms give the same ingredient's amount. Keep the leading measure
    // and retain the exact source, including its alternate measure, for review.
    const shoppingText = shopping.shoppingWording(text);
    const cleaned = shoppingText.replace(/^a couple (?:of )?/i, "2 ")
      .replace(/^(\d+) blocks?\s*\((\d+)\s*g?\s*[–-]\s*(\d+)\s*g\)\s+/i, (match, packs, low, high) => Number(packs)*low + "–" + Number(packs)*high + " g ")
      .replace(/(\b(?:g|kg|oz|ml|lb|cups?)\b)\s*\(\s*[\d¼½¾⅓⅔][\d¼½¾⅓⅔./\s-]*\s*(?:g|kg|kilo|oz|ml|lb|cups?|sticks?)\s*\)/i, "$1")
      .replace(/(\d(?:g|kg|oz|ml|lb))\s*\(\s*[\d¼½¾⅓⅔][\d¼½¾⅓⅔./\s-]*\s*(?:g|kg|kilo|oz|ml|lb|cups?)\s*\)/i, "$1")
      .replace(/\s+(?:that (?:I )?need[s]? (?:to use|using)|(?:to )?use (?:up|soon|first)|needs? using|going off|wilting)\b.*$/i, "")
      .replace(/,\s*(?:cut into|finely chopped|roughly chopped|chopped|diced|sliced)(?:\s+[\d.]+(?:cm|mm|in)?(?:\s*\([^)]*\))?\s+(?:cubes|pieces|slices))?\s*$/i, "");
    const parsed = shopping.parseIngredient(cleaned);
    const loosePack = cleaned.match(/^(?:half (?:a |an )?|(?:a |an |one )?)(?:bag|block|tub|pack|punnet|packet)(?: of)?\s+(.+)$/i);
    const localName = loosePack?.[1] || parsed.name;
    let name = (hint?.name || localName).trim();
    if ((parsed.canonicalName === "garlic" && parsed.unit.key === "clove" && /^garlic (?:cloves?|clothes)$/i.test(name)) ||
        (parsed.canonicalName === "celery" && parsed.unit.key === "stalk" && /^celery (?:stalks?|sticks?|ribs?)$/i.test(name))) name = parsed.name;
    for (const form of parsed.constraints.form) {
      if (form === "canned" && !/\b(?:canned|tinned)\b/i.test(name)) name = "tinned " + name;
      if (["ground","dried","fresh","frozen"].includes(form) && !name.toLowerCase().includes(form)) name = form + " " + name;
    }
    const key = identity(name) || name.toLowerCase();
    const sameProduct = candidate => identity(candidate).replace(/^canned /,"") === key.replace(/^canned /,"");
    // A semantic suggestion can recommend a dinner even when a local parse
    // cannot corroborate the product. It cannot silently cover that purchase.
    const confirmedIdentity = !hint || hint.confirmed === true || sameProduct(localName);
    const optional = parsed.optional || hint?.role === "optional" || /\bif (?:the |using|desired)/i.test(text);
    const alternative = parsed.alternative || /\bor\b/i.test(cleaned);
    const role = optional ? "optional" : hint?.role || (/\b(?:for garnish|to garnish|to serve)\b/i.test(text) ? "garnish" :
      (title && identity(title).split(/\W+/).includes(key)) || (first && perishableCandidate(key) && !supporting.test(key)) ? "main" : "regular");
    const perishable = hint?.perishable ?? perishableCandidate(key);
    let amount = null;
    if (parsed.quantity && !parsed.quantity.approximate && !alternative && !loosePack &&
        !["unknown","loose"].includes(parsed.unit.kind) && !parsed.notes.some(note => /extra|more|few|little|taste/.test(note))) {
      amount = { ...parsed.quantity, unit: parsed.unit };
      if (parsed.unit.package) {
        const { amount: size, unit } = parsed.unit.package;
        amount = { min: amount.min * size, max: amount.max * size, unit: { key: unit, label: unit, kind: unit === "g" ? "mass" : "volume" } };
      } else if (parsed.unit.kind === "pack") amount = null;
    }
    return { raw, shoppingText, name, key, amount, confirmedIdentity, optional, alternative, role, perishable, urgent: hint?.urgent || urgent.test(raw), opaque: parsed.opaque,
      form: parsed.constraints.form, size: parsed.constraints.size };
  }

  function localPantry(text) {
    // Preserve named mixtures when splitting an informal paragraph.
    return text.split(/[\n;,]+|\s+and\s+(?!(?:ginger|garlic)\s+paste\b)|[.!?]\s+(?=[a-z])/i)
      .map(line => line.trim()).filter(line => pantryWording(line)).map(line => ingredient(line));
  }
  function catalogue(recipes, hints = new Map()) {
    return recipes.flatMap(recipe => {
      const lines = recipe.ingredients.flatMap(group => group.items).filter(text => text && !/^No ingredients added yet\.?$/i.test(text) && !shopping.isTapWater(text));
      if (!lines.length) return [];
      return [{ id: recipe.id, title: recipe.title, servings: recipe.servings, lines: lines.map((raw,i) => ingredient(raw, hints.get(raw), recipe.title, i === 0)) }];
    });
  }
  function matching(line, pantry) {
    return pantry.filter(stock => {
      // A generic pantry entry is a candidate for a specified variety. Only
      // identical products can be subtracted without checking that variety.
      const generic = line.key.replace(/^(?:unsalted |salted |crunchy |smooth )+(?=(?:peanut )?butter$)/,"");
      const match = line.key === stock.key || generic === stock.key || (line.alternative && line.key.split(/\s+or\s+|\s*\/\s*/).includes(stock.key));
      if (!match) return false;
      return compatibleSupply(line,stock);
    });
  }
  function compatibleSupply(line, stock) {
    const forms = new Set([...line.form,...stock.form]);
    if ([["dried","fresh"],["ground","fresh"],["canned","fresh"],["cooked","uncooked"]].some(pair => pair.every(form => forms.has(form)))) return false;
    const needsFruit = (/^(?:whole |fresh )?(?:lemon|lime)$/.test(line.key) && !/\bjuice\b/i.test(line.raw)) || /\b(?:wedges?|zest)\b/i.test(line.raw);
    return !(needsFruit && /\b(?:lemon|lime) juice\b/i.test(stock.raw) && !/\b(?:wedges?|zest)\b/i.test(stock.raw));
  }
  function rankRecipes(book, getMatch) {
    return book.map(recipe => {
      const match = getMatch(recipe);
      const urgent = match.rows.filter(row => row.status !== "staple" && row.stocks.some(stock => stock.urgent)).length;
      return { recipe, fraction: match.fraction, urgent };
    }).sort((a,b) => (b.fraction ?? -1) - (a.fraction ?? -1) ||
      b.urgent - a.urgent || a.recipe.title.localeCompare(b.recipe.title) || a.recipe.id.localeCompare(b.recipe.id));
  }
  function recommend(book, pantry, nights, fixed = new Map(), omit = new Map(), getMatch = recipe => recipeMatch(recipe,pantry)) {
    if (!book.length) return [];
    const ranked = rankRecipes(book,getMatch);
    const meals = Array(nights).fill(null);
    const uses = new Map(book.map(recipe => [recipe.id,0]));
    for (const [day,id] of fixed) {
      const recipe = book.find(candidate => candidate.id === id);
      if (recipe && day >= 0 && day < nights) {
        meals[day] = recipe;
        uses.set(id,uses.get(id) + 1);
      }
    }
    let openNights = meals.filter(meal => !meal).length;
    const avoid = new Set(omit.values());
    for (let day = 0; day < nights; day++) {
      if (meals[day]) continue;
      // Reserve locked dinners and use each recipe before repeating it.
      const leastUsed = Math.min(...uses.values());
      const pool = ranked.filter(({ recipe }) => uses.get(recipe.id) === leastUsed);
      const positive = pool.filter(item => item.fraction > 0);
      let choices = positive.length ? positive : pool.filter(item => item.fraction === pool[0].fraction);
      if (avoid.size) {
        const alternatives = choices.filter(({ recipe }) => !avoid.has(recipe.id));
        // A request for suggestions must never trade a positive match for zero.
        if (alternatives.length >= openNights || (!positive.length && alternatives.length)) choices = alternatives;
      }
      const selected = choices.length > 1 && choices[0].fraction === 0 ? choices[Math.floor(Math.random() * choices.length)] : choices[0];
      meals[day] = selected.recipe;
      uses.set(selected.recipe.id,leastUsed + 1);
      openNights--;
    }
    if (nights > book.length) {
      // Once repeats are necessary, still show the strongest unlocked nights first.
      const scores = new Map(ranked.map(item => [item.recipe.id,item.fraction ?? -1]));
      const open = meals.filter((_,day) => !fixed.has(day)).sort((a,b) => scores.get(b.id) - scores.get(a.id));
      let index = 0;
      return meals.map((meal,day) => fixed.has(day) ? meal : open[index++]);
    }
    return meals;
  }
  function displayProduct(name, single = false) {
    const endings = { tomato: "tomatoes", potato: "potatoes", leaf: "leaves", chilli: "chillies" };
    return name.replace(/\b(aubergine|bean|carrot|chickpea|chilli|chive|clove|courgette|cucumber|egg|flatbread|leek|lemon|lentil|lime|mushroom|onion|pea|pitta|potato|seed|shallot|tomato|leaf)$/i,
      word => single ? word : endings[word.toLowerCase()] || word + "s");
  }
  function nightSummary(rows, day, pantry, overrides) {
    const used = new Set();
    let purchases = 0;
    for (const row of rows) {
      if (row.sources.some(source => source.day === day)) {
        for (const stock of row.stocks) used.add(stock);
      }
      if (row.buyDay === day && (overrides.get(row.signature) || row.status) === "buy") purchases++;
    }
    const ordered = pantry.filter(stock => used.has(stock)).sort((a,b) => Number(b.urgent)-Number(a.urgent));
    const names = [...new Set(ordered.map(stock => displayProduct(stock.name) + (stock.urgent ? " (use soon)" : "")))];
    return { uses: names.length ? "Uses " + names.join(", ") : "No matches from your pantry", purchases };
  }
  // Use whole citrus as one supply for all its fresh preparations. A bottle
  // of juice cannot supply wedges, so the relationship is directional.
  function citrusSupply(line, pantry) {
    if (line.alternative) return null;
    const raw = line.raw.toLowerCase();
    const fruit = raw.match(/\b(lemon|lime)s?\b/)?.[1];
    if (!fruit) return null;
    // A composite such as "tahini with lemon juice" still needs tahini.
    const words = raw.match(/[a-z]+/g) || [];
    const citrusWords = /^(?:lemons?|limes?|juice[ds]?|wedges?|zest(?:ed)?|rind|and|of|the|a|half|one|two|fresh(?:ly)?|squeezed|grated|finely|cut|into|to|for|serve|serving|taste|slices?|sliced|whole|small|large|medium|tbsp|tsp|tablespoons?|teaspoons?|ml|cups?)$/;
    if (!words.every(word => citrusWords.test(word))) return null;
    return pantry.find(stock => stock.key.replace(/^(?:whole |fresh )+/,"") === fruit);
  }

  function kitchenStaple(raw) {
    if (!shopping.isOmittedStaple(raw)) return "";
    if (/^\s*salt\s+(?:and|&)\s+(?:freshly ground\s+)?(?:black\s+)?pepper(?:,?\s+to taste)?\s*$/i.test(raw)) return "salt and pepper";
    if (/\b(?:or|and)\b|[&+]/i.test(raw)) return raw;
    if (/\boils?\b/i.test(raw)) {
      const oil = raw.replace(/\s*\((?:rapeseed|canola)\)/ig,"").match(/\b((?:extra[ -]virgin )?olive|vegetable|sunflower|rapeseed|canola|neutral|cooking) oil\b/i);
      return oil ? oil[0].toLowerCase() : /^oil$/i.test(shopping.parseIngredient(raw).name) ? "cooking oil" : "";
    }
    if (/\bwater\b/i.test(raw)) return raw;
    if (/\b(?:celery|garlic|onion|smoked) salt\b/i.test(raw)) return "";
    if (/\bsalt\b/i.test(raw)) return "salt";
    if (/\bwhite\s+pepper\b/i.test(raw)) return "white pepper";
    if (/\bpeppercorns?\b/i.test(raw)) return shopping.parseIngredient(raw).name;
    return /\bpepper\b/i.test(raw) ? "black pepper" : raw;
  }
  function total(lines) {
    const first = lines[0]?.amount;
    if (!first || lines.some(line => !line.amount || line.amount.unit.key !== first.unit.key || line.size !== lines[0].size)) return null;
    return { unit: first.unit, min: lines.reduce((n,l)=>n+l.amount.min,0), max: lines.reduce((n,l)=>n+l.amount.max,0) };
  }
  function decisions(meals, pantry) {
    const groups = new Map();
    for (const [day,meal] of meals.entries()) for (const original of meal.lines) {
      const staple = kitchenStaple(original.raw);
      const fruit = citrusSupply(original,pantry);
      const key = fruit?.key || original.key;
      const staples = staple === "salt and pepper" ? ["salt","black pepper"] : [staple];
      for (const label of staples) {
        const line = { ...original, key, fruit: fruit?.key.replace(/^(?:whole |fresh )+/,""), staple: label, day, recipeId: meal.id, recipeTitle: meal.title, originalText: original.raw };
        const group = JSON.stringify(label ? ["staple",label] : [key, line.optional, line.alternative && line.raw, line.form.includes("drained-weight")]);
        if (!groups.has(group)) groups.set(group, []);
        groups.get(group).push(line);
      }
    }
    const balances = new Map();
    return [...groups].sort((a,b) => Number(a[1][0].optional) - Number(b[1][0].optional)).map(([id,lines]) => {
      const first = lines[0], demand = total(lines), stocks = matching(first,pantry);
      const name = (first.staple || displayProduct(first.name)) + (first.optional ? " (optional)" : "");
      function describe(amount) {
        const single = amount.unit.key === "count" && amount.max <= 1;
        const productName = first.fruit && amount.unit.key === "count" ? first.fruit : first.name;
        let product = displayProduct(single ? identity(productName) : productName, single);
        if (amount.unit.key === "clove" && /^garlic$/i.test(product)) product = "of garlic";
        if (first.size) product = first.size + " " + product;
        if (first.form.includes("drained-weight")) product += " (drained weight)";
        return shopping.amountText(amount,amount.unit) + " " + product + (first.optional ? " (optional)" : "");
      }
      const requirements = [...new Set(lines.map(line=>line.shoppingText))].map(text => {
        const count = lines.filter(line=>line.shoppingText===text).length;
        return count > 1 ? count + " × (" + text + ")" : text;
      }).join(" · ");
      let required = first.staple || (demand && !first.alternative ? describe(demand) : requirements);
      if (!demand && !first.staple && !first.alternative && lines.every(line => line.amount && line.size === first.size) && !first.fruit) {
        const units = [...new Set(lines.map(line => line.amount.unit.key))];
        const subtotals = units.map(key => total(lines.filter(line => line.amount.unit.key === key)));
        required = [first.size, name].filter(Boolean).join(" ") + " · " + subtotals.map(amount => shopping.amountText(amount,amount.unit)).join(" + ");
      }
      const stock = total(stocks);
      let status = stocks.length ? "check" : "buy", text = required, exact = false, buyDay = first.day;
      if (stocks.length && !balances.has(first.key)) balances.set(first.key, stock && { ...stock });
      const available = balances.get(first.key);
      const sameWeightBasis = stocks.every(stock => stock.form.includes("drained-weight") === first.form.includes("drained-weight"));
      if (first.staple) {
        status = "staple";
      } else if (sameWeightBasis && stocks.length && demand && available && lines.every(line => line.confirmedIdentity) && stocks.every(stock => stock.confirmedIdentity && stock.key === first.key) && !first.alternative && first.size === stocks[0].size && demand.unit.key === available.unit.key) {
        exact = true;
        let remaining = available.min;
        for (const line of lines) {
          remaining -= line.amount.max;
          if (remaining < 0) { buyDay = line.day; break; }
        }
        const min = Math.max(0,demand.min-available.max), max = Math.max(0,demand.max-available.min);
        status = max === 0 ? "covered" : "buy";
        if (max) text = describe({ ...demand,min,max });
        available.min = Math.max(0,available.min-demand.max);
        available.max = Math.max(0,available.max-demand.min);
      } else if (first.fruit && available?.unit.key === "count" && !first.optional) {
        // Juice of two whole fruits is a count even if a further garnish has no
        // amount. Report the proven minimum without estimating a wedge yield.
        let needed = 0;
        for (const line of lines) {
          if (line.fruit !== first.fruit || line.amount?.unit.key !== "count") continue;
          const before = needed;
          needed += line.amount.min;
          if (before <= available.max && needed > available.max) buyDay = line.day;
        }
        if (needed > available.max) {
          exact = true;
          status = "buy";
          const missing = needed - available.max;
          text = "At least " + describe({min:missing, max:missing, unit:available.unit});
          available.min = available.max = 0;
        } else {
          balances.set(first.key,null);
        }
      } else if (stocks.length) {
        // Ambiguous use may consume any of these stocks. Don't promise them twice.
        for (const stock of stocks) balances.set(stock.key,null);
      }
      const exhausted = exact && available.max === 0;
      const weightUncertain = !sameWeightBasis && demand && stock && demand.unit.key === stock.unit.key && stock.max <= demand.max;
      const signature = JSON.stringify([id,required,lines.map(l=>l.raw).sort(),stocks.map(s=>s.raw).sort()]);
      return { id, signature, status, text, required, exact, exhausted, weightUncertain, buyDay, stocks, pantryNote: stocks.map(s=>s.raw).join(", "), sources: lines, name };
    });
  }
  // Compare recipes individually. Only the later menu-wide check allocates shared stock.
  function recipeMatch(recipe, pantry) {
    const rows = decisions([recipe], pantry);
    const ingredients = rows.filter(row => row.status !== "staple");
    const matched = ingredients.filter(row => row.status === "covered" || row.status === "check").length;
    const fraction = ingredients.length ? matched / ingredients.length : null;
    return { rows, matched, total: ingredients.length, fraction,
      percent: fraction === null ? null : Math.round(100 * fraction) };
  }
  function matchedPantry(book, pantry) {
    const matched = new Set();
    for (const recipe of book) for (const line of recipe.lines) {
      for (const stock of matching(line,pantry)) matched.add(stock);
      const fruit = citrusSupply(line,pantry);
      if (fruit) matched.add(fruit);
    }
    return matched;
  }
  const api = { ingredient, localPantry, catalogue, recommend, nightSummary, decisions, identity, displayProduct, compatibleSupply, matchedPantry, recipeMatch, rankRecipes };
  root.MealModel = api;
  if (typeof module !== "undefined" && module.exports) module.exports = api;
})(globalThis);
