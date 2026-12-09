/* Shared, DOM-free recipe validation and search. The API owns saved data. */
(function (root) {
  "use strict";

  const SECTIONS = ["details", "ingredients", "steps", "notes"];
  const RESERVED_IDS = new Set(["constructor", "prototype", "__proto__"]);
  const MAX_PHOTO_CHARACTERS = 1000000;
  const MAX_RECIPE_BYTES = 1500000;
  const MAX_TEXT_LENGTH = 100000;
  const TIME_TAG = "⏱ Total time: ";
  const ADDED_TAG = "📅 Added: ";
  const COLOR_TAG = "🎨 Card colour: ";
  const PLAN_TAG = "\u2063kins-cookbook/meal-plans: ";
  const COOK_TAG = "\u2063kins-cookbook/cooked/v1: ";
  const CARD_COLORS = Object.freeze({
    coral: "Coral",
    orange: "Orange",
    yellow: "Yellow",
    "light-green": "Light green",
    mint: "Mint",
    "light-blue": "Light blue",
    blue: "Blue",
    purple: "Purple",
    pink: "Pink",
    beige: "Beige",
    grey: "Grey"
  });
  const LEGACY_CARD_COLORS = new Map([
    ["tomato", "coral"], ["basil", "light-green"], ["honey", "yellow"], ["plum", "purple"]
  ]);
  const currentCardColor = value => LEGACY_CARD_COLORS.get(value) ?? value;
  const DELETED_TAG = "\u2063kins-cookbook/deleted/v1";
  const TAG_SEPARATOR = " · ";
  const LITERAL_TAG = "⏱ Tag: ";
  const isReservedTag = tag => tag === DELETED_TAG || [TIME_TAG, ADDED_TAG, COLOR_TAG, PLAN_TAG, COOK_TAG, LITERAL_TAG].some(prefix => tag.startsWith(prefix));

  // v1 requires nonempty lists. Older clients can display these empty-state
  // labels. The prefix distinguishes them from a cook's actual instructions.
  const EMPTY_PREFIX = "\u2063";
  // The v1 service stores strings. This invisible prefix keeps titled steps readable
  // on older clients. Literal text starting with EMPTY_PREFIX is already escaped.
  const TITLED_STEP = EMPTY_PREFIX + "\u2060";
  // Inline style switches stay invisible on older clients that display v1 step strings.
  const INLINE_STEP = EMPTY_PREFIX + "\u2062";
  const BOLD = "\u2060", ITALIC = "\u2062";

  function stepRuns(step) {
    if (step.runs) return step.runs;
    const body = step.text ?? step;
    if (!step.boldFirstLine) return [{ text: body, bold: false, italic: false }];
    const title = body.split(/[\r\n]/, 1)[0];
    return [{ text: title, bold: true, italic: false }, { text: body.slice(title.length), bold: false, italic: false }];
  }

  function encodeRuns(runs) {
    let bold = false, italic = false, result = INLINE_STEP;
    for (const run of runs) {
      if (bold !== run.bold) result += BOLD;
      if (italic !== run.italic) result += ITALIC;
      result += run.text.replace(/[\u2060\u2062\u2063]/g, EMPTY_PREFIX + "$&");
      bold = run.bold;
      italic = run.italic;
    }
    return result;
  }

  function decodeRuns(value) {
    const runs = [];
    let bold = false, italic = false, part = "";
    for (let i = INLINE_STEP.length; i < value.length; i++) {
      const char = value[i];
      if (char === EMPTY_PREFIX && i + 1 < value.length) part += value[++i];
      else if (char === BOLD || char === ITALIC) {
        if (part) runs.push({ text: part, bold, italic });
        part = "";
        if (char === BOLD) bold = !bold;
        else italic = !italic;
      } else part += char;
    }
    if (part) runs.push({ text: part, bold, italic });
    return { runs };
  }

  function sharedItems(items, section, writing) {
    const steps = section === "steps";
    const marker = EMPTY_PREFIX + (steps ? "No steps added yet." : "No ingredients added yet.");
    if (writing && !items.length) return [marker];
    if (writing) return items.map(item => {
      if (steps && item.runs) return encodeRuns(item.runs);
      if (steps && item.boldFirstLine) return TITLED_STEP + item.text;
      return item.startsWith(EMPTY_PREFIX) ? EMPTY_PREFIX + item : item;
    });
    return items.filter(item => item !== marker).map(item => {
      if (steps && item.startsWith(INLINE_STEP)) return decodeRuns(item);
      if (steps && item.startsWith(TITLED_STEP)) return { text: item.slice(TITLED_STEP.length), boldFirstLine: true };
      return item.startsWith(EMPTY_PREFIX + EMPTY_PREFIX) ? item.slice(1) : item;
    });
  }

  function sharedSection(section, value, writing = true) {
    if (section === "steps") return sharedItems(value, section, writing);
    if (section !== "ingredients") return value;
    const groups = writing && !value.length ? [{ title: "", items: [] }] : value;
    return groups.map(group => ({ title: group.title, items: sharedItems(group.items, section, writing) }))
      .filter(group => writing || group.title || group.items.length);
  }

  // The shared v1 API only stores title, servings, tags and photo in details.
  // Encode optional metadata at the boundary. Exports keep separate fields.
  function forSharedApi({ totalTime, createdAt, cardColor, excludeFromMealPlans, cookedDates, tags, ...fields }) {
    const stored = tags.map(tag => isReservedTag(tag) ? LITERAL_TAG + tag : tag);
    if (totalTime) stored.push(TIME_TAG + totalTime);
    if (stored.length > 1000) throw new Error("A recipe with a total time can have up to 999 tags.");
    if (excludeFromMealPlans) addMetadataTag(stored, PLAN_TAG + "excluded");
    if (cardColor) addMetadataTag(stored, COLOR_TAG + currentCardColor(cardColor));
    if (createdAt) addMetadataTag(stored, ADDED_TAG + createdAt);
    if (cookedDates?.length) addMetadataTag(stored, COOK_TAG + cookingDates(cookedDates).join(","));
    if (fields.ingredients) fields.ingredients = sharedSection("ingredients", fields.ingredients);
    if (fields.steps) fields.steps = sharedSection("steps", fields.steps);
    return { ...fields, tags: stored };
  }

  // Pack metadata with an existing tag only when the v1 list is already full.
  function addMetadataTag(tags, stamp) {
    if (stamp.length > MAX_TEXT_LENGTH) throw new Error("This recipe is too large to save.");
    if (tags.length < 1000) { tags.push(stamp); return; }
    const index = tags.findIndex(tag => stamp.length + TAG_SEPARATOR.length + tag.length <= 100000);
    if (index < 0) throw new Error("This recipe is too large to save.");
    tags[index] = stamp + TAG_SEPARATOR + tags[index];
  }

  function takeMetadataTag(tags, prefix, valid) {
    for (const [index, tag] of tags.entries()) {
      if (!tag.startsWith(prefix)) continue;
      const payload = tag.slice(prefix.length);
      const [value] = payload.split(TAG_SEPARATOR, 1);
      if (!valid(value)) continue;
      if (payload === value) tags.splice(index, 1);
      else tags[index] = payload.slice(value.length + TAG_SEPARATOR.length);
      return value;
    }
    return "";
  }

  function validCookDay(day) {
    return typeof day === "string" && /^\d{4}-\d{2}-\d{2}$/.test(day) && validTimestamp(day) &&
      new Date(day).toISOString().slice(0, 10) === day;
  }

  function cookingDates(dates = []) {
    if (!Array.isArray(dates) || !dates.every(validCookDay)) throw new Error("Cooking history needs valid calendar dates.");
    return [...new Set(dates)].sort();
  }

  // The v1 service timestamps every write. Recognise an unchanged recipe after a
  // cooking-only write so Recipe info can still show the last actual content edit.
  function contentSignature(recipe, tags) {
    const content = JSON.stringify([recipe.title, recipe.servings, tags, recipe.photo, recipe.ingredients, recipe.steps, recipe.notes]);
    let hash = 2166136261;
    for (let i = 0; i < content.length; i++) hash = Math.imul(hash ^ content.charCodeAt(i), 16777619);
    return content.length + "-" + (hash >>> 0).toString(16);
  }

  function readCooking(value, tags) {
    const payload = takeMetadataTag(tags, COOK_TAG, part => {
      const [days, signature, edited, extra] = part.split("|");
      return (days ? days.split(",").every(validCookDay) : Boolean(signature)) && extra === undefined &&
        (signature === undefined || (/^\d+-[0-9a-f]+$/.test(signature) && (edited === "" || validTimestamp(edited))));
    });
    if (!payload) return {};
    const [dates, signature, edited] = payload.split("|");
    return {
      cookedDates: dates ? cookingDates(dates.split(",")) : [],
      ...(signature && signature === contentSignature(value, tags) && { updatedAt: edited })
    };
  }

  // Start from the exact server record, retaining even metadata from older clients.
  function setCookDay(raw, day, cooked) {
    if (!validCookDay(day)) throw new Error("Choose a valid cooking date.");
    const tags = [...raw.tags];
    const history = readCooking(raw, tags);
    const dates = history.cookedDates || [];
    if (dates.includes(day) === cooked) return raw;
    const next = cooked ? cookingDates([...dates, day]) : dates.filter(date => date !== day);
    // Keep the content-edit timestamp even when the very last cook is removed.
    const stamp = [next.join(","), contentSignature(raw, tags), history.updatedAt ?? raw.updatedAt ?? ""];
    addMetadataTag(tags, COOK_TAG + stamp.join("|"));
    return { ...raw, tags };
  }

  const recordCookDay = (raw, day) => setCookDay(raw, day, true);
  const removeCookDay = (raw, day) => setCookDay(raw, day, false);

  function fromSharedApi(value) {
    record(value, "Recipe");
    const tags = list(value.tags, "Tags", true);
    const history = readCooking(value, tags);
    const createdAt = takeMetadataTag(tags, ADDED_TAG, validTimestamp);
    const cardColor = takeMetadataTag(tags, COLOR_TAG, value => Object.hasOwn(CARD_COLORS, currentCardColor(value)));
    const excluded = takeMetadataTag(tags, PLAN_TAG, value => value === "excluded");
    // Earlier clients can append more tags after the duration.
    const index = tags.findIndex(tag => tag.startsWith(TIME_TAG) && tag.length <= TIME_TAG.length + 100 && !/[\r\n]/.test(tag));
    const totalTime = index < 0 ? "" : tags.splice(index, 1)[0].slice(TIME_TAG.length);
    return {
      ...value,
      ...history,
      steps: sharedSection("steps", list(value.steps, "Steps"), false),
      ...(totalTime && { totalTime }),
      ...(createdAt && { createdAt }),
      ...(excluded && { excludeFromMealPlans: true }),
      ...(cardColor && { cardColor }),
      tags: tags.map(tag => tag.startsWith(LITERAL_TAG) && isReservedTag(tag.slice(LITERAL_TAG.length)) ? tag.slice(LITERAL_TAG.length) : tag)
    };
  }

  function record(value, label) {
    if (!value || typeof value !== "object" || Array.isArray(value)) {
      throw new Error(label + " must be an object.");
    }
    return value;
  }

  function text(value, label, fallback) {
    if (value === undefined && fallback !== undefined) return fallback;
    if (typeof value !== "string" || value.length > MAX_TEXT_LENGTH) {
      throw new Error(label + " must be text.");
    }
    return value.trim();
  }

  function nonempty(value, label) {
    const result = text(value, label);
    if (!result) throw new Error(label + " cannot be empty.");
    return result;
  }

  function recipeId(value) {
    if (typeof value !== "string" || value.length > 180 ||
        !/^[a-z0-9]+(?:-[a-z0-9]+)*$/.test(value) || RESERVED_IDS.has(value)) {
      throw new Error("Recipe IDs must be stable lowercase names separated by hyphens.");
    }
    return value;
  }

  function validTimestamp(value) {
    return typeof value === "string" && value.length <= 40 &&
      /^\d{4}-\d{2}-\d{2}(?:T\d{2}:\d{2}:\d{2}(?:\.\d+)?(?:Z|[+-]\d{2}:\d{2}))?$/.test(value) &&
      Number.isFinite(Date.parse(value));
  }

  function timestamp(value, label) {
    if (value === undefined || value === "") return "";
    if (!validTimestamp(value)) {
      throw new Error(label + " must be an ISO date or timestamp.");
    }
    return value;
  }

  function photo(value) {
    if (value === undefined || value === null) return null;
    record(value, "Photo");
    if (typeof value.src !== "string" || value.src.length > MAX_PHOTO_CHARACTERS) {
      throw new Error("Choose a smaller photo.");
    }
    const src = value.src.trim();
    if (!src || /[\u0000-\u001f\u007f\\]/.test(src)) {
      throw new Error("The photo address is not valid.");
    }
    if (/^data:/i.test(src)) {
      if (!/^data:image\/(?:jpeg|png|webp);base64,[a-z0-9+/]+={0,2}$/i.test(src)) {
        throw new Error("Photos must be JPEG, PNG or WebP images.");
      }
    } else if (/^[a-z][a-z0-9+.-]*:/i.test(src)) {
      let parsed;
      try { parsed = new URL(src); } catch { /* Report the useful message below. */ }
      if (!parsed || parsed.protocol !== "https:" || !parsed.hostname || parsed.username || parsed.password) {
        throw new Error("Use an https photo address or a local photo file.");
      }
    } else if (src.startsWith("//") || src.startsWith("#") || src.startsWith("?")) {
      throw new Error("Use an https photo address or a local photo file.");
    }
    return { src, alt: text(value.alt, "Photo description", "") };
  }

  function list(value, label, fallback, normalizeItem = text) {
    if (value === undefined && fallback) return [];
    if (!Array.isArray(value) || value.length > 1000) throw new Error(label + " must be a list.");
    return value.map(item => normalizeItem(item, label)).filter(Boolean);
  }

  function normalizeRuns(value) {
    if (!Array.isArray(value) || value.length > MAX_TEXT_LENGTH) throw new Error("Invalid step formatting.");
    const runs = [];
    let length = 0;
    for (const run of value) {
      if (typeof run?.text !== "string" || typeof run.bold !== "boolean" || typeof run.italic !== "boolean") {
        throw new Error("Invalid step formatting.");
      }
      length += run.text.length;
      if (length > MAX_TEXT_LENGTH) throw new Error("This step is too long. Split it into two steps.");
      const part = runs.length ? run.text : run.text.trimStart();
      if (!part) continue;
      const last = runs.at(-1);
      if (last && last.bold === run.bold && last.italic === run.italic) last.text += part;
      else runs.push({ text: part, bold: run.bold, italic: run.italic });
    }
    while (runs.length) {
      const last = runs.at(-1);
      last.text = last.text.trimEnd();
      if (last.text) break;
      runs.pop();
    }
    if (!runs.length) return "";
    const [first, rest] = runs;
    if (runs.length === 1 && !first.bold && !first.italic) return first.text;
    // Keep the familiar wire representation when the marks describe an old step title.
    if (first.bold && !first.italic && !/[\r\n]/.test(first.text) &&
        (runs.length === 1 || (runs.length === 2 && !rest.bold && !rest.italic && /^[\r\n]/.test(rest.text)))) {
      return normalizeStep({ text: first.text + (rest?.text || ""), boldFirstLine: true }, "Step");
    }
    if (encodeRuns(runs).length > MAX_TEXT_LENGTH) throw new Error("This step is too long. Split it into two steps.");
    return { runs };
  }

  function normalizeStep(step, label) {
    if (typeof step === "string") return text(step, label);
    record(step, "Step");
    if (Object.hasOwn(step, "runs")) return normalizeRuns(step.runs);
    if (typeof step.boldFirstLine !== "boolean") throw new Error("Invalid step formatting.");
    const body = text(step.text, label);
    if (!body || !step.boldFirstLine) return body;
    if (body.length + TITLED_STEP.length > MAX_TEXT_LENGTH) throw new Error("This step is too long. Split it into two steps.");
    return { text: body, boldFirstLine: true };
  }

  function normalizeSection(section, value) {
    if (section === "details") {
      record(value, "Recipe details");
      const totalTime = text(value.totalTime, "Total time", "");
      const cardColor = currentCardColor(text(value.cardColor, "Card colour", ""));
      if (cardColor && !Object.hasOwn(CARD_COLORS, cardColor)) throw new Error("Choose a card colour from the palette.");
      if (value.excludeFromMealPlans !== undefined && typeof value.excludeFromMealPlans !== "boolean") throw new Error("Meal plan exclusion must be true or false.");
      if (totalTime.length > 100 || /[\r\n]/.test(totalTime)) throw new Error("Enter total time on one line, using up to 100 characters.");
      return {
        title: nonempty(value.title, "Recipe title"),
        servings: text(value.servings, "Servings", ""),
        ...(totalTime && { totalTime }),
        ...(cardColor && { cardColor }),
        ...(value.excludeFromMealPlans && { excludeFromMealPlans: true }),
        tags: [...new Set(list(value.tags, "Tags", true))],
        photo: photo(value.photo)
      };
    }
    if (section === "ingredients") {
      if (!Array.isArray(value) || value.length > 100) {
        throw new Error("Use a list of up to 100 ingredient groups.");
      }
      return value.map(group => {
        record(group, "Ingredient group");
        const items = list(group.items, "Ingredients");
        return { title: text(group.title, "Ingredient group title", ""), items };
      }).filter(group => group.title || group.items.length);
    }
    if (section === "steps") return list(value, "Steps", false, normalizeStep);
    if (section === "notes") return text(value, "Notes", "");
    throw new Error("Unknown recipe section.");
  }

  function normalizeRecipe(value) {
    record(value, "Recipe");
    const createdAt = timestamp(value.createdAt, "Date added");
    const cookedDates = cookingDates(value.cookedDates);
    const recipe = {
      id: recipeId(value.id),
      ...normalizeSection("details", value),
      ingredients: normalizeSection("ingredients", value.ingredients),
      steps: normalizeSection("steps", value.steps),
      notes: normalizeSection("notes", value.notes),
      ...(createdAt && { createdAt }),
      ...(cookedDates.length && { cookedDates }),
      updatedAt: timestamp(value.updatedAt, "Recipe update date")
    };
    if (new TextEncoder().encode(JSON.stringify(recipe)).length > MAX_RECIPE_BYTES) {
      throw new Error("This recipe is too large to save. Use a smaller photo or shorten its contents.");
    }
    return recipe;
  }

  // The deployed v1 service can replace a row atomically but cannot remove it.
  // Clear its contents and reserve the ID. Newer servers remove the row itself.
  function deletionRecord(id) {
    return {
      ...forSharedApi(normalizeRecipe({ id, title: "Deleted recipe", tags: [], ingredients: [], steps: [] })),
      tags: [DELETED_TAG]
    };
  }

  function normalizeCatalogue(value, { shared = false } = {}) {
    record(value, "Recipe collection");
    if (value.schemaVersion !== 1) throw new Error("This recipe format is not supported. Expected schemaVersion 1.");
    if (!Array.isArray(value.recipes) || value.recipes.length > 1000) {
      throw new Error("The recipe collection must contain a recipes list.");
    }
    const seen = new Set();
    const recipes = [];
    for (const item of value.recipes) {
      const recipe = normalizeRecipe(shared ? fromSharedApi(item) : item);
      if (shared) {
        recipe.ingredients = sharedSection("ingredients", recipe.ingredients, false);
      }
      if (seen.has(recipe.id)) throw new Error("Duplicate recipe ID: " + recipe.id);
      seen.add(recipe.id);
      if (shared && item.title === "Deleted recipe" && item.tags?.includes(DELETED_TAG)) continue;
      recipes.push(recipe);
    }
    return { schemaVersion: 1, recipes };
  }

  function getSection(recipe, section) {
    if (section === "details") {
      return normalizeSection(section, recipe);
    }
    if (!SECTIONS.includes(section)) throw new Error("Unknown recipe section.");
    return normalizeSection(section, recipe[section]);
  }

  function fold(value) {
    return value.normalize("NFKD").replace(/[\u0300-\u036f]/g, "").toLocaleLowerCase();
  }

  function filterRecipes(recipes, query) {
    const words = fold(String(query || "")).trim().split(/\s+/).filter(Boolean);
    if (!words.length) return [...recipes];
    return recipes.filter(recipe => {
      const haystack = fold([
        recipe.title, recipe.servings, recipe.totalTime, ...recipe.tags,
        ...recipe.ingredients.flatMap(group => [group.title, ...group.items]),
        ...recipe.steps.map(step => step.runs ? step.runs.map(run => run.text).join("") : step.text ?? step), recipe.notes
      ].join(" "));
      return words.every(word => haystack.includes(word));
    });
  }

  function servingRange(text) {
    const match = /^(?:serves?\s+)?(\d+)(?:\s*(?:[-–—]|to)\s*(\d+))?(?:\s+(?:people|persons?|portions?|servings?))?$/i.exec((text || "").trim());
    if (!match) return null;
    const min = Number(match[1]), max = Number(match[2] || min);
    return min > 0 && max >= min && Number.isSafeInteger(max) ? { min, max } : null;
  }

  function timeMinutes(text) {
    const match = /^(?:(\d+(?:\.\d+)?)\s*(?:h|hr|hrs|hours?)\s*)?(?:(\d+)\s*(?:m|min|mins|minutes?)?)?$/i.exec((text || "").trim());
    if (!match) return null;
    const minutes = Number(match[1] || 0) * 60 + Number(match[2] || 0);
    return minutes > 0 && Number.isSafeInteger(minutes) ? minutes : null;
  }

  function servingLabel(text) {
    const range = servingRange(text);
    if (!range) return text;
    return range.min === range.max ? String(range.min) : range.min + "–" + range.max;
  }

  function tagName(text) {
    const name = text.trim().replace(/\s+/g, " ");
    return /^(veg|veggie|vegetarian)$/i.test(name) ? "Vegetarian" : name;
  }

  function sortRecipes(recipes, order = "name-asc") {
    const byDate = order === "newest" || order === "oldest";
    const measure = order.startsWith("time-") ? r => timeMinutes(r.totalTime)
      : order.startsWith("serves-") ? r => servingRange(r.servings)?.min : null;
    return [...recipes].sort((a, b) => {
      if (order === "recently-cooked" || order === "least-recently-cooked") {
        const left = a.cookedDates?.at(-1) || "", right = b.cookedDates?.at(-1) || "";
        if (Boolean(left) !== Boolean(right)) return left ? -1 : 1;
        if (left !== right) return order === "recently-cooked" ? right.localeCompare(left) : left.localeCompare(right);
      }
      if (measure) {
        const left = measure(a), right = measure(b);
        if ((left == null) !== (right == null)) return left == null ? 1 : -1;
        if (left !== right) return order.endsWith("-desc") ? right - left : left - right;
      }
      if (byDate) {
        if (Boolean(a.createdAt) !== Boolean(b.createdAt)) return a.createdAt ? -1 : 1;
        if (a.createdAt) {
          const delta = Date.parse(a.createdAt) - Date.parse(b.createdAt);
          if (delta) return order === "newest" ? -delta : delta;
        }
      }
      const byName = a.title.localeCompare(b.title, "en");
      return (order === "name-desc" ? -byName : byName) || a.id.localeCompare(b.id, "en");
    });
  }

  const api = { CARD_COLORS, deletionRecord, recordCookDay, removeCookDay, stepRuns, normalizeCatalogue, normalizeRecipe, normalizeSection, getSection, filterRecipes, sortRecipes, forSharedApi, sharedSection, servingRange, servingLabel, timeMinutes, tagName };
  root.RecipeModel = api;
  if (typeof module !== "undefined" && module.exports) module.exports = api;
})(globalThis);
