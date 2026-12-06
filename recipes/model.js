/* Shared, DOM-free recipe validation and local-edit merging. */
(function (root) {
  "use strict";

  const SECTIONS = ["details", "ingredients", "steps", "notes"];
  const RESERVED_IDS = new Set(["constructor", "prototype", "__proto__"]);
  const own = (object, key) => Object.prototype.hasOwnProperty.call(object, key);
  const copy = value => JSON.parse(JSON.stringify(value));
  const same = (left, right) => JSON.stringify(left) === JSON.stringify(right);
  const dictionary = () => Object.create(null);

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

  function timestamp(value, label) {
    if (value === undefined || value === "") return "";
    if (typeof value !== "string" || value.length > 40 ||
        !/^\d{4}-\d{2}-\d{2}(?:T\d{2}:\d{2}:\d{2}(?:\.\d+)?(?:Z|[+-]\d{2}:\d{2}))?$/.test(value) ||
        !Number.isFinite(Date.parse(value))) {
      throw new Error(label + " must be an ISO date or timestamp.");
    }
    return value;
  }

  function photo(value) {
    if (value === undefined || value === null) return null;
    record(value, "Photo");
    if (typeof value.src !== "string" || value.src.length > 5000000) {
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
      return {
        title: nonempty(value.title, "Recipe title"),
        servings: text(value.servings, "Servings", ""),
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
    return {
      id: recipeId(value.id),
      ...normalizeSection("details", value),
      ingredients: normalizeSection("ingredients", value.ingredients),
      steps: normalizeSection("steps", value.steps),
      notes: normalizeSection("notes", value.notes),
      updatedAt: timestamp(value.updatedAt, "Recipe update date")
    };
  }

  function normalizeCatalogue(value) {
    record(value, "Recipe collection");
    if (value.schemaVersion !== 1) throw new Error("This recipe format is not supported. Expected schemaVersion 1.");
    if (!Array.isArray(value.recipes) || value.recipes.length > 1000) {
      throw new Error("The recipe collection must contain a recipes list.");
    }
    const seen = new Set();
    const recipes = value.recipes.map(item => {
      const recipe = normalizeRecipe(item);
      if (seen.has(recipe.id)) throw new Error("Duplicate recipe ID: " + recipe.id);
      seen.add(recipe.id);
      return recipe;
    });
    return { schemaVersion: 1, recipes };
  }

  function emptyState() {
    return { schemaVersion: 1, overrides: dictionary(), customRecipes: dictionary() };
  }

  function normalizeState(value) {
    if (value === undefined || value === null) return emptyState();
    record(value, "Saved edits");
    if (value.schemaVersion !== 1) throw new Error("This saved-edit format is not supported.");
    const result = emptyState();
    const overrides = record(value.overrides === undefined ? {} : value.overrides, "Saved overrides");
    const customRecipes = record(value.customRecipes === undefined ? {} : value.customRecipes, "Imported recipes");
    for (const [key, incoming] of Object.entries(overrides)) {
      const id = recipeId(key);
      record(incoming, "Recipe overrides");
      const patches = dictionary();
      for (const [section, patch] of Object.entries(incoming)) {
        if (!SECTIONS.includes(section)) throw new Error("Unknown saved recipe section.");
        record(patch, "Saved section");
        if (!own(patch, "value") || !own(patch, "base")) {
          throw new Error("A saved section is missing its value or original version.");
        }
        patches[section] = {
          value: normalizeSection(section, patch.value),
          base: normalizeSection(section, patch.base),
          updatedAt: timestamp(patch.updatedAt, "Saved edit date")
        };
      }
      if (Object.keys(patches).length) result.overrides[id] = patches;
    }
    for (const [key, incoming] of Object.entries(customRecipes)) {
      const id = recipeId(key);
      const recipe = normalizeRecipe(incoming);
      if (recipe.id !== id) throw new Error("An imported recipe ID does not match its saved key.");
      result.customRecipes[id] = recipe;
    }
    return result;
  }

  function getSection(recipe, section) {
    if (section === "details") {
      return normalizeSection(section, recipe);
    }
    if (!SECTIONS.includes(section)) throw new Error("Unknown recipe section.");
    return normalizeSection(section, recipe[section]);
  }

  function mergeRecipes(catalogue, state) {
    const base = normalizeCatalogue(catalogue);
    const saved = normalizeState(state);
    const existing = new Set(base.recipes.map(recipe => recipe.id));
    const recipes = [...base.recipes, ...Object.values(saved.customRecipes).filter(recipe => !existing.has(recipe.id))];
    return recipes.map(recipe => {
      const merged = copy(recipe);
      const patches = own(saved.overrides, recipe.id) ? saved.overrides[recipe.id] : {};
      for (const [section, patch] of Object.entries(patches)) {
        if (section === "details") Object.assign(merged, copy(patch.value));
        else merged[section] = copy(patch.value);
        if (patch.updatedAt && (!merged.updatedAt || Date.parse(patch.updatedAt) > Date.parse(merged.updatedAt))) {
          merged.updatedAt = patch.updatedAt;
        }
      }
      return merged;
    });
  }

  function updateSection(catalogue, state, id, section, value, now = new Date().toISOString()) {
    recipeId(id);
    const base = normalizeCatalogue(catalogue);
    const next = normalizeState(state);
    const recipe = base.recipes.find(item => item.id === id) || (own(next.customRecipes, id) ? next.customRecipes[id] : null);
    if (!recipe) throw new Error("This recipe is no longer available.");
    const normalized = normalizeSection(section, value);
    const baseValue = getSection(recipe, section);
    if (same(normalized, baseValue)) return resetSection(next, id, section);
    if (!own(next.overrides, id)) next.overrides[id] = dictionary();
    const previous = next.overrides[id][section];
    next.overrides[id][section] = {
      value: normalized,
      base: previous ? previous.base : baseValue,
      updatedAt: timestamp(now, "Saved edit date")
    };
    return next;
  }

  function resetSection(state, id, section) {
    recipeId(id);
    if (!SECTIONS.includes(section)) throw new Error("Unknown recipe section.");
    const next = normalizeState(state);
    if (own(next.overrides, id)) {
      delete next.overrides[id][section];
      if (!Object.keys(next.overrides[id]).length) delete next.overrides[id];
    }
    return next;
  }

  function importRecipes(catalogue, state, imported, now = new Date().toISOString()) {
    const base = normalizeCatalogue(catalogue);
    const incoming = normalizeCatalogue(imported);
    let next = normalizeState(state);
    const ids = new Set(base.recipes.map(recipe => recipe.id));
    timestamp(now, "Import date");
    for (const recipe of incoming.recipes) {
      if (ids.has(recipe.id)) {
        for (const section of SECTIONS) next = updateSection(base, next, recipe.id, section, getSection(recipe, section), now);
      } else {
        next.customRecipes[recipe.id] = recipe;
        delete next.overrides[recipe.id];
      }
    }
    return next;
  }

  function fold(value) {
    return value.normalize("NFKD").replace(/[\u0300-\u036f]/g, "").toLocaleLowerCase();
  }

  function filterRecipes(recipes, query) {
    const words = fold(String(query || "")).trim().split(/\s+/).filter(Boolean);
    if (!words.length) return [...recipes];
    return recipes.filter(recipe => {
      const haystack = fold([
        recipe.title, recipe.servings, ...recipe.tags,
        ...recipe.ingredients.flatMap(group => [group.title, ...group.items]),
        ...recipe.steps, recipe.notes
      ].join(" "));
      return words.every(word => haystack.includes(word));
    });
  }

  function sectionConflict(baseRecipe, state, id, section) {
    if (!baseRecipe) return false;
    const saved = normalizeState(state);
    const patch = own(saved.overrides, id) ? saved.overrides[id][section] : null;
    if (!patch) return false;
    const current = getSection(baseRecipe, section);
    return !same(current, patch.base) && !same(current, patch.value);
  }

  const api = {
    normalizeCatalogue, normalizeRecipe, normalizeState, normalizeSection, emptyState,
    getSection, mergeRecipes, updateSection, resetSection, importRecipes, filterRecipes, sectionConflict
  };
  root.RecipeModel = api;
  if (typeof module !== "undefined" && module.exports) module.exports = api;
})(globalThis);
