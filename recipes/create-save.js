/* New recipes use the shared API, with stable IDs and confirmation on retries. */
(function (root) {
  "use strict";

  // The server stores uploads by content hash. Match their saved URLs after a lost response.
  async function storedPhoto(photo, apiBase) {
    if (!photo || !/^data:/i.test(photo.src)) return photo;
    const match = /^data:image\/(jpeg|png|webp);base64,(.+)$/i.exec(photo.src);
    const bytes = Uint8Array.from(atob(match[2]), character => character.charCodeAt(0));
    const digest = await root.crypto.subtle.digest("SHA-256", bytes);
    const hash = [...new Uint8Array(digest)].map(byte => byte.toString(16).padStart(2, "0")).join("");
    const extension = match[1].toLowerCase() === "jpeg" ? "jpg" : match[1].toLowerCase();
    return { ...photo, src: new URL("/api/photos/" + hash + "." + extension, apiBase).href };
  }

  function create({ model, apiRequest, onlineCatalogue, acceptCatalogue, apiBase }) {
    let busy = false;
    const attempts = new Map();

    async function fingerprint(value) {
      const recipe = model.normalizeRecipe(value);
      delete recipe.updatedAt;
      recipe.photo = await storedPhoto(recipe.photo, apiBase);
      return JSON.stringify(recipe);
    }

    function existingError(recipe) {
      return Object.assign(new Error("A recipe with this ID is already saved online. Open the saved recipe to check or edit it. Your draft is still here and has not replaced it."), {
        code: "RECIPE_ALREADY_EXISTS", recipeId: recipe.id
      });
    }

    function accept(value) {
      const next = onlineCatalogue(value);
      acceptCatalogue(value);
      return next;
    }

    async function confirmedExisting(catalogue, recipe, expected) {
      const existing = catalogue.recipes.find(item => item.id === recipe.id);
      if (!existing) return null;
      // A pre-existing ID is never an update target. Only this page's exact
      // previous submission can count as confirmation of an uncertain save.
      if (attempts.get(recipe.id) === expected && await fingerprint(existing) === expected) return existing;
      throw existingError(existing);
    }

    return async function saveRecipe(value) {
      if (busy) throw new Error("A recipe is already being saved. Wait for it to finish.");
      busy = true;
      try {
        const recipe = model.normalizeRecipe(value);
        recipe.updatedAt = ""; // The server owns the saved timestamp.
        const latest = accept(await apiRequest("/api/recipes"));
        // On an uncertain retry the original write may already be online.
        recipe.createdAt = latest.recipes.find(item => item.id === recipe.id)?.createdAt || new Date().toISOString();
        const expected = await fingerprint(recipe);
        const previous = await confirmedExisting(latest, recipe, expected);
        if (previous) return previous;
        attempts.set(recipe.id, expected);
        try {
          const result = accept(await apiRequest("/api/recipes/import", {
            method: "POST",
            body: JSON.stringify({ schemaVersion: 1, baseRevision: latest.revision, recipes: [model.forSharedApi(recipe)] })
          }));
          const saved = result.recipes.find(item => item.id === recipe.id);
          if (!saved) throw new Error("Couldn’t confirm this recipe was saved. Your draft is still here; try again.");
          return saved;
        } catch (error) {
          if (error.status === 409 && error.catalogue) {
            const current = accept(error.catalogue);
            const saved = await confirmedExisting(current, recipe, expected);
            if (saved) return saved;
            throw new Error("The cookbook changed while you were saving. Your draft is still here. Choose Add recipe again to save it with the latest cookbook.");
          }
          // A timeout or lost response is not proof of failure. Make one read
          // to confirm a completed save; never automatically repeat the write.
          if (!error.status || error.status >= 500) {
            let current;
            try { current = accept(await apiRequest("/api/recipes")); }
            catch { /* Keep the original error and the draft when offline. */ }
            if (current) {
              const saved = await confirmedExisting(current, recipe, expected);
              if (saved) return saved;
            }
          }
          throw error;
        }
      } finally { busy = false; }
    };
  }

  root.RecipeCreateSave = Object.freeze({ create, storedPhoto });
  if (typeof module === "object" && module.exports) module.exports = root.RecipeCreateSave;
})(globalThis);
