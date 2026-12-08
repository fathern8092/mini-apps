/* Pure meal ranking and shopping decisions. All numerical evidence comes from the source text. */
(function (root) {
  "use strict";
  const shopping = root.RecipeShopping || require("./shopping.js");
  const urgent = /\b(?:use (?:up|soon|first)|using up|needs? using|going off|use by|wilting|expir\w+)\b/i;
  const supporting = /^(?:garlic|onion|salt|(?:black )?pepper|oil|olive oil|water|flour|sugar|chilli flakes|soy sauce|ground .+)$/i;
  const perishables = /\b(?:mushroom|aubergine|onion|leek|carrot|pepper|tomato|spinach|feta|paneer|milk|yoghurt|cream|egg|coriander|parsley|basil|chives|lettuce|celery|cucumber|courgette|lemon|lime|cheese|potato)\b/i;
  function identity(value) {
    return shopping.canonicalName(value).replace(/\b(?:finely |roughly |thinly )?(?:chopped|sliced|diced|grated)\b/g, "").trim();
  }
  function perishableCandidate(key) {
    return perishables.test(key) && !/\b(?:dried|ground|tinned|canned|powder)\b/.test(key);
  }
  function ingredient(raw, hint, title = "", first = false) {
    const text = raw.trim().replace(/^(?:[-•]\s*|(?:I(?:'ve| have)|we have|there is)\s+)/i, "");
    // Both forms give the same ingredient's amount. Keep the leading measure
    // and retain the exact source, including its alternate measure, for review.
    const cleaned = text.replace(/(\b(?:g|kg|oz|ml|lb|cups?)\b)\s*\(\s*[\d¼½¾⅓⅔][\d¼½¾⅓⅔./\s-]*\s*(?:g|kg|kilo|oz|ml|lb|cups?|sticks?)\s*\)/i, "$1")
      .replace(/(\d(?:g|kg|oz|ml|lb))\s*\(\s*[\d¼½¾⅓⅔][\d¼½¾⅓⅔./\s-]*\s*(?:g|kg|kilo|oz|ml|lb|cups?)\s*\)/i, "$1")
      .replace(/\s+(?:that (?:I )?need[s]? (?:to use|using)|(?:to )?use (?:up|soon|first)|needs? using|going off|wilting)\b.*$/i, "")
      .replace(/,\s*(?:cut into|finely chopped|roughly chopped|chopped|diced|sliced)(?:\s+[\d.]+(?:cm|mm|in)?(?:\s*\([^)]*\))?\s+(?:cubes|pieces|slices))?\s*$/i, "");
    const parsed = shopping.parseIngredient(cleaned);
    const loosePack = cleaned.match(/^(?:half (?:a |an )?|(?:a |an |one )?)(?:bag|block|tub|pack|punnet|packet)(?: of)?\s+(.+)$/i);
    const localName = loosePack?.[1] || parsed.name;
    let name = (hint?.name || localName).trim();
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
    const alternative = parsed.alternative || /\bor\b/i.test(text);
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
    return { raw, name, key, amount, confirmedIdentity, optional, alternative, role, perishable, urgent: hint?.urgent || urgent.test(raw), opaque: parsed.opaque,
      form: parsed.constraints.form, size: parsed.constraints.size };
  }

  function alternatives(line) {
    if (!line.alternative) return [];
    const match = line.raw.match(/^(.+?)\s*\(or\s+(.+)\)\s*$/i);
    const parts = match ? [match[1], ...match[2].split(/,?\s+or\s+/i)] : line.raw.split(/\s+or\s+/i);
    // Preparation choices ("crushed or finely grated") aren't product choices.
    if (parts.length < 2 || parts.length > 5 || parts.some(part => /[,;()]|\b(?:grated|sliced|finely|chopped|diced|peeled|crushed|garnish|using|desired)\b/i.test(part))) return [];
    const first = shopping.parseIngredient(parts[0]);
    return parts.map((part,i) => {
      let text = part.trim();
      if (i && !match && first.quantity && first.unit.key === "count" && !/\d/.test(text)) {
        const counted = shopping.amountText(first.quantity,first.unit) + " " + text;
        if (!shopping.parseIngredient(counted).opaque) text = counted;
      }
      return text;
    });
  }
  function localPantry(text) {
    // Preserve named mixtures when splitting an informal paragraph.
    return text.replace(/(garlic|ginger)\s+and\s+(ginger|garlic)\s+paste/gi, "$1 & $2 paste")
      .split(/[\n;,]+|\s+and\s+|[.!?]\s+(?=[a-z])/i).map(line => line.trim()).filter(Boolean).map(line => ingredient(line));
  }
  function catalogue(recipes, hints = new Map()) {
    return recipes.flatMap(recipe => {
      const lines = recipe.ingredients.flatMap(group => group.items).filter(text => text && !/^No ingredients added yet\.?$/i.test(text));
      if (!lines.length) return [];
      return [{ id: recipe.id, title: recipe.title, servings: recipe.servings, lines: lines.map((raw,i) => ingredient(raw, hints.get(raw), recipe.title, i === 0)) }];
    });
  }
  function matching(line, pantry) {
    return pantry.filter(stock => {
      const match = line.key === stock.key || (line.alternative && line.key.split(/\s+or\s+|\s*\/\s*/).includes(stock.key));
      if (!match) return false;
      const forms = [...line.form, ...stock.form];
      return ![["dried","fresh"],["ground","fresh"],["canned","fresh"],["cooked","uncooked"]].some(pair => pair.every(form => forms.includes(form)));
    });
  }
  function profile(recipe, pantry) {
    const hits = new Map(), purchases = new Map(), knownUses = new Map();
    for (const line of recipe.lines) {
      const stocks = matching(line, pantry);
      if (!stocks.length) {
        if (!line.optional) purchases.set(line.key, line.perishable ? 3 : 1);
        continue;
      }
      for (const stock of stocks) {
        const weight = { optional: 1, garnish: 1, regular: 5, main: 9 }[line.role] + (line.perishable ? 1 : 0);
        hits.set(stock.key, Math.max(hits.get(stock.key) || 0, weight));
        if (line.amount && stock.amount?.unit.key === line.amount.unit.key && stock.amount.min > 0 && !line.optional) {
          knownUses.set(stock.key, (knownUses.get(stock.key) || 0) + line.amount.min / stock.amount.min);
        }
      }
    }
    return { recipe, hits, purchases, knownUses };
  }
  function compare(a, b) {
    for (let i = 0; i < a.length; i++) if (a[i] !== b[i]) return b[i] - a[i];
    return 0;
  }
  function recommend(book, pantry, nights, fixed = new Map(), omit = new Map()) {
    if (!book.length) return [];
    const profiles = book.map(r => profile(r, pantry));
    const urgentKeys = new Set(pantry.filter(p => p.urgent).map(p => p.key));
    let beam = [{ meals: [], known: new Map(), counts: new Map(), hits: new Map(), buys: new Map(), score: [] }];
    for (let day = 0; day < nights; day++) {
      const next = [];
      const reserved = new Set([...fixed].filter(([night]) => night > day).map(([,id]) => id));
      for (const plan of beam) {
        for (const item of profiles) {
          const id = item.recipe.id;
          if ((fixed.has(day) && fixed.get(day) !== id) || omit.get(day) === id) continue;
          if (book.length >= nights && (plan.counts.has(id) || reserved.has(id))) continue;
          const count = (plan.counts.get(id) || 0) + 1;
          const counts = new Map(plan.counts).set(id, count);
          const hits = new Map(plan.hits), buys = new Map(plan.buys);
          for (const [key, value] of item.hits) hits.set(key, Math.max(value, hits.get(key) || 0));
          for (const [key, value] of item.purchases) buys.set(key, value);
          const urgentWeight = [...hits].reduce((sum,[key,v]) => sum + (urgentKeys.has(key) ? v : 0), 0);
          const known = new Map(plan.known);
          let reuse = 0;
          for (const [key, share] of item.knownUses) {
            known.set(key, (known.get(key) || 0) + share);
          }
          const largest = new Map(plan.largest);
          for (const [key,share] of item.knownUses) largest.set(key, Math.max(largest.get(key) || 0,share));
          for (const [key,share] of known) reuse += Math.min(1,share)-Math.min(1,largest.get(key));
          const timing = (plan.timing || 0) + [...item.hits.keys()].filter(key => urgentKeys.has(key) && !plan.hits.has(key)).length * (nights-day);
          const score = [counts.size, -Math.max(...counts.values()), urgentWeight, [...hits.values()].reduce((a,b)=>a+b,0),
            reuse, -[...buys.values()].reduce((a,b)=>a+b,0), timing];
          next.push({ meals: [...plan.meals,item.recipe], hits, buys, counts, known, largest, timing, score });
        }
      }
      // Orders of the same dinners have identical future options. Keep the
      // best urgent-first order before pruning the search.
      next.sort((a,b) => compare(a.score,b.score));
      const seen = new Set();
      beam = [];
      for (const candidate of next) {
        const key = JSON.stringify(candidate.meals.map(r=>r.id).sort());
        if (seen.has(key)) continue;
        seen.add(key); beam.push(candidate);
        if (beam.length === 10) break;
      }
    }
    return beam[0]?.meals || [];
  }
  function reason(recipe, pantry, earlier = []) {
    const { hits } = profile(recipe, pantry);
    const stocks = pantry.filter(p => hits.has(p.key)).sort((a,b) => Number(b.urgent)-Number(a.urgent) || hits.get(b.key)-hits.get(a.key));
    if (earlier.length && stocks.length) {
      const used = earlier.flatMap(meal => meal.lines);
      for (const stock of stocks) {
        const prior = used.filter(line => matching(line,[stock]).length);
        if (!prior.length) return "Uses " + stock.name + (stock.urgent ? " you want to use soon." : ".");
        const demand = total(prior);
        if (!demand || !stock.amount || demand.unit.key !== stock.amount.unit.key) {
          return "Also uses " + stock.name + ". Check the amount for these dinners together.";
        }
        if (demand.max < stock.amount.min) return "Also uses the remaining " + stock.name + ".";
      }
      return "Mostly uses groceries to buy.";
    }
    const first = stocks[0];
    return first ? "Uses " + first.name + (first.urgent ? " you want to use soon." : ".") : "Mostly uses groceries to buy.";
  }
  function total(lines) {
    const first = lines[0]?.amount;
    if (!first || lines.some(line => !line.amount || line.amount.unit.key !== first.unit.key || line.size !== lines[0].size)) return null;
    return { unit: first.unit, min: lines.reduce((n,l)=>n+l.amount.min,0), max: lines.reduce((n,l)=>n+l.amount.max,0) };
  }
  function decisions(meals, pantry, choices = new Map()) {
    const groups = new Map();
    for (const meal of meals) for (const original of meal.lines) {
      const choice = choices.get(original.raw);
      const line = choice && alternatives(original).includes(choice) ? { ...ingredient(choice), optional: original.optional } : original;
      const key = JSON.stringify([line.key, line.optional, line.alternative, line.form.includes("drained-weight")]);
      if (!groups.has(key)) groups.set(key, []);
      groups.get(key).push({ ...line, recipeId: meal.id, recipeTitle: meal.title, originalText: original.raw });
    }
    const balances = new Map();
    return [...groups].sort((a,b) => Number(a[1][0].optional) - Number(b[1][0].optional)).map(([id,lines]) => {
      const first = lines[0], demand = total(lines), stocks = matching(first,pantry);
      const name = first.name + (first.optional ? " (optional)" : "");
      function describe(amount) {
        let product = first.name;
        if (amount.unit.key === "count") {
          const single = shopping.canonicalName(product);
          if (amount.max === 1) product = single;
          else if (single !== product.toLowerCase() || /(?:aubergine|courgette|onion|carrot|egg|mushroom|pepper|lime|lemon|cucumber|tomato|potato|pitta|flatbread)$/.test(single)) {
            product = /(?:tomato|potato)$/.test(single) ? single + "es" : single + "s";
          }
        }
        if (first.size) product = first.size + " " + product;
        if (first.form.includes("drained-weight")) product += " (drained weight)";
        return shopping.amountText(amount,amount.unit) + " " + product + (first.optional ? " (optional)" : "");
      }
      const requirements = [...new Set(lines.map(line=>line.raw))].map(raw => {
        const count = lines.filter(line=>line.raw===raw).length;
        return count > 1 ? count + " × (" + raw + ")" : raw;
      }).join(" + ");
      const required = demand ? describe(demand) : requirements;
      const stock = total(stocks);
      let status = stocks.length ? "check" : "buy", text = required;
      if (stocks.length && !balances.has(first.key)) balances.set(first.key, stock && { ...stock });
      const available = balances.get(first.key);
      const sameWeightBasis = stocks.every(stock => stock.form.includes("drained-weight") === first.form.includes("drained-weight"));
      if (sameWeightBasis && stocks.length && demand && available && lines.every(line => line.confirmedIdentity) && stocks.every(stock => stock.confirmedIdentity) && !first.alternative && first.size === stocks[0].size && demand.unit.key === available.unit.key) {
        const min = Math.max(0,demand.min-available.max), max = Math.max(0,demand.max-available.min);
        status = max === 0 ? "covered" : "buy";
        if (max) text = describe({ ...demand,min,max });
        available.min = Math.max(0,available.min-demand.max);
        available.max = Math.max(0,available.max-demand.min);
      } else if (stocks.length) {
        // Ambiguous use may consume any of these stocks. Don't promise them twice.
        for (const stock of stocks) balances.set(stock.key,null);
      }
      const signature = JSON.stringify([id,required,lines.map(l=>l.raw).sort(),stocks.map(s=>s.raw).sort()]);
      return { id, signature, status, text, required, pantryNote: stocks.map(s=>s.raw).join(", "), sources: lines, name };
    });
  }
  const api = { ingredient, localPantry, catalogue, recommend, reason, decisions, identity, alternatives };
  root.MealModel = api;
  if (typeof module !== "undefined" && module.exports) module.exports = api;
})(globalThis);
