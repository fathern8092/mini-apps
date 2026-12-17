/* DOM-free shopping-list parsing and arithmetic. AI shopping wording is checked
   against its source; quantities and totals always come from the local parser. */
(function (root) {
  "use strict";

  const CATEGORY_RANK = new Map(["produce", "meat", "dairy", "bread_eggs", "cupboard", "alcohol", "other", "frozen"].map((category, index) => [category, index]));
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
    bulb: ["count", "bulb", 1], bulbs: ["count", "bulb", 1],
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
    [/\bcapsicums?\b/g, "bell pepper"],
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
  const COUNT_NOUNS = ["onion", "aubergine", "courgette", "tomato", "potato", "carrot", "lemon", "lime", "cucumber", "egg", "apple", "banana", "mushroom", "bell pepper", "pepper", "chilli", "pomegranate", "pitta", "flatbread", "capsicum", "shallot", "avocado", "orange", "pear", "peach", "apricot", "plum", "beetroot", "turnip", "parsnip", "radish", "leek", "celeriac", "cauliflower", "broccoli", "cabbage", "garlic", "fennel", "squash", "sweet potato", "bay leaf", "egg yolk", "egg white", "yolk", "date", "fig", "strawberry", "raspberry", "blueberry", "olive", "asparagus spear"];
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
    const name = clean(value).toLowerCase();
    return name ? name[0].toUpperCase() + name.slice(1) : "Ingredient";
  }

  // Only recognised preparation vocabulary is expendable. In particular,
  // "chopped and garlic" must not hide a second ingredient after the comma.
  function safePrepClause(value) {
    // The cook may explain a choice of techniques ("chopped or diced if
    // you prefer"). Only disregard the explanation after actual prep words.
    const note = folded(value);
    const preference = note.match(/^(.+?)\s+(?:if|when) you (?:prefer|like|(?:do(?: not|n['’]t) )?want)\b([^,;().!?]*)\)?[.!]?$/);
    const methods = preference ? preference[1] : note;
    if (preference && (/\b(?:or|and|plus|extra|optional|instead|add|with)\b/.test(preference[2]) || unresolvedAmount(preference[2]))) return false;
    return PREP.test(methods) && !/[\d¼½¾⅓⅔⅛⅜⅝⅞]/.test(value) && methods.split(/[^a-z]+/).filter(Boolean).every(word => /^(?:finely|roughly|thinly|thickly|freshly|very|well|coarsely|cut|chopped|diced|sliced|minced|grated|crumbled|crushed|peeled|rinsed|washed|drained|deseeded|seeded|beaten|melted|softened|shredded|halved|quartered|trimmed|dried|patted|dry|and|or|into|in|chunky|chunks|pieces|rounds|cubes|strips|matchsticks|lengthways|lengthwise|crosswise|diagonally|bite|sized|small|medium|large|thoroughly|gently)$/.test(word));
  }

  function editorialNote(value) {
    // Explicit quantities and weights, product descriptions and arbitrary
    // parenthetical text are never removed by this local shortcut.
    return /^(?:quality matters(?: a lot)?)[.!]?$/i.test(clean(value)) || /^(?:(?:i|we)\s+)?(?:reserve[ds]?|save[ds]?|keep|kept|set aside)\s+(?:(?:the|a|little|bit|of|some|any)\s+)*(?:fronds?|stalks?|stems?|tops?|trimmings?|peels?|leaves)(?:\s+(?:and|or)\s+(?:the\s+)?(?:fronds?|stalks?|stems?|tops?|trimmings?|peels?|leaves))*(?:\s+for\s+(?:(?:the|a)\s+)?(?:soup(?:\s+base)?|stock|garnish|garnishing|serving|later))?[.!]?$/i.test(clean(value));
  }

  function shoppingCore(value, stripPrep = false) {
    let text = clean(value).replace(/(\p{L})\*+(?=[\s,;.)]|$)/gu, "$1")
      // The two weights describe one tin. Use the printed metric size.
      .replace(/^(\d+)\s+(?:\d+(?:\.\d+)?\s*oz)\s*\((\d+(?:\.\d+)?\s*g)\)\s+(cans?|tins?)\b/i, "$1 × $2 $3")
      .replace(/\b(?:(?:finely|thinly|roughly) sliced )?(?:spring onions?|green onions?|scallions?)(?:\s*\((?:scallions?|green onions?|spring onions?|any onion is fine)\))?/gi, "spring onions")
      .replace(/\b(cheese|fresh herbs?|spices)(?: for garnish)?\s*\((?:([\p{L} -]+) is traditional,\s*)?I used ([\p{L} ,’-]+)\)$/iu,
        (_, product, traditional, example) => {
          if (traditional) return product + " (" + traditional + " or " + example + ")";
          return /^spices$/i.test(product) ? "Spices of choice" : product + " (e.g. " + example + ")";
        })
      .replace(/\s*\(any pepper is fine\)$/i, "");
    let previous;
    do {
      previous = text;
      const parenthesis = text.match(/\s*\(([^()]*)\)\s*$/);
      if (parenthesis && (editorialNote(parenthesis[1]) || stripPrep && safePrepClause(parenthesis[1]) && !/\b(?:drained|cooked|uncooked|raw)\b/i.test(parenthesis[1]))) text = text.slice(0, parenthesis.index).trim();
      const comma = text.match(/[,;]\s*([^,;]+)$/);
      if (comma && (editorialNote(comma[1]) || stripPrep && safePrepClause(comma[1]) || stripPrep && /^(?:for serving|to serve|for garnish)$/i.test(comma[1]))) text = text.slice(0, comma.index).trim();
    } while (text !== previous);
    return text;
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

  function quantityFirst(text) {
    // A colon can separate any product from its measure. Only move a
    // complete quantity, so headings such as "Sauce: 1 onion" stay intact.
    const field = text.match(/^([^:]+):\s*(.+)$/);
    if (field) {
      const quantity = readQuantity(field[2]);
      if (quantity && (!quantity.rest || readUnit(quantity.rest)?.rest === "")) {
        return field[2] + " " + field[1].trim();
      }
    }
    const match = text.match(/^(garlic(?: (?:cloves?|clothes))?|celery(?: (?:sticks?|stalks?|ribs?))?)\s+([x×]\s*)?(\d.*)$/i);
    if (!match) return text;
    const [, product, multiplier, amount] = match;
    const parsed = readQuantity(amount);
    if (!parsed) return text;
    if (/^garlic/i.test(product) && /^cloves?$/i.test(parsed.rest)) return amount + " of " + product;
    if (/^celery/i.test(product)) {
      if (/^(?:sticks?|stalks?|ribs?)$/i.test(parsed.rest)) return amount.replace(/ribs?$/i,"stalks") + " of celery";
      if (!parsed.rest && (multiplier || product.includes(" "))) return amount + " stalks of celery";
    }
    return text;
  }

  function parseIngredient(text) {
    const original = String(text || ""), core = shoppingCore(original);
    // An explicit butter weight with its stick equivalent is one measurement.
    const measured = core.replace(/^(\d+(?:\.\d+)?\s*(?:g|oz)\s+(?:(?:un)?salted\s+)?butter)\s*\(\s*[\d½¼¾./ ]+\s*sticks?\s*\)$/i, "$1");
    let value = quantityFirst(normalizeNumbers(measured)), optional = /\b(?:optional|if using|if desired)\b/i.test(value), notes = [], usage = "", size = "", prep = "", approximate = false, opaque = false;
    value = clean(value.replace(/\(?\b(?:(?:very\s+)?optional|if using|if desired)\b\)?/gi, "").replace(/[,;]\s*$/, ""));
    const usageMatch = value.match(/^(juice|zest)\s+of\s+/i);
    if (usageMatch) { usage = usageMatch[1].toLowerCase(); value = value.slice(usageMatch[0].length); }
    const approx = value.match(/^(?:about|approximately|approx\.?|roughly|~)\s*/i);
    if (approx) { approximate = true; value = value.slice(approx[0].length); }
    const extra = value.match(/^(extra|a little|some|a few|a splash|a drizzle|to taste)\s+(?:of\s+)?/i);
    if (extra) { notes.push(extra[1].toLowerCase()); value = value.slice(extra[0].length); }
    const parts = value.split(/,\s*/), last = parts.slice(1);
    if (last.length && last.every(part => safePrepClause(part) || /^(?:to taste|for serving|to serve|for garnish|plus (?:more|extra).*)$/i.test(part))) {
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
    if ((unit.key === "clove" || unit.key === "count") && /^garlic (?:cloves?|clothes)$/i.test(value)) {
      unit = { kind: "count", key: "clove", label: "clove" }; value = "garlic";
    }
    if ((unit.key === "count" && /^celery (?:sticks?|stalks?|ribs?)$/i.test(value)) ||
        (["stick","stalk"].includes(unit.key) && /^celery(?: (?:sticks?|stalks?|ribs?))?$/i.test(value))) {
      unit = { kind: "count", key: "stalk", label: "stalk" }; value = "celery";
    }
    if (unit.key === "count") {
      const garlic = value.match(/^garlic\s+cloves?\b\s*/i);
      if (garlic) { unit = { kind: "count", key: "clove", label: "clove" }; value = "garlic" + value.slice(garlic[0].length); }
      const bulb = value.match(/^(garlic|fennel)\s+bulbs?\b\s*/i);
      if (bulb) { unit = { kind: "count", key: "bulb", label: "bulb" }; value = bulb[1] + value.slice(bulb[0].length); }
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
    const compoundPaste = /^(?:garlic\s*(?:&|and)\s*ginger|ginger\s*(?:&|and)\s*garlic) paste$/i.test(value);
    const composite = !compoundPaste && /\band\b(?!\/or)|\bwith\b|[&+,]/i.test(value);
    if (!value || (!parsed && /^\d/.test(value)) || unresolvedAmount(value) || unresolvedAmount(amountPrep) || composite || quantity && (extra || unit.key === "count" && !confidentCountName(value))) opaque = true;
    const alternative = /\band\/or\b|\bor\b|[a-z]\s*\/\s*[a-z]/i.test(value);
    if (opaque) {
      value = core; quantity = null; unit = { kind: "unknown", key: "unknown", label: "" };
      notes = []; usage = ""; size = ""; prep = "";
    }
    if (quantity) quantity.approximate ||= approximate;
    const name = clean(value.replace(/[.;]+$/, "")), canonical = canonicalName(name);
    const limits = constraints(name, unit, size, usage, prep);
    return { text: original, name, canonicalName: canonical, quantity, unit, optional, alternative, opaque, notes: [...new Set(notes)], constraints: limits, ...(core !== clean(original) ? { shoppingText: core, cleaned: true } : {}) };
  }

  function ingredientParts(raw) {
    const seasonings = raw.match(/^\s*salt\s+(?:and|&)\s+(?:freshly ground\s+)?(?:black\s+)?pepper(\s*,\s*to taste)?\s*$/i);
    return seasonings ? ["Salt" + (seasonings[1] || ""), (/black/i.test(raw) ? "Black pepper" : "Pepper") + (seasonings[1] || "")] : [raw];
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
          for (const line of ingredientParts(raw)) {
            if (sources.length >= 2000) throw new Error("Choose fewer recipes for one shopping list.");
            sources.push({ id: "s" + (sources.length + 1), recipeId: recipe.id, recipeTitle: recipe.title, groupTitle: clean(group.title), originalText: raw, ...parseIngredient(line) });
          }
        }
      }
    }
    if (!sources.length) throw new Error("The selected recipes have no ingredients.");
    return { sources, recipeTitles };
  }

  function stapleCore(text) {
    let value = shoppingCore(text, true).replace(/\(?\b(?:(?:very\s+)?optional|if using|if desired)\b\)?/gi, "").replace(/[,;]\s*$/, "").trim(), previous;
    do {
      previous = value;
      // These describe using the staple, not an additional product to buy.
      value = value.replace(/\s*\((?:to taste|as needed|for (?:frying|cooking|greasing|drizzling|roasting|sauteing|sautéing|boiling))\)\s*$/i, "")
        .replace(/(?:[,;]\s*|\s+)(?:to taste|as needed|plus (?:more|extra)(?: as needed)?|for (?:frying|cooking|greasing|drizzling|roasting|sauteing|sautéing|boiling))\s*[.!]?$/i, "").trim();
    } while (value !== previous);
    return value;
  }

  function isTapWater(text) {
    if (!/\bwater\b/i.test(text)) return false;
    const core = stapleCore(text).replace(/[ ,]*(?:for (?:the )?(?:pasta|sauce|dough|rice)|to (?:thin|loosen)(?: the sauce)?)\s*$/i,"");
    return /^(?:(?:plain|cold|ice|ice-cold|iced|hot|warm|lukewarm|boiling|boiled|room|temperature|tap|filtered|drinking|fresh|still) )*water$/.test(cleanupParts(core).words.join(" "));
  }

  function stapleKey(text) {
    const core = stapleCore(text)
      .replace(/^(\d+(?:\.\d+)?\s*(?:g|kg|oz|lb))\s*\([\d¼½¾⅓⅔⅛⅜⅝⅞./\s]+(?:g|kg|oz|lb)\)\s+(?=\S)/i,"$1 ")
      .replace(/\s*\([\d¼½¾⅓⅔⅛⅜⅝⅞./\s]+(?:cups?|g|kg|ml|oz|lb)\)\s*$/i,"")
      .replace(/,\s*(dry|dried)$/i," ($1)");
    // Keep unresolved mixtures intact. A comma here survived the prep cleanup.
    if (/[,;+]/.test(core)) return canonicalName(core);
    const parsed = parseIngredient(core);
    let key = parsed.canonicalName;
    if (parsed.constraints.form.includes("canned") && !/\bcanned\b/.test(key)) key = "canned " + key;
    if (/^(?:(?:freshly |coarsely |finely )?(?:ground |cracked ))?(?:black )?pepper$/.test(key)) {
      if (/\bpeppers\b/i.test(core) || key === "pepper" && parsed.quantity && ["count","mass","pack"].includes(parsed.unit.kind)) return "vegetable pepper";
      return "black pepper";
    }
    // An unqualified pantry pasta name denotes its dry form. Match the whole
    // product so fresh pasta, spaghetti squash and dried produce stay distinct.
    const pasta = key.replace(/^(?:dry|dried) /,"").replace(/ \((?:dry|dried)\)$/,"");
    return /^(?:pasta|spaghetti|penne|fusilli|rigatoni|macaroni|linguine|farfalle|tagliatelle|fettuccine|orzo)$/.test(pasta) ? pasta : key;
  }

  function stapleMatcher(names = [], aliases) {
    const configured = new Map();
    const saved = new Set(names);
    for (const name of names) {
      for (const part of ingredientParts(name)) configured.set(stapleKey(part),part);
    }
    // A plain staple can be prepared as requested. A specifically prepared
    // staple doesn't imply that the whole, unprepared product is on hand.
    function localMatch(text) {
      const key = stapleKey(text);
      return configured.get(key) || configured.get(key.replace(/^(?:(?:finely|roughly|thinly) )?(?:chopped|diced|sliced|minced|grated) /,""));
    }
    return text => {
      if (!configured.size) return "";
      const match = localMatch(text);
      if (match) return match;
      const alias = aliases?.get(text);
      if (saved.has(alias)) return alias;
      const parts = stapleCore(text).split(/\s*(?:\band\/or\b|\band\b|\bor\b|&|\+|;|(?<!\d),(?!\d)|(?<=[a-z])\s*\/\s*(?=[a-z]))\s*/i);
      return parts.length > 1 && parts.every(part => part && (isTapWater(part) || localMatch(part))) ? text : "";
    };
  }

  function isOmittedStaple(text, configured = stapleMatcher()) {
    return isTapWater(text) || Boolean(configured(text));
  }

  function prepareForShopping(recipes, staples, aliases) {
    const prepared = prepare(recipes);
    const configured = stapleMatcher(staples,aliases);
    const sources = prepared.sources.filter(source => !isOmittedStaple(source.text,configured));
    // Filter after assigning IDs so AI plans, provenance and later rebuilding
    // all refer to the same original sources, including gaps such as s2/s5.
    return { ...prepared, sources, omittedSourceCount: prepared.sources.length - sources.length };
  }

  function safetyKey(source) {
    return JSON.stringify([source.optional, source.opaque, source.constraints.form, source.constraints.variant, source.constraints.size, source.constraints.usage]);
  }

  function family(name) {
    const words = canonicalName(name);
    return ["aubergine", "courgette", "onion", "garlic", "chickpea", "lentil", "cucumber", "lemon", "lime", "tomato", "carrot", "potato", "mushroom", "egg", "feta", "tahini", "cumin", "paprika", "coriander", "parsley", "mint", "basil", "rice", "flour", "yoghurt", "milk", "butter", "sugar", "vinegar", "molasses", "salt", "pepper", "chilli", "oil"].find(word => new RegExp("\\b" + word + "\\b").test(words)) || "";
  }

  // Bounded known corrections, rather than fuzzy similarity: barley/parsley
  // and beet/beef are close spellings but entirely different shopping items.
  const SPELLING_CORRECTIONS = {
    onoin: "onion", oinion: "onion", onon: "onion", onioin: "onion",
    tomatto: "tomato", tomatoe: "tomato", tomattoe: "tomato", tomatos: "tomato",
    parmasan: "parmesan", parmesean: "parmesan", parmessan: "parmesan",
    corriander: "coriander", coriandar: "coriander", coirander: "coriander",
    garilc: "garlic", garic: "garlic", garllic: "garlic",
    tumeric: "turmeric", cinnamom: "cinnamon", cinnimon: "cinnamon", cinammon: "cinnamon",
    yogart: "yoghurt", yougurt: "yoghurt", yoghourt: "yoghurt", aubergene: "aubergine",
    celary: "celery", chickpee: "chickpea", mozzarela: "mozzarella", mozerella: "mozzarella", morzarella: "mozzarella"
  };
  const MEASURE_QUALIFIERS = /^(?:about|approximately|approx|roughly|dozen|pint|pints|gallon|gallons|quart|quarts|dessertspoon|dessertspoons|heaped|heaping|rounded|level|scant|generous|extra|more|some|few|little|splash|drizzle|to-taste)$/;

  function cleanupParts(text) {
    let core = canonicalName(normalizeNumbers(shoppingCore(text, true)))
      .replace(/\b(?:(?:very\s+)?optional|if using|if desired)\b/g, "")
      .replace(/\bto taste\b/g, "to-taste").replace(/\b(?:fl\.?\s*oz|fluid ounces?)\b/g, "fluid-ounce");
    const tokens = core.match(/\d+\s+\d+\s*\/\s*\d+|\d+\s*\/\s*\d+|\d+(?:\.\d+)?|\.\d+|[\p{L}\p{N}]+(?:-[\p{L}\p{N}]+)*|[×~+%\/–—-]|\p{Extended_Pictographic}/gu) || [];
    const quantities = [], words = [];
    for (let i = 0; i < tokens.length; i++) {
      const token = tokens[i], number = scalar(token), unit = UNIT_WORDS[token];
      if (number && number.length === token.length) { quantities.push(token.includes("/") ? "fraction:" + token.replace(/\s*\/\s*/g, "/").replace(/\s+/g, " ") : "n:" + number.value); continue; }
      if (unit) { quantities.push("u:" + unit.join(":")); continue; }
      if (token === "fluid-ounce") { quantities.push("u:imperial-volume:fl oz:1"); continue; }
      if (MEASURE_QUALIFIERS.test(token)) { quantities.push("q:" + (/^(?:about|approximately|approx|roughly)$/.test(token) ? "about" : token)); continue; }
      if (/^[×~+%\/–—-]$/.test(token) || token === "x" || token === "to" && scalar(tokens[i - 1] || "") && scalar(tokens[i + 1] || "")) {
        quantities.push(token === "x" || token === "×" ? "multiply" : /^(?:-|–|—|to)$/.test(token) ? "range" : token === "~" ? "q:about" : token); continue;
      }
      if (token !== "of") words.push(token);
    }
    return { quantities, words };
  }

  function sameIngredientWord(original, proposed) {
    if (original === proposed) return true;
    const variants = [original];
    if (original.length > 5 && original.endsWith("s")) variants.push(original.slice(0, -1));
    if (original.length > 6 && original.endsWith("es")) variants.push(original.slice(0, -2));
    return variants.some(word => Object.hasOwn(SPELLING_CORRECTIONS, word) && SPELLING_CORRECTIONS[word] === proposed);
  }

  function cleanupProblem(source, text, parsed) {
    const before = cleanupParts(source.text), after = cleanupParts(text);
    if (JSON.stringify(before.quantities) !== JSON.stringify(after.quantities)) return "it changed or removed an amount, unit, range, pack size or quantity qualifier";
    if (source.optional !== parsed.optional) return "it changed whether the ingredient is optional";
    if (source.alternative !== parsed.alternative) return "it changed an ingredient alternative";
    if (before.words.length !== after.words.length || before.words.some((word, i) => !sameIngredientWord(word, after.words[i]))) return "it changed the ingredient or removed a buying detail that could not be safely treated as a recipe note";
    if (!source.opaque) {
      if (source.quantity && (parsed.opaque || JSON.stringify(source.quantity) !== JSON.stringify(parsed.quantity) || source.unit.kind !== parsed.unit.kind || source.unit.key !== parsed.unit.key)) return "the cleaned amount could not be parsed with the same quantity and unit";
      if (source.constraints.size !== parsed.constraints.size || source.constraints.usage !== parsed.constraints.usage || source.constraints.form.some(value => !parsed.constraints.form.includes(value)) || source.constraints.variant.some(value => !parsed.constraints.variant.includes(value))) return "it changed the size, variety, product form or required part of the ingredient";
    }
    return "";
  }

  function sourceLabel(source) {
    const label = displayName(source.name);
    return label.length > 180 ? label.slice(0, 177) + "…" : label;
  }

  function cleanedPlanSources(prepared, proposals, warnings) {
    if (!Array.isArray(proposals) || proposals.length > prepared.sources.length) throw new Error("The ingredient cleanup contained an invalid source list.");
    const byId = new Map(prepared.sources.map(source => [source.id, source])), seen = new Set();
    for (const proposal of proposals) {
      if (!proposal || typeof proposal !== "object" || typeof proposal.sourceId !== "string" || !byId.has(proposal.sourceId) || seen.has(proposal.sourceId)) throw new Error("The ingredient cleanup duplicated or changed an ingredient.");
      seen.add(proposal.sourceId);
      if (typeof proposal.text !== "string" || !proposal.text.trim() || proposal.text.length > 400 || /[\u0000-\u001f<>]/.test(proposal.text)) throw new Error("The ingredient cleanup contained invalid shopping wording.");
      const source = byId.get(proposal.sourceId);
      const parsed = source.recipeId ? parseIngredient(proposal.text) : parseShoppingEdit(proposal.text);
      const problem = cleanupProblem(source, proposal.text, parsed);
      if (problem) { warnings.push(sourceLabel(source) + ": the suggested cleanup was not used because " + problem + "; the original wording was kept."); continue; }
      if (clean(proposal.text) === clean(source.text)) continue;
      byId.set(source.id, { ...source, ...parsed, text: source.text, originalText: source.originalText, shoppingText: parsed.shoppingText || clean(proposal.text), cleaned: true });
    }
    return byId;
  }

  function mergeProblem(sources) {
    const first = sources[0];
    if (sources.length > 1 && sources.some(source => source.opaque)) return "an amount or a shared ingredient line could not be parsed safely";
    if (new Set(sources.map(source => family(source.name)).filter(Boolean)).size > 1) return "they are different ingredients";
    if (sources.some(source => source.optional !== first.optional)) return "some ingredients are optional and others are required";
    if (sources.some(source => source.constraints.size !== first.constraints.size)) return "their sizes differ";
    if (sources.some(source => source.constraints.usage !== first.constraints.usage)) return "they require different parts, such as juice or zest";
    if (sources.some(source => JSON.stringify(source.constraints.form) !== JSON.stringify(first.constraints.form))) return "their product forms differ, such as fresh, dried, canned or frozen";
    if (sources.some(source => JSON.stringify(source.constraints.variant) !== JSON.stringify(first.constraints.variant))) return "their varieties or product types differ";
    if (sources.some(source => (source.alternative || first.alternative) && source.canonicalName !== first.canonicalName)) return "an ingredient choice would be lost";
    // Buying forms have already been compared above; "canned chickpeas" and
    // "a tin of chickpeas" can still share a row with separate amounts. All
    // other identity differences require a known alias, not a broad food family.
    const identity = source => clean(source.canonicalName.replace(/\b(?:fresh|dried|dry|frozen|canned|ground|whole|powder|paste|puree|purée|cooked|uncooked|raw|concentrate)\b/g, ""));
    if (sources.some(source => identity(source) !== identity(first))) return "their ingredient names could not be confirmed as the same product";
    return "";
  }

  // Conservative local aisle classification. Used immediately, and for a
  // rejected AI merge; an unknown aisle is explicit and stays before frozen.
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
    const originalById = new Map(prepared.sources.map(source => [source.id, source])), seen = new Set(), presentation = Object.hasOwn(plan, "cleanedSources");
    const diagnostics = options.diagnostics || {}, cleanupWarnings = [];
    const byId = presentation ? cleanedPlanSources(prepared, plan.cleanedSources, cleanupWarnings) : originalById;
    diagnostics.warnings = cleanupWarnings;
    diagnostics.cleanedCount = [...byId.values()].filter(source => source.cleaned).length;
    const categoriesApplied = presentation || plan.groups.some(group => group && Object.hasOwn(group, "category"));
    const groups = plan.groups.flatMap(group => {
      if (!group || typeof group !== "object" || !Array.isArray(group.sourceIds) || !group.sourceIds.length || group.sourceIds.length > prepared.sources.length) throw new Error("The ingredient grouping contained an invalid group.");
      const validCategory = Object.hasOwn(group, "category") && CATEGORY_RANK.has(group.category) && (presentation || group.category !== "other");
      if (categoriesApplied && !validCategory && !presentation) throw new Error("The ingredient grouping contained an invalid or missing shopping category.");
      const category = validCategory ? group.category : "other";
      const categoryReason = !validCategory ? "The suggested shopping category was missing or unrecognised." : typeof group.categoryReason === "string" && group.categoryReason.length <= 240 && !/[\u0000-\u001f<>]/.test(group.categoryReason) ? group.categoryReason.trim() : "";
      const sources = group.sourceIds.map(id => {
        if (typeof id !== "string" || !byId.has(id) || seen.has(id)) throw new Error("The ingredient grouping duplicated or changed an ingredient.");
        seen.add(id); return byId.get(id);
      });
      const originals = group.sourceIds.map(id => originalById.get(id)), first = sources[0];
      const proposed = group.name === undefined ? "" : group.name;
      if (typeof proposed !== "string" || proposed.length > (presentation ? 400 : 160) || /[\u0000-\u001f<>]/.test(proposed)) throw new Error("The ingredient grouping contained an invalid name.");
      const nameKey = canonicalName(proposed);
      if (presentation ? !originals.some(source => source.name === proposed) : nameKey && !originals.some(source => source.canonicalName === nameKey)) throw new Error("The ingredient grouping introduced an unrecognised ingredient name.");
      const problem = mergeProblem(sources);
      if (problem) {
        if (!options.recoverUnsafe) throw new Error("The ingredient grouping combined ingredients that need to stay separate: " + problem + ".");
        // Keep the safety constraint, but recover this group independently.
        // Global coverage/duplicate checks still run across the entire plan.
        diagnostics.warnings.push([...new Set(sources.map(sourceLabel))].join(" / ") + ": the suggested match was kept separate because " + problem + ".");
        return sources.map(source => ({ name: source.name, sources: [source], recovered: true, ...(categoriesApplied ? { category: inferCategory(source) || "other", categoryReason: "Its shopping category could not be identified after separating an unsafe ingredient match." } : {}) }));
      }
      // The model may select an existing name or known spelling synonym; it
      // anchors to ORIGINAL sources even when a cleaned source is now used.
      const anchor = originals.findIndex(source => source.name === proposed || source.canonicalName === nameKey);
      const name = presentation && anchor >= 0 ? sources[anchor].name : proposed.trim() || first.name;
      return [{ name, sources, ...(categoriesApplied ? { category, categoryReason } : {}) }];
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
    if (["count", "loose", "pack", "cup"].includes(unit.kind) && label && (amount.max > 1 || amount.max === 0)) label = plural(label);
    return range(amount) + (label ? " " + label : "");
  }

  function shoppingAmountText(amount, unit, product) {
    if (product === "celery" && unit.key === "stalk" && !amount.approximate && Number.isInteger(amount.min) && Number.isInteger(amount.max)) return "x" + range(amount);
    if (unit.package) return range(amount) + " " + (amount.max === 1 ? unit.label : plural(unit.label)) + " (" + formatNumber(unit.package.amount) + " " + unit.package.unit + " each)";
    const wholeCount = unit.kind === "count" && unit.key === "count" && !amount.approximate && Number.isInteger(amount.min) && Number.isInteger(amount.max);
    return (wholeCount ? "x" : "") + amountText(amount, unit);
  }

  function hasSuppliedAmount(source) {
    const text = normalizeNumbers(source.text);
    return /\d|\b(?:one|two|three|four|five|six|seven|eight|nine|ten|half|quarter|dozen)\b/i.test(text) || /^\s*(?:a|an)\s+(?!(?:little|few|splash|drizzle)\b)/i.test(text);
  }

  function opaqueProblem(source) {
    const text = normalizeNumbers(source.shoppingText || source.text);
    if (/\([^)]*\d/.test(text) && /\d/.test(text.replace(/\([^)]*\)/g, ""))) return "both a main amount and an additional amount in brackets were supplied";
    if (/\b(?:dozen|pints?|gallons?|quarts?|dessertspoons?|heaped|heaping|rounded|level|scant|generous)\b/i.test(text)) return "the measure or its qualifier could not be converted into a reliable total";
    if (/\band\b(?!\/or)|\bwith\b|[&+,]/i.test(text)) return "the line contains a shared amount, multiple ingredients or wording that could not be safely separated";
    if (/[\d¼½¾⅓⅔⅛⅜⅝⅞]/.test(text)) return "the amount or unit could not be parsed unambiguously";
    return "the ingredient wording could not be separated into a reliable name and amount";
  }

  function combineIdenticalGroups(groups) {
    const result = [], byKey = new Map();
    for (const group of groups) {
      const first = group.sources[0];
      const eligible = group.sources.every(source => !source.opaque && !source.optional && !source.alternative && source.canonicalName === first.canonicalName);
      const key = eligible ? first.canonicalName + "|" + safetyKey(first) + "|" + (group.category || "") : "";
      const previous = key && byKey.get(key);
      if (previous) {
        previous.sources.push(...group.sources);
        previous.recovered ||= group.recovered;
      } else {
        result.push(group);
        if (key) byKey.set(key, group);
      }
    }
    return result;
  }

  function build(recipes, plan, options = {}) {
    const prepared = options.omitStaples ? prepareForShopping(recipes,options.staples) : prepare(recipes);
    return buildPrepared(prepared, plan, options);
  }

  function buildPrepared(prepared, plan, options) {
    const warnings = [], diagnostics = {};
    if (!prepared.sources.length) return { items: [], warnings: [], recipeTitles: prepared.recipeTitles, sourceCount: 0, omittedSourceCount: prepared.omittedSourceCount || 0, planApplied: false, categoriesApplied: false, aiCategoriesApplied: false, recoveredGroups: false, cleanedCount: 0, uncategorizedCount: 0 };
    let groups = [];
    if (plan !== undefined && plan !== null) {
      groups.push(...validatePlan(prepared, plan, { ...options, diagnostics }));
      warnings.push(...diagnostics.warnings);
    }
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
        const local = group.sources.map(inferCategory);
        if (local.includes("frozen")) group.category = "frozen";
        else if (group.sources.every((source,i) => local[i] === "produce" && source.unit.kind !== "pack" &&
          /^(?:fresh )?(?:celery|garlic)$/.test(source.canonicalName))) group.category = "produce";
        else group.category = group.category || local.find(Boolean) || "other";
      }
    }
    if (plan && (options.shoppingOrder || Object.hasOwn(plan, "cleanedSources"))) groups = combineIdenticalGroups(groups);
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
      // An incomplete subtotal must not appear to be the complete shopping
      // quantity. Keep all known arithmetic in amounts and exact provenance.
      const completeAmount = group.sources.every(source => source.quantity) && ![...notes].some(note => /^(?:extra|a little|some|a few|a splash|a drizzle|to taste|plus (?:more|extra))/.test(note));
      const quantity = completeAmount ? [...amounts.values()].map(amount => amountText(amount.quantity, amount.unit)).join(" + ") : "";
      const name = displayName(first.opaque ? first.name : group.name);
      const qualifiers = [first.constraints.size, first.constraints.usage, first.optional ? "optional" : ""].filter(Boolean);
      const shoppingParts = [...amounts.values()].map(amount => shoppingAmountText(amount.quantity, amount.unit, first.canonicalName));
      const text = first.opaque ? first.shoppingText || first.text : name + (qualifiers.length ? " (" + qualifiers.join(", ") + ")" : "") + (completeAmount && amounts.size ? " " + shoppingParts.join(" + ") : "");
      if (amounts.size > 1) warnings.push(name + ": different units or pack sizes (" + shoppingParts.join(" + ") + ") were kept separate because converting them into one total would require a guess.");
      for (const source of group.sources) {
        if (source.opaque && hasSuppliedAmount(source)) warnings.push(sourceLabel(source) + ": " + opaqueProblem(source) + "; the amount wording was retained as written and was not combined.");
      }
      if (group.category === "other") warnings.push(name + ": " + (group.categoryReason ? group.categoryReason.replace(/[.!?]+$/, "") : "its shopping category could not be identified") + "; placed near the end, before frozen products.");
      return { id: "item-" + (index + 1), name, quantity, text, sourceIds, sources: group.sources, optional: first.optional, alternative: first.alternative, notes: [...notes], amounts: [...amounts.values()], ...(group.category ? { category: group.category } : {}) };
    });
    const categoriesApplied = groups.every(group => Object.hasOwn(group, "category"));
    if (categoriesApplied) {
      const positions = new Map(prepared.sources.map((source, index) => [source.id, index]));
      const firstPosition = item => Math.min(...item.sourceIds.map(id => positions.get(id)));
      // Sort the finished items so their IDs, amounts and provenance stay intact.
      items.sort((a, b) => CATEGORY_RANK.get(a.category) - CATEGORY_RANK.get(b.category) || firstPosition(a) - firstPosition(b));
    }
    const cleanedCount = groups.flatMap(group => group.sources).filter(source => source.cleaned).length;
    const uncategorizedCount = items.filter(item => item.category === "other").length;
    return { items, warnings: [...new Set(warnings)], recipeTitles: prepared.recipeTitles, sourceCount: prepared.sources.length, omittedSourceCount: prepared.omittedSourceCount || 0, planApplied: plan !== undefined && plan !== null, categoriesApplied, aiCategoriesApplied, recoveredGroups, cleanedCount, uncategorizedCount };
  }

  function formatText(list, options) {
    const omit = new Set(options?.omitIds || []), lines = list.items.filter(item => !omit.has(item.id)).map(item => item.text);
    return (options?.title ? options.title + "\n\n" : "") + lines.join("\n");
  }

  function parseShoppingEdit(text) {
    const line = parseIngredient(text);
    // Keep handwritten amounts such as “a few” or “to taste” on the list.
    if (line.notes.length) line.opaque = true;
    return line;
  }

  function prepareListCleanup(items, planned = false, sourceLimit = Infinity) {
    const sources = [];
    // A long menu can still fit in one request using its approved, combined rows.
    const expand = planned && items.reduce((count,item) => count + (item.have ? 0 : item.purchaseInputs?.length || 1),0) <= sourceLimit;
    for (const item of items) {
      if (item.have) continue;
      if (planned) {
        // Recipe provenance can describe a whole dish even when only a
        // pantry shortfall is being bought. Replay only the purchase inputs.
        const inputs = expand && item.purchaseInputs || [{ text: item.text, sources: item.sources }];
        for (const input of inputs) {
          let recipeSources = input.sources || [];
          if (!recipeSources.length) recipeSources = [{text: input.text}];
          else if ((!expand || !item.purchaseInputs) && !recipeSources.some(source => (source.originalText || source.text) === input.text)) {
            recipeSources = [{recipeTitle:"Amount to buy", text:input.text}, ...recipeSources];
          }
          sources.push({ ...parseShoppingEdit(input.text), recipeSources, id: "s" + (sources.length + 1) });
        }
        continue;
      }
      // Generated rows retain exact recipe quantities. A changed or added row
      // has no recipe sources, so its edited text is authoritative.
      const lines = item.sources?.length ? item.sources : [parseShoppingEdit(item.text)];
      for (const line of lines) sources.push({ ...line, id: "s" + (sources.length + 1) });
    }
    const recipeTitles = [...new Set(sources.map(line => line.recipeTitle).filter(Boolean))];
    return { sources, recipeTitles };
  }

  // A numeric witness can occur before or after the product. Check the
  // entire amount, including ranges; never turn a quoted subtotal into a total.
  function productMeasure(source, part, original = true) {
    if (source.optional || source.alternative) return null;
    // If the model omits an amount, a complete count in the original recipe
    // is still evidence. A rewritten display label cannot establish that count.
    if (!part.amount && source.quantity && !source.opaque && !source.notes.length) {
      const exactCount = original && source.unit.key === "count" && !source.quantity.approximate;
      const knownMeasure = part.amount === null && (source.unit.package ||
        source.unit.kind === "mass" && /\([^)]*\)/.test(source.text));
      if (exactCount || knownMeasure) return { quantity: source.quantity, unit: source.unit };
    }
    if (part.amount === null) return null;
    const raw = source.text, amount = part.amount.trim();
    const suppliedUnit = part.unit.trim();
    const sizeOnly = source.unit.key === "count" && source.constraints.size === suppliedUnit.toLowerCase();
    const unitText = sizeOnly ? "" : suppliedUnit;
    if (/(?:\b(?:about|approx(?:imately)?|roughly(?! chopped)|heaped|heaping|scant|level|extra|plus|to taste|as needed|a few|some|splash|drizzle)\b|[~+])/i.test(raw)) return null;
    if (!amount) {
      return !hasSuppliedAmount(source) && !source.quantity && !source.notes.length ? { unspecified: true } : null;
    }
    const index = raw.indexOf(amount);
    if (index < 0 || (/^[a-z]/i.test(amount) && /[a-z]/i.test(raw[index-1] || "")) ||
        (/[a-z]$/i.test(amount) && /[a-z]/i.test(raw[index+amount.length] || ""))) return null;
    const remainder = raw.slice(0,index) + " " + raw.slice(index + amount.length);
    if (/[\d¼½¾⅐⅑⅒⅓⅔⅕⅖⅗⅘⅙⅚⅛⅜⅝⅞]|\b(?:one|two|three|four|five|six|seven|eight|nine|ten|half|quarter|dozen)\b/i.test(remainder)) return null;
    const parsed = readQuantity(normalizeNumbers(amount));
    if (!parsed || parsed.rest || source.unit.package) return null;
    let unit = { kind: "count", key: "count", label: "" }, factor = 1;
    if (unitText) {
      const words = unitText.toLowerCase();
      if (!/^[\p{L}]+(?:[ .-][\p{L}]+)*\.?$/u.test(words) ||
          !new RegExp("(?<![\\p{L}])" + words.replace(/\./g,"\\.") + "(?![\\p{L}])","iu").test(remainder)) return null;
      const known = readUnit(words);
      if (known && !known.rest) ({ unit, factor } = known);
      else {
        // Preserve unfamiliar source units at their stated scale. Only identical
        // units aggregate without guessing a conversion between containers.
        const label = words.endsWith("s") && !words.endsWith("ss") ? words.slice(0,-1) : words;
        unit = { kind: "count", key: "literal:" + label, label };
      }
    }
    const quantity = { min: parsed.quantity.min * factor, max: parsed.quantity.max * factor, approximate: false };
    // A reliable physical measurement is an extra cross-check. The local
    // parser's guess about a product name or count noun is not authoritative.
    if (source.quantity && (source.quantity.approximate || source.quantity.min !== quantity.min || source.quantity.max !== quantity.max ||
        (!["count","unknown"].includes(source.unit.kind) && source.unit.key !== unit.key))) return null;
    const adjacent = readUnit(raw.slice(index + amount.length).trimStart());
    if (adjacent && (adjacent.unit.key !== unit.key || adjacent.factor !== factor)) return null;
    if (!unitText && source.quantity && source.unit.key !== "count") return null;
    return { quantity, unit };
  }

  // Let the model remove prose even when an amount cannot be totalled.
  // A display rewrite cannot drop a purchase measure or resolve a choice.
  function checkedShoppingLabel(source, label) {
    const parsed = parseShoppingEdit(label);
    if (source.optional !== parsed.optional || source.alternative !== parsed.alternative) return null;
    const before = cleanupParts(source.text).quantities;
    const after = cleanupParts(label).quantities;
    return JSON.stringify(before) === JSON.stringify(after) ? parsed : null;
  }

  function buildProductList(prepared, products) {
    const originals = new Map(prepared.sources.map((source,i) => [source.id,{source,i}]));
    const warnings = [], entries = new Map();
    for (const product of products) {
      for (const part of product.parts) {
        const original = originals.get(part.id);
        if (!original) throw new Error("An ingredient reference is unknown or repeated.");
        originals.delete(part.id);
        const {source,i} = original;
        let name = product.name.trim();
        const base = name.replace(SIZE,"");
        // A medium vegetable and an unspecified one can share a purchase.
        // Only strip a size from a model name when the counted source agrees.
        if (base !== name && product.category === "produce" && source.unit.key === "count" &&
            source.quantity && source.canonicalName === canonicalName(base)) name = displayName(base);
        const key = source.optional || source.alternative ? "source:" + source.id :
          product.category + ":" + canonicalName(name);
        if (!entries.has(key)) entries.set(key, { name, category: product.category, first: i, parts: [] });
        const entry = entries.get(key);
        entry.first = Math.min(entry.first,i);
        entry.parts.push({source,part});
      }
    }
    if (originals.size) throw new Error("The shopping result left out an ingredient.");
    const ordered = [...entries.values()].sort((a,b) => CATEGORY_RANK.get(a.category) - CATEGORY_RANK.get(b.category) || a.first - b.first);
    const items = ordered.map(({name,category,parts},i) => {
      const totals = new Map(), sizes = new Map(), verbatim = [], sources = parts.map(({source}) => source);
      let unspecified = false, checkQuantity = false;
      for (const {source,part} of parts) {
        const labelled = typeof part.shoppingLine === "string";
        const label = labelled ? checkedShoppingLabel(source,part.shoppingLine) : null;
        const measure = productMeasure(source,part) || (label && productMeasure(label,part,false));
        if (!measure) {
          if (label) {
            verbatim.push(label.text);
          } else if (labelled) {
            checkQuantity = true;
            warnings.push(name + ": check the original ingredient in the item details.");
          } else {
            verbatim.push(source.text);
            if (part.amount && !source.optional && !source.alternative) warnings.push(source.text + ": kept the original measure.");
          }
        } else if (measure.unspecified) {
          unspecified = true;
        } else {
          const {quantity,unit} = measure;
          if (!totals.has(unit.key)) totals.set(unit.key,{unit,quantity:{min:0,max:0,approximate:false}});
          const total = totals.get(unit.key).quantity;
          total.min += quantity.min;
          total.max += quantity.max;
          const size = source.constraints.size;
          if (category === "produce" && unit.key === "count" && size) {
            const sized = sizes.get(size) || {min:0,max:0};
            sized.min += quantity.min;
            sized.max += quantity.max;
            sizes.set(size,sized);
          }
        }
      }
      const amounts = [...totals.values()];
      const labels = amounts.map(({quantity,unit}) => {
        const label = shoppingAmountText(quantity,unit);
        if (unit.key !== "count" || !sizes.size) return label;
        const [size, sized] = sizes.entries().next().value;
        if (sizes.size === 1 && sized.min === quantity.min && sized.max === quantity.max) return label + " " + size;
        return label + " (" + [...sizes].map(([key,amount]) => range(amount) + " " + key).join(", ") + ")";
      });
      if (unspecified && (labels.length || verbatim.length)) labels.push("an unspecified amount");
      const details = [...labels,...verbatim];
      if (checkQuantity) details.push(details.length ? "check remaining quantity" : "check quantity");
      const text = !checkQuantity && !labels.length && verbatim.length === 1 ? verbatim[0] :
        name + (details.length ? " · " + details.join(" + ") : "");
      if (category === "other") warnings.push(name + ": check the shopping aisle.");
      return { id: "item-" + (i+1), name, category, text, amounts, sources, sourceIds: sources.map(source => source.id) };
    });
    return { items, warnings, recipeTitles: prepared.recipeTitles, sourceCount: prepared.sources.length,
      planApplied: true, categoriesApplied: true, aiCategoriesApplied: true,
      uncategorizedCount: items.filter(item => item.category === "other").length };
  }

  function buildShoppingItems(prepared, plan) {
    if (plan?.products) return buildProductList(prepared,plan.products);
    return buildPrepared(prepared, plan, { recoverUnsafe: true, shoppingOrder: true });
  }

  function buildForShopping(recipes, plan, staples) {
    return buildShoppingItems(prepareForShopping(recipes,staples), plan);
  }

  const api = { stapleKey, stapleMatcher, ingredientParts, isOmittedStaple, isTapWater, prepare, prepareForShopping, prepareListCleanup, build, buildForShopping, buildShoppingItems, validatePlan, parseIngredient, shoppingWording: shoppingCore, canonicalName, formatNumber, amountText, formatText };
  root.RecipeShopping = api;
  if (typeof module !== "undefined" && module.exports) module.exports = api;
})(globalThis);
