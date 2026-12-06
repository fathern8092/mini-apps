/* DOM-free shopping-list parsing and arithmetic. An AI may group and categorize
   source IDs, but it never supplies quantities or removes an ingredient. */
(function (root) {
  "use strict";

  const CATEGORY_RANK = new Map(["produce", "meat", "dairy", "bread_eggs", "cupboard", "alcohol", "frozen"].map((category, index) => [category, index]));
  const FRACTIONS = { "¼": "1/4", "½": "1/2", "¾": "3/4", "⅐": "1/7", "⅑": "1/9", "⅒": "1/10", "⅓": "1/3", "⅔": "2/3", "⅕": "1/5", "⅖": "2/5", "⅗": "3/5", "⅘": "4/5", "⅙": "1/6", "⅚": "5/6", "⅛": "1/8", "⅜": "3/8", "⅝": "5/8", "⅞": "7/8" };
  const WORD_NUMBERS = { a: 1, an: 1, one: 1, two: 2, three: 3, four: 4, five: 5, six: 6, seven: 7, eight: 8, nine: 9, ten: 10, half: .5, quarter: .25 };
  const UNIT_WORDS = {
    g: ["mass", "g", 1], gram: ["mass", "g", 1], grams: ["mass", "g", 1], gramme: ["mass", "g", 1], grammes: ["mass", "g", 1],
    kg: ["mass", "g", 1000], kilogram: ["mass", "g", 1000], kilograms: ["mass", "g", 1000],
    ml: ["volume", "ml", 1], millilitre: ["volume", "ml", 1], millilitres: ["volume", "ml", 1], milliliter: ["volume", "ml", 1], milliliters: ["volume", "ml", 1],
    l: ["volume", "ml", 1000], litre: ["volume", "ml", 1000], litres: ["volume", "ml", 1000], liter: ["volume", "ml", 1000], liters: ["volume", "ml", 1000],
    tsp: ["spoon", "tsp", 1], tsps: ["spoon", "tsp", 1], teaspoon: ["spoon", "tsp", 1], teaspoons: ["spoon", "tsp", 1],
    tbsp: ["spoon", "tbsp", 1], tbs: ["spoon", "tbsp", 1], tbsps: ["spoon", "tbsp", 1], tablespoon: ["spoon", "tbsp", 1], tablespoons: ["spoon", "tbsp", 1],
    cup: ["cup", "cup", 1], cups: ["cup", "cup", 1],
    oz: ["imperial-mass", "oz", 1], ounce: ["imperial-mass", "oz", 1], ounces: ["imperial-mass", "oz", 1],
    lb: ["imperial-mass", "oz", 16], lbs: ["imperial-mass", "oz", 16], pound: ["imperial-mass", "oz", 16], pounds: ["imperial-mass", "oz", 16],
    clove: ["count", "clove", 1], cloves: ["count", "clove", 1], head: ["count", "head", 1], heads: ["count", "head", 1],
    bunch: ["count", "bunch", 1], bunches: ["count", "bunch", 1], handful: ["loose", "handful", 1], handfuls: ["loose", "handful", 1],
    pinch: ["loose", "pinch", 1], pinches: ["loose", "pinch", 1], sprig: ["count", "sprig", 1], sprigs: ["count", "sprig", 1],
    stalk: ["count", "stalk", 1], stalks: ["count", "stalk", 1], stick: ["count", "stick", 1], sticks: ["count", "stick", 1],
    slice: ["count", "slice", 1], slices: ["count", "slice", 1], leaf: ["count", "leaf", 1], leaves: ["count", "leaf", 1],
    tin: ["pack", "tin", 1], tins: ["pack", "tin", 1], can: ["pack", "tin", 1], cans: ["pack", "tin", 1],
    jar: ["pack", "jar", 1], jars: ["pack", "jar", 1], packet: ["pack", "packet", 1], packets: ["pack", "packet", 1],
    pack: ["pack", "pack", 1], packs: ["pack", "pack", 1], bag: ["pack", "bag", 1], bags: ["pack", "bag", 1], bottle: ["pack", "bottle", 1], bottles: ["pack", "bottle", 1]
  };
  const SINGULARS = { onions: "onion", aubergines: "aubergine", courgettes: "courgette", tomatoes: "tomato", potatoes: "potato", carrots: "carrot", lemons: "lemon", limes: "lime", cucumbers: "cucumber", eggs: "egg", apples: "apple", bananas: "banana", mushrooms: "mushroom", peppers: "pepper", chillies: "chilli", chilies: "chilli", beans: "bean", chickpeas: "chickpea", peas: "pea", lentils: "lentil", pomegranates: "pomegranate", seeds: "seed", leaves: "leaf", cloves: "clove", pittas: "pitta", flatbreads: "flatbread" };
  const ALIASES = [
    [/\beggplants?\b/g, "aubergine"], [/\bzucchinis?\b/g, "courgette"],
    [/\b(?:scallions?|green onions?)\b/g, "spring onion"], [/\bcilantro\b/g, "coriander"],
    [/\bgarbanzo beans?\b/g, "chickpea"], [/\byogurts?\b/g, "yoghurt"],
    [/\btinned\b/g, "canned"], [/\bchili\b/g, "chilli"], [/\bpitas?\b/g, "pitta"],
    [/\b(?:all[- ]purpose|all purpose) flour\b/g, "plain flour"],
    [/\bconfectioners[’']? sugar\b/g, "icing sugar"], [/\bpowdered sugar\b/g, "icing sugar"],
    [/\bbaking soda\b/g, "bicarbonate of soda"], [/\bextra[- ]virgin\b/g, "extra virgin"]
  ];
  const PREP = /^(?:(?:finely|roughly|thinly|thickly|freshly|very|well|coarsely)\s+)*(?:cut\b|chopped\b|diced\b|sliced\b|minced\b|grated\b|crumbled\b|crushed\b|peeled\b|rinsed\b|washed\b|drained\b|deseeded\b|seeded\b|beaten\b|melted\b|softened\b|shredded\b|halved\b|quartered\b|trimmed\b)/i;
  const SIZE = /^(small|medium|large)\s+/i;
  // An implicit count has no unit token to validate. Limit that grammar to
  // recognisable countable ingredients and harmless preparation adjectives.
  // Everything else stays as an opaque original line, not a guessed count.
  const COUNT_NOUNS = ["onion", "aubergine", "courgette", "tomato", "potato", "carrot", "lemon", "lime", "cucumber", "egg", "apple", "banana", "mushroom", "bell pepper", "pepper", "chilli", "pomegranate", "pitta", "flatbread", "capsicum", "shallot", "avocado", "orange", "pear", "peach", "apricot", "plum", "beetroot", "turnip", "parsnip", "radish", "leek", "celeriac", "cauliflower", "broccoli", "cabbage", "garlic", "squash", "sweet potato", "bay leaf", "egg yolk", "egg white", "yolk", "date", "fig", "strawberry", "raspberry", "blueberry", "olive", "asparagus spear"];
  const COUNT_ADJECTIVES = "(?:(?:red|yellow|white|black|green|brown|spring|sweet|baby|fresh|ripe|unripe|whole|organic|free-range|chopped|diced|sliced|peeled|minced|crushed|grated|finely|roughly|thinly|very) )*";
  const COUNT_NAME = new RegExp("^" + COUNT_ADJECTIVES + "(?:" + COUNT_NOUNS.join("|") + ")s?$");
  const plural = word => ({ leaf: "leaves", bunch: "bunches", pinch: "pinches" }[word] || word + "s");
  const clean = value => String(value || "").replace(/\s+/g, " ").trim();
  const folded = value => clean(value).normalize("NFKD").replace(/[\u0300-\u036f]/g, "").toLowerCase();

  function normalizeNumbers(value) {
    return value.replace(/[¼½¾⅐⅑⅒⅓⅔⅕⅖⅗⅘⅙⅚⅛⅜⅝⅞]/g, (fraction, offset, whole) => (/\d/.test(whole[offset - 1] || "") ? " " : "") + FRACTIONS[fraction]);
  }

  function scalar(value) {
    let match = value.match(/^(\d+)\s+(\d+)\s*\/\s*(\d+)/);
    if (match) return Number(match[3]) ? { value: Number(match[1]) + Number(match[2]) / Number(match[3]), length: match[0].length } : null;
    match = value.match(/^(\d+)\s*\/\s*(\d+)/);
    if (match) return Number(match[2]) ? { value: Number(match[1]) / Number(match[2]), length: match[0].length } : null;
    match = value.match(/^(?:\d+(?:\.\d+)?|\.\d+)/);
    if (match) return { value: Number(match[0]), length: match[0].length };
    match = value.match(/^(a|an|one|two|three|four|five|six|seven|eight|nine|ten|half|quarter)\b/i);
    return match ? { value: WORD_NUMBERS[match[1].toLowerCase()], length: match[0].length } : null;
  }

  function readQuantity(value) {
    const first = scalar(value);
    if (!first || !Number.isFinite(first.value) || first.value < 0 || first.value > 1000000) return null;
    let rest = value.slice(first.length), end = first.value;
    const separator = rest.match(/^\s*(?:[–—-]|to\b)\s*/i);
    if (separator) {
      const second = scalar(rest.slice(separator[0].length));
      if (!second || second.value < first.value || second.value > 1000000) return null;
      end = second.value; rest = rest.slice(separator[0].length + second.length);
    }
    return { quantity: { min: first.value, max: end, approximate: false }, rest: rest.trimStart() };
  }

  function readUnit(value) {
    // Fluid ounces must not be mistaken for mass ounces.
    const fluid = value.match(/^(?:fl\.?\s*oz|fluid ounces?)\b\.?\s*/i);
    if (fluid) return { unit: { kind: "imperial-volume", key: "fl oz", label: "fl oz" }, factor: 1, rest: value.slice(fluid[0].length) };
    const match = value.match(/^([a-z]+)\b\.?\s*/i), definition = match && UNIT_WORDS[match[1].toLowerCase()];
    if (!definition) return null;
    return { unit: { kind: definition[0], key: definition[1], label: definition[1] }, factor: definition[2], rest: value.slice(match[0].length) };
  }

  function canonicalName(value) {
    let name = folded(value).replace(/[’']/g, "").replace(/\s*&\s*/g, " and ");
    for (const [pattern, replacement] of ALIASES) name = name.replace(pattern, replacement);
    name = name.replace(/\b[a-z]+\b/g, word => SINGULARS[word] || word);
    return clean(name.replace(/[.;]+$/, ""));
  }

  function displayName(value) {
    const name = clean(value);
    return name ? name[0].toUpperCase() + name.slice(1) : "Ingredient";
  }

  function confidentCountName(value) {
    return canonicalName(value).split(/\s+(?:or|and\/or)\s+|\s*\/\s*/).every(part => COUNT_NAME.test(part));
  }

  function unresolvedAmount(value) {
    // A number, multiplier, measurement word or extra quantity left in the
    // ingredient name means parsing was partial. The whole source must survive.
    return /[\d×¼½¾⅓⅔⅛⅜⅝⅞]|\b(?:one|two|three|four|five|six|seven|eight|nine|ten|half|quarter|dozen|pints?|gallons?|quarts?|dessertspoons?|teaspoons?|tablespoons?|tsps?|tbsps?|tbs|grams?|kilograms?|ml|litres?|liters?|ounces?|pounds?|cups?|heaped|heaping|rounded|level|scant|generous|about|approximately|approx|roughly|plus|extra|more)\b/i.test(value);
  }

  function constraints(name, unit, size, usage, prep) {
    const key = canonicalName(name);
    const form = (key.match(/\b(?:fresh|dried|dry|frozen|canned|ground|whole|powder|paste|puree|purée|cooked|uncooked|raw|concentrate)\b/g) || []).map(word => word === "dry" ? "dried" : word === "purée" ? "puree" : word);
    if (unit.kind === "pack" && unit.label === "tin") form.push("canned");
    if (/\b(?:cooked|uncooked|raw)\b/i.test(prep)) form.push(...(folded(prep).match(/\b(?:cooked|uncooked|raw)\b/g) || []));
    if (unit.kind === "mass" && /\bdrained\b/i.test(prep)) form.push("drained-weight");
    const variant = key.match(/\b(?:red|yellow|white|black|green|brown|spring|sweet|smoked|salted|unsalted|light|dark|balsamic|cider|coconut|almond|oat|goat|buffalo|vegan|dairy-free|gluten-free|self-raising|plain|extra virgin)\b/g) || [];
    return { form: [...new Set(form)].sort(), variant: [...new Set(variant)].sort(), size, usage };
  }

  function parseIngredient(text) {
    const original = clean(text);
    let value = normalizeNumbers(original), optional = /\b(?:optional|if using|if desired)\b/i.test(value), notes = [], usage = "", size = "", prep = "", approximate = false, opaque = false;
    value = clean(value.replace(/\(?\b(?:(?:very\s+)?optional|if using|if desired)\b\)?/gi, "").replace(/[,;]\s*$/, ""));
    const usageMatch = value.match(/^(juice|zest)\s+of\s+/i);
    if (usageMatch) { usage = usageMatch[1].toLowerCase(); value = value.slice(usageMatch[0].length); }
    const approx = value.match(/^(?:about|approximately|approx\.?|roughly|~)\s*/i);
    if (approx) { approximate = true; value = value.slice(approx[0].length); }
    const extra = value.match(/^(extra|a little|some|a few|a splash|a drizzle|to taste)\s+(?:of\s+)?/i);
    if (extra) { notes.push(extra[1].toLowerCase()); value = value.slice(extra[0].length); }
    const parts = value.split(/,\s*/), last = parts.slice(1);
    if (last.length && last.every(part => PREP.test(part) || /^(?:to taste|for serving|to serve|for garnish|plus (?:more|extra).*)$/i.test(part))) {
      value = parts[0]; prep = last.filter(part => PREP.test(part)).join(", ");
      notes.push(...last.filter(part => !PREP.test(part)));
    }
    // A comma between digits may be a decimal or a thousands separator. Leave
    // that entire amount untouched rather than applying a locale guess.
    const ambiguousComma = /^\d+,\d/.test(value);
    let parsed = ambiguousComma ? null : readQuantity(value), quantity = parsed ? parsed.quantity : null;
    if (parsed) value = parsed.rest;
    let unit = { kind: "count", key: "count", label: "" };
    const leadingSize = quantity && value.match(SIZE);
    if (leadingSize) { size = leadingSize[1].toLowerCase(); value = value.slice(leadingSize[0].length); }
    if (quantity && quantity.max <= 1) value = value.replace(/^(?:a|an)\s+/i, "");
    // 2 × 400 g tins, 2 (400g) tins, and 2 400g tins.
    if (quantity) {
      const packText = value.replace(/^(?:[x×]\s*|\(\s*)/, "");
      const packSize = readQuantity(packText);
      const packUnit = packSize && readUnit(packSize.rest);
      const container = packUnit && readUnit(packUnit.rest.replace(/^\)\s*/, ""));
      if (packSize && packSize.quantity.min === packSize.quantity.max && packUnit && ["mass", "volume"].includes(packUnit.unit.kind) && container?.unit.kind === "pack") {
        const amount = packSize.quantity.min * packUnit.factor;
        unit = { ...container.unit, key: "pack:" + container.unit.label + ":" + amount + ":" + packUnit.unit.label, package: { amount, unit: packUnit.unit.label } };
        value = container.rest;
      } else {
        const found = readUnit(value);
        if (found) {
          unit = found.unit; value = found.rest;
          quantity.min *= found.factor; quantity.max *= found.factor;
          // A leading size immediately followed by a container means one pack.
          const onePack = ["mass", "volume"].includes(unit.kind) && readUnit(value);
          if (onePack && onePack.unit.kind === "pack" && quantity.min === quantity.max && /^(?:tin|can|jar|packet|pack|bag|bottle)\b/i.test(value)) {
            unit = { ...onePack.unit, key: "pack:" + onePack.unit.label + ":" + quantity.min + ":" + unit.label, package: { amount: quantity.min, unit: unit.label } };
            quantity = { min: 1, max: 1, approximate }; value = onePack.rest;
          }
          // Also accept "1 tin (400g) chickpeas" and "1 tin chickpeas (400g)".
          if (unit.kind === "pack" && !unit.package) {
            const sizeMatch = value.match(/^\(([^)]+)\)\s*(.*)$/) || value.match(/^(.*?)\s*\(([^)]+)\)$/);
            if (sizeMatch) {
              const leading = value.startsWith("("), sizeText = leading ? sizeMatch[1] : sizeMatch[2];
              const packSize = readQuantity(sizeText), packUnit = packSize && readUnit(packSize.rest);
              if (packSize && packSize.quantity.min === packSize.quantity.max && packUnit && ["mass", "volume"].includes(packUnit.unit.kind) && !packUnit.rest.trim()) {
                const amount = packSize.quantity.min * packUnit.factor;
                unit = { ...unit, key: "pack:" + unit.label + ":" + amount + ":" + packUnit.unit.label, package: { amount, unit: packUnit.unit.label } };
                value = leading ? sizeMatch[2] : sizeMatch[1];
              }
            }
          }
        }
      }
    } else {
      const sized = value.match(SIZE);
      const found = readUnit(sized ? value.slice(sized[0].length) : value);
      if (found && ["loose", "count", "pack"].includes(found.unit.kind)) {
        if (sized) size = sized[1].toLowerCase();
        unit = found.unit; quantity = { min: 1, max: 1, approximate: false }; value = found.rest;
      }
    }
    value = clean(value.replace(/^of\s+/i, ""));
    // Preserve size, but make garlic clove order consistent with "1 clove garlic".
    const sized = value.match(SIZE);
    if (sized && unit.kind === "count") { size = sized[1].toLowerCase(); value = value.slice(sized[0].length); }
    if (unit.key === "count") {
      const garlic = value.match(/^garlic\s+cloves?\b\s*/i);
      if (garlic) { unit = { kind: "count", key: "clove", label: "clove" }; value = "garlic" + value.slice(garlic[0].length); }
    }
    const trailingSize = value.match(/\s*\((small|medium|large)\)\s*$/i);
    if (trailingSize) {
      if (size && size !== trailingSize[1].toLowerCase()) opaque = true;
      else { size = trailingSize[1].toLowerCase(); value = value.slice(0, trailingSize.index).trim(); }
    }
    // Unknown or malformed amounts retain their whole ingredient line.
    const amountPrep = prep.replace(/\broughly\s+(?=(?:chopped|diced|sliced|cut|grated|crushed)\b)/gi, "");
    // A quantity shared by several ingredients cannot be reassigned to one
    // component. Likewise, product mixtures keep their complete description.
    const composite = /\band\b(?!\/or)|\bwith\b|[&+,]/i.test(value);
    if (!value || (!parsed && /^\d/.test(value)) || unresolvedAmount(value) || unresolvedAmount(amountPrep) || composite || quantity && (extra || unit.key === "count" && !confidentCountName(value))) opaque = true;
    if (opaque) {
      value = original; quantity = null; unit = { kind: "unknown", key: "unknown", label: "" };
      notes = []; usage = ""; size = ""; prep = "";
    }
    if (quantity) quantity.approximate ||= approximate;
    const alternative = /\band\/or\b|\bor\b|[a-z]\s*\/\s*[a-z]/i.test(value);
    const name = clean(value.replace(/[.;]+$/, "")), canonical = canonicalName(name);
    const limits = constraints(name, unit, size, usage, prep);
    return { text: original, name, canonicalName: canonical, quantity, unit, optional, alternative, opaque, notes: [...new Set(notes)], constraints: limits };
  }

  function prepare(recipes) {
    if (!Array.isArray(recipes) || !recipes.length || recipes.length > 50) throw new Error("Choose between 1 and 50 recipes.");
    const sources = [], recipeTitles = [], recipeIds = new Set();
    for (const recipe of recipes) {
      if (!recipe || typeof recipe.id !== "string" || typeof recipe.title !== "string" || !Array.isArray(recipe.ingredients)) throw new Error("A selected recipe has no valid ingredient list.");
      if (recipeIds.has(recipe.id)) throw new Error("A recipe was selected more than once.");
      recipeIds.add(recipe.id); recipeTitles.push(recipe.title);
      for (const group of recipe.ingredients) {
        if (!group || !Array.isArray(group.items)) throw new Error("A recipe has an invalid ingredient group.");
        for (const raw of group.items) {
          if (typeof raw !== "string" || !raw.trim() || raw.length > 4000) throw new Error("An ingredient line is empty or too long.");
          // This common unquantified pair is safely split; shared quantities and
          // all "or"/"and-or" choices remain untouched.
          const seasonings = raw.match(/^\s*salt\s+(?:and|&)\s+(?:freshly ground\s+)?(?:black\s+)?pepper(\s*,\s*to taste)?\s*$/i);
          const lines = seasonings ? ["Salt" + (seasonings[1] || ""), (/black/i.test(raw) ? "Black pepper" : "Pepper") + (seasonings[1] || "")] : [raw];
          for (const line of lines) {
            if (sources.length >= 2000) throw new Error("Choose fewer recipes for one shopping list.");
            sources.push({ id: "s" + (sources.length + 1), recipeId: recipe.id, recipeTitle: recipe.title, groupTitle: clean(group.title), originalText: raw, ...parseIngredient(line) });
          }
        }
      }
    }
    if (!sources.length) throw new Error("The selected recipes have no ingredients.");
    return { sources, recipeTitles };
  }

  function safetyKey(source) {
    return JSON.stringify([source.optional, source.opaque, source.constraints.form, source.constraints.variant, source.constraints.size, source.constraints.usage]);
  }

  function family(name) {
    const words = canonicalName(name);
    return ["aubergine", "courgette", "onion", "garlic", "chickpea", "lentil", "cucumber", "lemon", "lime", "tomato", "carrot", "potato", "mushroom", "egg", "feta", "tahini", "cumin", "paprika", "coriander", "parsley", "mint", "basil", "rice", "flour", "yoghurt", "milk", "butter", "sugar", "vinegar", "molasses", "salt", "pepper", "chilli", "oil"].find(word => new RegExp("\\b" + word + "\\b").test(words)) || "";
  }

  // Conservative local aisle classification. Used immediately, and for a
  // rejected AI merge; unknown items default to cupboard rather than vanish.
  function inferCategory(source) {
    const name = canonicalName(source.name);
    const raw = folded(source.text);
    const form = source.constraints.form;
    if (form.includes("frozen") || /\b(?:frozen|deep[- ]frozen|ice cream|sorbet)\b/.test(raw)) return "frozen";
    if (/\b(?:vinegar|cooking spray|oil|sauce|paste|puree|molasses|stock|bouillon|seasoning|spice|flakes|powder|breadcrumbs?|flour|pasta|rice|sugar|salt|black pepper|white pepper|peppercorns?|cumin|paprika|turmeric|cinnamon|nutmeg|cardamom|tahini|mustard|jam|marmalade|syrup|honey|cocoa|chocolate|baking soda|bicarbonate|baking powder|celery seed|sesame seed|coriander seed|fennel seed)\b/.test(name)) return "cupboard";
    if (/\b(?:wine|beer|lager|ale|cider|brandy|rum|vodka|gin|whisky|whiskey|sherry|sake|vermouth|liqueur|tequila|champagne|prosecco)\b/.test(name)) return "alcohol";
    if (source.unit.label === "tin" || form.includes("canned") || /\b(?:tinned|canned|tin|tins|can|cans|preserved|pickled|dried|dehydrated|shelf[- ]stable|condensed milk|evaporated milk)\b/.test(raw) || form.includes("dried")) return "cupboard";
    if (/\b(?:milk|cream|cheese|feta|yoghurt|butter|cheddar|parmesan|mozzarella|ricotta|halloumi|mascarpone|paneer|kefir|creme fraiche|quark|ghee)\b/.test(name) && !/\b(?:peanut|almond butter|coconut milk|coconut cream)\b/.test(name)) return "dairy";
    if (/\b(?:egg|eggs|bread|flatbread|pitta|loaf|loaves|bagels?|buns?|tortillas?|wraps?|croissants?|naan|rolls?)\b/.test(name)) return "bread_eggs";
    if (/\b(?:chicken|beef|pork|lamb|turkey|duck|bacon|ham|sausages?|steaks?|salmon|cod|tuna|fish|prawns?|shrimp|seafood|mussels?|scallops?|trout|haddock|mince|anchovies|sardines|crab|lobster)\b/.test(name)) return "meat";
    if (/\b(?:onion|aubergine|courgette|tomato|potato|carrot|lemon|lime|cucumber|apple|banana|mushroom|bell pepper|chilli|pomegranate|capsicum|shallots?|avocados?|oranges?|pears?|peaches?|apricots?|plums?|beetroot|turnips?|parsnips?|radishes?|leeks?|celeriac|cauliflower|broccoli|cabbage|garlic|squash|dates?|figs?|strawberr(?:y|ies)|raspberr(?:y|ies)|blueberr(?:y|ies)|asparagus|fennel|celery|ginger|lettuce|spinach|kale|rocket|salad|grapes?|mango(?:es)?|pineapple|melon|parsley|mint|basil|dill|chives|rosemary|thyme|coriander|lemongrass|sage|tarragon|oregano|fresh herbs|spring onion)\b/.test(name)) {
      // Unqualified spoonfuls of herbs commonly mean dried seasoning; explicit
      // fresh herbs or bunches/sprigs/handfuls stay in produce.
      if (!/\bfresh\b/.test(name) && source.unit.kind === "spoon" && /\b(?:oregano|thyme|rosemary|sage|coriander|basil|mint|parsley|dill|tarragon)\b/.test(name)) return "cupboard";
      return "produce";
    }
    if (/\bpepper\b/.test(name)) return source.quantity && source.unit.key === "count" ? "produce" : "cupboard";
    return null;
  }

  function validatePlan(prepared, plan, options = {}) {
    if (!plan || typeof plan !== "object" || !Array.isArray(plan.groups) || !plan.groups.length || plan.groups.length > prepared.sources.length) throw new Error("The ingredient grouping was incomplete. Please try again.");
    const byId = new Map(prepared.sources.map(source => [source.id, source])), seen = new Set();
    const categoriesApplied = plan.groups.some(group => group && Object.hasOwn(group, "category"));
    const groups = plan.groups.flatMap(group => {
      if (!group || typeof group !== "object" || !Array.isArray(group.sourceIds) || !group.sourceIds.length || group.sourceIds.length > prepared.sources.length) throw new Error("The ingredient grouping contained an invalid group.");
      if (categoriesApplied && (!Object.hasOwn(group, "category") || !CATEGORY_RANK.has(group.category))) throw new Error("The ingredient grouping contained an invalid or missing shopping category.");
      const sources = group.sourceIds.map(id => {
        if (typeof id !== "string" || !byId.has(id) || seen.has(id)) throw new Error("The ingredient grouping duplicated or changed an ingredient.");
        seen.add(id); return byId.get(id);
      });
      const first = sources[0], key = safetyKey(first), knownFamilies = new Set(sources.map(source => family(source.name)).filter(Boolean));
      const opaqueMerge = sources.some(source => source.opaque) && sources.length !== 1;
      const incompatible = knownFamilies.size > 1 || sources.some(source => safetyKey(source) !== key || (source.alternative || first.alternative) && source.canonicalName !== first.canonicalName);
      if (opaqueMerge || incompatible) {
        if (!options.recoverUnsafe) throw new Error(opaqueMerge ? "An ingredient amount could not be safely combined. Keep its original line separate." : "The ingredient grouping combined ingredients that need to stay separate.");
        // Keep the safety constraint, but recover this group independently.
        // Global coverage/duplicate checks still run across the entire plan.
        return sources.map(source => ({
          name: source.name, sources: [source], recovered: true,
          ...(categoriesApplied ? { category: inferCategory(source) || group.category } : {})
        }));
      }
      const proposed = group.name === undefined ? "" : group.name;
      if (typeof proposed !== "string" || proposed.length > 160 || /[\u0000-\u001f<>]/.test(proposed)) throw new Error("The ingredient grouping contained an invalid name.");
      // The model may select an existing name or known spelling synonym; it
      // cannot introduce an ingredient, quantity, instruction or arbitrary text.
      const nameKey = canonicalName(proposed);
      if (nameKey && !sources.some(source => source.canonicalName === nameKey)) throw new Error("The ingredient grouping introduced an unrecognised ingredient name.");
      return [{ name: proposed.trim() || first.name, sources, ...(categoriesApplied ? { category: group.category } : {}) }];
    });
    if (seen.size !== prepared.sources.length) throw new Error("The ingredient grouping left out an ingredient.");
    return groups;
  }

  function formatNumber(value) {
    value = Math.round(value * 1000000) / 1000000;
    const integer = Math.floor(value), fraction = value - integer;
    const fractions = [[.125, "⅛"], [.25, "¼"], [1 / 3, "⅓"], [.375, "⅜"], [.5, "½"], [.625, "⅝"], [2 / 3, "⅔"], [.75, "¾"], [.875, "⅞"]];
    if (fraction < .000002) return String(integer);
    for (const [amount, text] of fractions) if (Math.abs(fraction - amount) < .000002) return (integer ? integer : "") + text;
    return String(value);
  }

  function range(amount, divisor) {
    const low = formatNumber(amount.min / (divisor || 1)), high = formatNumber(amount.max / (divisor || 1));
    return (amount.approximate ? "about " : "") + low + (low === high ? "" : "–" + high);
  }

  function amountText(amount, unit) {
    if (unit.package) return range(amount) + " × " + formatNumber(unit.package.amount) + " " + unit.package.unit + " " + (amount.max === 1 ? unit.label : plural(unit.label));
    if (unit.kind === "mass") return range(amount, amount.min >= 1000 ? 1000 : 1) + (amount.min >= 1000 ? " kg" : " g");
    if (unit.kind === "volume") return range(amount, amount.min >= 1000 ? 1000 : 1) + (amount.min >= 1000 ? " l" : " ml");
    if (unit.kind === "imperial-mass") return range(amount, amount.min >= 16 ? 16 : 1) + (amount.min >= 16 ? " lb" : " oz");
    let label = unit.label;
    if (["count", "loose", "pack", "cup"].includes(unit.kind) && label && amount.max !== 1) label = plural(label);
    return range(amount) + (label ? " " + label : "");
  }

  function build(recipes, plan, options = {}) {
    const prepared = prepare(recipes), warnings = [], groups = [];
    if (plan !== undefined && plan !== null) groups.push(...validatePlan(prepared, plan, options));
    else {
      const byName = new Map();
      for (const source of prepared.sources) {
        const key = source.opaque ? "opaque:" + source.id : source.canonicalName + "|" + safetyKey(source);
        if (!byName.has(key)) { const group = { name: source.name, sources: [] }; byName.set(key, group); groups.push(group); }
        byName.get(key).sources.push(source);
      }
    }
    const recoveredGroups = groups.some(group => group.recovered);
    const aiCategoriesApplied = groups.every(group => Object.hasOwn(group, "category"));
    if (options.shoppingOrder) {
      for (const group of groups) {
        // The AI owns normal category choices. Local inference provides an
        // immediate fallback and ensures explicitly frozen goods stay last.
        const local = group.sources.map(inferCategory);
        group.category = local.includes("frozen") ? "frozen" : group.category || local.find(Boolean) || "cupboard";
      }
    }
    if (recoveredGroups) warnings.push("Some ingredient matches were kept separate to preserve their original quantities and forms.");
    const items = groups.map((group, index) => {
      const first = group.sources[0], amounts = new Map(), notes = new Set(), sourceIds = group.sources.map(source => source.id);
      for (const source of group.sources) {
        source.notes.forEach(note => notes.add(note));
        if (!source.quantity) continue;
        const key = source.unit.kind + ":" + source.unit.key;
        if (!amounts.has(key)) amounts.set(key, { quantity: { min: 0, max: 0, approximate: false }, unit: source.unit });
        const amount = amounts.get(key).quantity;
        amount.min += source.quantity.min; amount.max += source.quantity.max; amount.approximate ||= source.quantity.approximate;
      }
      const parts = [...amounts.values()].map(amount => amountText(amount.quantity, amount.unit));
      if (group.sources.some(source => !source.quantity && !source.notes.length) && amounts.size) parts.push("an unspecified amount");
      for (const note of notes) if (/^(?:extra|a little|some|a few|a splash|a drizzle|to taste|plus (?:more|extra))/.test(note)) parts.push(note.replace(/^plus /, ""));
      const name = displayName(first.opaque ? first.name : group.name), quantity = parts.join(" + ");
      const qualifiers = [first.constraints.size, first.constraints.usage, first.optional ? "optional" : ""].filter(Boolean);
      const text = first.opaque ? first.text : name + (quantity ? " — " + quantity : "") + (qualifiers.length ? " (" + qualifiers.join(", ") + ")" : "");
      return { id: "item-" + (index + 1), name, quantity, text, sourceIds, sources: group.sources, optional: first.optional, alternative: first.alternative, notes: [...notes], amounts: [...amounts.values()], ...(group.category ? { category: group.category } : {}) };
    });
    const categoriesApplied = groups.every(group => Object.hasOwn(group, "category"));
    if (categoriesApplied) {
      const positions = new Map(prepared.sources.map((source, index) => [source.id, index]));
      const firstPosition = item => Math.min(...item.sourceIds.map(id => positions.get(id)));
      // Sort the finished items so their IDs, amounts and provenance stay intact.
      items.sort((a, b) => CATEGORY_RANK.get(a.category) - CATEGORY_RANK.get(b.category) || firstPosition(a) - firstPosition(b));
    }
    if (items.some(item => item.amounts.length > 1)) warnings.push("Different units or pack sizes are shown separately; no weight-to-count or pack-size guesses are made.");
    if (items.some(item => item.sources.some(source => !source.quantity))) warnings.push("Unspecified amounts are kept instead of guessed.");
    if (items.some(item => item.sources.some(source => source.opaque))) warnings.push("Some ingredient lines could not be safely combined and are shown unchanged.");
    return { items, warnings, recipeTitles: prepared.recipeTitles, sourceCount: prepared.sources.length, planApplied: plan !== undefined && plan !== null, categoriesApplied, aiCategoriesApplied, recoveredGroups };
  }

  function formatText(list, options) {
    const omit = new Set(options?.omitIds || []), lines = list.items.filter(item => !omit.has(item.id)).map(item => item.text);
    return (options?.title ? options.title + "\n\n" : "") + lines.join("\n");
  }

  function buildForShopping(recipes, plan) {
    return build(recipes, plan, { recoverUnsafe: true, shoppingOrder: true });
  }

  const api = { prepare, build, buildForShopping, validatePlan, parseIngredient, canonicalName, formatNumber, formatText };
  root.RecipeShopping = api;
  if (typeof module !== "undefined" && module.exports) module.exports = api;
})(globalThis);
