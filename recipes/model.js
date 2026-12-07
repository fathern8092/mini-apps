/* Shared, DOM-free recipe validation and search. The API owns saved data. */
(function (root) {
  "use strict";

  const SECTIONS = ["details", "ingredients", "steps", "notes"];
  const RESERVED_IDS = new Set(["constructor", "prototype", "__proto__"]);
  const MAX_PHOTO_CHARACTERS = 1000000;
  const MAX_RECIPE_BYTES = 1500000;
  const TIME_TAG = "⏱ Total time: ";
  const ADDED_TAG = "📅 Added: ";
  const COLOR_TAG = "🎨 Card colour: ";
  const CARD_COLORS = Object.freeze({ tomato: "Tomato", basil: "Basil", honey: "Honey", plum: "Plum" });
  const TAG_SEPARATOR = " · ";
  const LITERAL_TAG = "⏱ Tag: ";
  const isReservedTag = tag => [TIME_TAG, ADDED_TAG, COLOR_TAG, LITERAL_TAG].some(prefix => tag.startsWith(prefix));

  // The shared v1 API only stores title, servings, tags and photo in details.
  // Encode optional metadata at the boundary. Exports keep separate fields.
  function forSharedApi({ totalTime, createdAt, cardColor, tags, ...fields }) {
    const stored = tags.map(tag => isReservedTag(tag) ? LITERAL_TAG + tag : tag);
    if (totalTime) stored.push(TIME_TAG + totalTime);
    if (stored.length > 1000) throw new Error("A recipe with a total time can have up to 999 tags.");
    if (cardColor) addMetadataTag(stored, COLOR_TAG + cardColor);
    if (createdAt) addMetadataTag(stored, ADDED_TAG + createdAt);
    return { ...fields, tags: stored };
  }

  // Pack metadata with an existing tag only when the v1 list is already full.
  function addMetadataTag(tags, stamp) {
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

  function fromSharedApi(value) {
    record(value, "Recipe");
    const tags = list(value.tags, "Tags", true);
    const createdAt = takeMetadataTag(tags, ADDED_TAG, validTimestamp);
    const cardColor = takeMetadataTag(tags, COLOR_TAG, value => Object.hasOwn(CARD_COLORS, value));
    // Earlier clients can append more tags after the duration.
    const index = tags.findIndex(tag => tag.startsWith(TIME_TAG) && tag.length <= TIME_TAG.length + 100 && !/[\r\n]/.test(tag));
    const totalTime = index < 0 ? "" : tags.splice(index, 1)[0].slice(TIME_TAG.length);
    return {
      ...value,
      ...(totalTime && { totalTime }),
      ...(createdAt && { createdAt }),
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
    if (typeof value !== "string" || value.length > 100000) {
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

  function list(value, label, fallback) {
    if (value === undefined && fallback) return [];
    if (!Array.isArray(value) || value.length > 1000) throw new Error(label + " must be a list.");
    return value.map(item => text(item, label)).filter(Boolean);
  }

  function normalizeSection(section, value) {
    if (section === "details") {
      record(value, "Recipe details");
      const totalTime = text(value.totalTime, "Total time", "");
      const cardColor = text(value.cardColor, "Card colour", "");
      if (cardColor && !Object.hasOwn(CARD_COLORS, cardColor)) throw new Error("Choose a card colour from the palette.");
      if (totalTime.length > 100 || /[\r\n]/.test(totalTime)) throw new Error("Enter total time on one line, using up to 100 characters.");
      return {
        title: nonempty(value.title, "Recipe title"),
        servings: text(value.servings, "Servings", ""),
        ...(totalTime && { totalTime }),
        ...(cardColor && { cardColor }),
        tags: [...new Set(list(value.tags, "Tags", true))],
        photo: photo(value.photo)
      };
    }
    if (section === "ingredients") {
      if (!Array.isArray(value) || !value.length || value.length > 100) {
        throw new Error("Add at least one ingredient group.");
      }
      return value.map(group => {
        record(group, "Ingredient group");
        const items = list(group.items, "Ingredients");
        if (!items.length) throw new Error("Each ingredient group needs at least one ingredient.");
        return { title: text(group.title, "Ingredient group title", ""), items };
      });
    }
    if (section === "steps") {
      const steps = list(value, "Steps");
      if (!steps.length) throw new Error("Add at least one step.");
      return steps;
    }
    if (section === "notes") return text(value, "Notes", "");
    throw new Error("Unknown recipe section.");
  }

  function normalizeRecipe(value) {
    record(value, "Recipe");
    const createdAt = timestamp(value.createdAt, "Date added");
    const recipe = {
      id: recipeId(value.id),
      ...normalizeSection("details", value),
      ingredients: normalizeSection("ingredients", value.ingredients),
      steps: normalizeSection("steps", value.steps),
      notes: normalizeSection("notes", value.notes),
      ...(createdAt && { createdAt }),
      updatedAt: timestamp(value.updatedAt, "Recipe update date")
    };
    if (new TextEncoder().encode(JSON.stringify(recipe)).length > MAX_RECIPE_BYTES) {
      throw new Error("This recipe is too large to save. Use a smaller photo or shorten its contents.");
    }
    return recipe;
  }

  function normalizeCatalogue(value, { shared = false } = {}) {
    record(value, "Recipe collection");
    if (value.schemaVersion !== 1) throw new Error("This recipe format is not supported. Expected schemaVersion 1.");
    if (!Array.isArray(value.recipes) || value.recipes.length > 1000) {
      throw new Error("The recipe collection must contain a recipes list.");
    }
    const seen = new Set();
    const recipes = value.recipes.map(item => {
      const recipe = normalizeRecipe(shared ? fromSharedApi(item) : item);
      if (seen.has(recipe.id)) throw new Error("Duplicate recipe ID: " + recipe.id);
      seen.add(recipe.id);
      return recipe;
    });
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
        ...recipe.steps, recipe.notes
      ].join(" "));
      return words.every(word => haystack.includes(word));
    });
  }

  function sortRecipes(recipes, order = "name-asc") {
    const byDate = order === "newest" || order === "oldest";
    return [...recipes].sort((a, b) => {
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

  const api = { CARD_COLORS, normalizeCatalogue, normalizeRecipe, normalizeSection, getSection, filterRecipes, sortRecipes, forSharedApi };
  root.RecipeModel = api;
  if (typeof module !== "undefined" && module.exports) module.exports = api;
})(globalThis);
