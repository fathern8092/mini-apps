(function (root, factory) {
  "use strict";
  if (typeof module === "object" && module.exports) module.exports = factory;
  else root.RecipeCreateAI = factory(root);
})(typeof globalThis !== "undefined" ? globalThis : this, function (environment) {
  "use strict";

  const MAX_TEXT_LENGTH = 30000;
  const TIMEOUT_MS = 55000;
  const INVALID_CONTROLS = /[\u0000-\u0008\u000b\u000c\u000e-\u001f\u007f]/;
  const RECIPE_FIELDS = ["title", "servings", "tags", "ingredients", "steps", "notes"];
  const failure = (code, message) => Object.assign(new Error(message), { code });
  const cancelled = () => new DOMException("Cancelled", "AbortError");

  function connection() {
    try { return environment.MiniAppsConnection?.read() || null; }
    catch { return null; }
  }

  function inputText(value) {
    if (typeof value !== "string" || !value.trim()) {
      throw failure("AI_INPUT", "Paste the recipe text, including its ingredients and steps, before organising it.");
    }
    if (value.length > MAX_TEXT_LENGTH) {
      throw failure("AI_TEXT_LIMIT", "Paste one recipe at a time, up to 30,000 characters. Your text is still here to shorten or copy into a blank recipe.");
    }
    // Word processors and PDFs can put soft line breaks and page breaks on the clipboard.
    const text = value.replace(/[\v\f]/g, "\n");
    if (INVALID_CONTROLS.test(text)) {
      throw failure("AI_INPUT", "The pasted recipe contains an unsupported control character. Try copying it as plain text, or choose Fill in myself.");
    }
    return text;
  }

  function statedTotalTime(source) {
    // Recipe sites often put the label and the amount on adjacent lines.
    const match = /(?:^|[|•])[ \t]*total[ \t]+time\b[ \t]*[:–—-]?[ \t]*(?:\r?\n[ \t]*)?([^\r\n|•]+)/im.exec(source);
    const time = match?.[1].trim();
    if (!time || time.length > 100) return "";
    const startsWithAmount = /^(?:(?:about|around|approx\.?|approximately|up to|at least)\s+)?(?:\d|[¼½¾⅓⅔]|overnight\b|half\b|one\b)/i;
    const hasTimeUnit = /(?:\d\s*[dhms]|seconds?|secs?|minutes?|mins?|hours?|hrs?|days?|overnight)\b/i;
    return startsWithAmount.test(time) && hasTimeUnit.test(time) ? time : "";
  }

  function validateResult(value) {
    const invalid = () => failure("AI_RESULT", "AI returned an incomplete or unreadable recipe. Your original text is still here; try again or use a blank recipe.");
    const objectWith = (object, fields) => object && typeof object === "object" && !Array.isArray(object) &&
      Object.keys(object).length === fields.length && fields.every(field => Object.hasOwn(object, field));
    const text = (item, limit, allowEmpty = false) => {
      if (typeof item !== "string" || item.length > limit || INVALID_CONTROLS.test(item) || (!allowEmpty && !item.trim())) throw invalid();
      return item.trim();
    };
    const list = (items, count, length) => {
      if (!Array.isArray(items) || items.length > count) throw invalid();
      return items.map(item => text(item, length));
    };
    if (!objectWith(value, ["recipe", "warnings"]) || !objectWith(value.recipe, RECIPE_FIELDS)) throw invalid();
    const recipe = value.recipe;
    if (!Array.isArray(recipe.ingredients) || recipe.ingredients.length > 40) throw invalid();
    let ingredientCount = 0;
    const ingredients = recipe.ingredients.map(group => {
      if (!objectWith(group, ["title", "items"])) throw invalid();
      const items = list(group.items, 100, 500);
      ingredientCount += items.length;
      if (!items.length || ingredientCount > 300) throw invalid();
      return { title: text(group.title, 240, true), items };
    });
    // Empty fields are legitimate drafts when the source omits them. Required
    // recipe content is checked again by RecipeModel only when the user saves.
    return {
      recipe: {
        title: text(recipe.title, 240, true),
        servings: text(recipe.servings, 100, true),
        tags: list(recipe.tags, 12, 40),
        ingredients,
        steps: list(recipe.steps, 100, 2000),
        notes: text(recipe.notes, 8000, true)
      },
      warnings: list(value.warnings, 8, 300)
    };
  }

  async function parse(text, options = {}) {
    if (options.signal?.aborted) throw cancelled();
    const input = inputText(text);
    const settings = connection();
    if (!settings) throw failure("AI_NOT_CONNECTED", "Connect AI in Mini Apps settings on this device to organise a pasted recipe. You can also fill in a blank recipe.");
    try {
      const response = await environment.MiniAppsConnection.request("/recipes/parse", {
        connection: settings, method: "POST", timeoutMs: TIMEOUT_MS,
        signal: options.signal, body: { text: input }
      });
      if (options.signal?.aborted) throw cancelled();
      if (response.status === 404) throw failure("AI_UPDATE_REQUIRED", "Your Mini Apps AI service needs the recipe-import update. Your text is still here; you can use a blank recipe meanwhile.");
      if (response.status === 401 || response.status === 403) throw failure("AI_CONNECTION", "Check your AI connection in Mini Apps settings. Your pasted recipe is still here.");
      if (response.status === 429) throw failure("AI_BUSY", "AI is busy or has reached its usage limit. Your text is still here; try again shortly or use a blank recipe.");
      if (response.status === 413) throw failure("AI_TEXT_LIMIT", "This recipe text is too long. Paste one recipe at a time, up to 30,000 characters.");
      if (response.status === 400 || response.status === 415) throw failure("AI_INPUT", "The recipe text couldn’t be read. Check the pasted text and try again, or use a blank recipe.");
      if (response.status === 504) throw failure("AI_TIMEOUT", "AI took too long to organise this recipe. Your text is still here; try again or use a blank recipe.");
      if (!response.ok) throw failure("AI_UNAVAILABLE", "AI couldn’t organise this recipe. Your text is still here; try again or use a blank recipe.");
      let value;
      try { value = await response.json(); }
      catch { throw failure("AI_RESULT", "AI returned an unreadable recipe. Your original text is still here; try again or use a blank recipe."); }
      if (options.signal?.aborted) throw cancelled();
      const draft = validateResult(value);
      const total = statedTotalTime(input);
      if (total) draft.recipe.totalTime = total;
      return draft;
    } catch (error) {
      if (options.signal?.aborted) throw cancelled();
      if (typeof error?.code === "string") throw error;
      throw failure("AI_NETWORK", "Couldn’t reach AI to organise your recipe. Your text is still here; try again when connected or use a blank recipe.");
    }
  }

  return Object.freeze({ available: () => !!connection(), parse });
});
