(function (root, factory) {
  "use strict";
  if (typeof module === "object" && module.exports) module.exports = factory;
  else root.RecipeShoppingAI = factory(root);
})(typeof globalThis !== "undefined" ? globalThis : this, function (environment) {
  "use strict";

  const MAX_SOURCES = 150;
  const TIMEOUT_MS = 45000;
  const CATEGORIES = new Set(["produce", "meat", "dairy", "bread_eggs", "cupboard", "alcohol", "frozen"]);
  const PRESENTATION_CATEGORIES = new Set([...CATEGORIES, "other"]);
  const PLAIN_CONTROLS = /[\u0000-\u001f\u007f]/;
  const object = value => value !== null && typeof value === "object" && !Array.isArray(value);
  const plainText = (value, limit, empty = false) => typeof value === "string" && value.length <= limit &&
    (empty || !!value.trim()) && !PLAIN_CONTROLS.test(value);

  function failure(code, message) {
    return Object.assign(new Error(message), { code });
  }

  function connection() {
    try { return environment.MiniAppsConnection?.read() || null; }
    catch { return null; }
  }

  function sourceLabel(source) {
    const value = typeof source?.name === "string" && source.name.trim() ? source.name : source?.text;
    if (typeof value !== "string" || !value.trim()) return "an ingredient";
    const safe = value.replace(/[\u0000-\u001f\u007f\u200e\u200f\u202a-\u202e\u2066-\u2069<>]/g, " ").replace(/\s+/g, " ").trim();
    return "“" + (safe.length > 100 ? safe.slice(0, 97) + "…" : safe) + "”";
  }

  function sourceLabels(sources) {
    const shown = sources.slice(0, 3).map(sourceLabel).join(", ");
    return shown + (sources.length > 3 ? " and " + (sources.length - 3) + " more" : "");
  }

  function inputSources(sources) {
    if (!Array.isArray(sources) || !sources.length || sources.length > MAX_SOURCES) {
      throw failure("AI_LIST_LIMIT", "AI matching can handle up to 150 ingredient lines at a time. Your combined list is still available.");
    }
    const ids = new Set();
    return sources.map((source, index) => {
      if (!source || typeof source.id !== "string" || !/^[a-zA-Z0-9_-]{1,64}$/.test(source.id) ||
          ids.has(source.id) || typeof source.text !== "string" || !source.text.trim() ||
          source.text.length > 400 || /[\u0000-\u0008\u000b\u000c\u000e-\u001f\u007f]/.test(source.text) ||
          !plainText(source.name, 400)) {
        throw failure("AI_INPUT", "Ingredient " + (index + 1) + " (" + sourceLabel(source) + ") is too long, repeated or unreadable for AI matching. Check that ingredient; your basic shopping list is still available.");
      }
      ids.add(source.id);
      return { id: source.id, text: source.text, name: source.name,
        optional: !!source.optional, alternative: !!source.alternative, opaque: !!source.opaque };
    });
  }

  function validatePlan(value, sources) {
    const invalid = message => failure("AI_RESULT", message + " Your basic shopping list is still available.");
    if (!object(value) || !Array.isArray(value.groups)) throw invalid("AI matching returned no readable ingredient groups for " + sourceLabels(sources) + ".");
    if (!value.groups.length) throw invalid("AI matching left out every selected ingredient, including " + sourceLabels(sources) + ".");
    if (value.groups.length > MAX_SOURCES) throw invalid("AI matching returned too many ingredient groups to check safely.");
    const allowed = new Map(sources.map(source => [source.id, source]));
    const seen = new Set();
    const presentation = Object.hasOwn(value, "cleanedSources");
    const categoriesApplied = value.groups.some(group => group && Object.hasOwn(group, "category"));
    const groups = value.groups.map((group, index) => {
      const members = Array.isArray(group?.sourceIds) ? group.sourceIds.filter(id => allowed.has(id)).map(id => allowed.get(id)) : [];
      const label = members.length ? sourceLabels(members) : "ingredient group " + (index + 1);
      if (!object(group) || !plainText(group.name, 400) || !Array.isArray(group.sourceIds) || !group.sourceIds.length) {
        throw invalid("AI matching returned an unreadable name or source list for " + label + ".");
      }
      if (presentation && Object.keys(group).some(key => !["name", "sourceIds", "category", "categoryReason"].includes(key))) {
        throw invalid("AI matching returned unsupported details for " + label + ".");
      }
      const sourceIds = group.sourceIds.map(id => {
        if (typeof id !== "string" || !allowed.has(id)) throw invalid("AI matching included an ingredient source that was not in the recipes, alongside " + label + ".");
        const source = allowed.get(id);
        if (seen.has(id)) throw invalid("AI matching counted " + sourceLabel(source) + " more than once.");
        if (group.sourceIds.length > 1 && (source.optional || source.alternative || source.opaque)) {
          throw invalid("AI matching combined " + sourceLabel(source) + " with another ingredient even though it must stay separate because its quantity or choice needs checking.");
        }
        seen.add(id);
        return id;
      });
      const name = group.name.trim();
      if (!sourceIds.some(id => allowed.get(id).name.trim() === name)) {
        throw invalid("AI matching renamed " + label + " instead of retaining an original ingredient name.");
      }
      if (!presentation) {
        if (categoriesApplied && (!Object.hasOwn(group, "category") || !CATEGORIES.has(group.category))) {
          throw invalid("AI matching did not provide a recognised shopping category for " + label + ".");
        }
        return { name, sourceIds, ...(categoriesApplied ? { category: group.category } : {}) };
      }
      if (Object.hasOwn(group, "categoryReason") && !plainText(group.categoryReason, 240, true)) {
        throw invalid("AI matching returned an unreadable shopping-category explanation for " + label + ".");
      }
      const category = PRESENTATION_CATEGORIES.has(group.category) ? group.category : "other";
      const categoryReason = !PRESENTATION_CATEGORIES.has(group.category) ? "AI did not provide a recognised shopping section for this ingredient." :
        group.categoryReason?.trim() || (category === "other" ? "AI could not confidently choose a shopping section for this ingredient." : "");
      return { name, sourceIds, category, categoryReason };
    });
    if (seen.size !== allowed.size) {
      const missing = sources.filter(source => !seen.has(source.id));
      throw invalid("AI matching left out " + sourceLabels(missing) + ".");
    }
    if (!presentation) return { groups };
    if (Object.keys(value).some(key => !["groups", "cleanedSources"].includes(key)) ||
        !Array.isArray(value.cleanedSources) || value.cleanedSources.length > MAX_SOURCES) {
      throw invalid("AI matching returned an unreadable cleaned-label list for the selected ingredients.");
    }
    const cleanedIds = new Set();
    const cleanedSources = value.cleanedSources.flatMap(change => {
      const source = allowed.get(change?.sourceId);
      if (!object(change) || Object.keys(change).length !== 2 || !Object.hasOwn(change, "sourceId") ||
          !Object.hasOwn(change, "text") || typeof change.sourceId !== "string" || !source) {
        throw invalid("AI matching proposed a cleaned label without a matching ingredient in your recipes.");
      }
      if (cleanedIds.has(change.sourceId)) throw invalid("AI matching proposed more than one cleaned label for " + sourceLabel(source) + ".");
      if (!plainText(change.text, 400)) throw invalid("AI matching returned an unreadable or overlong cleaned label for " + sourceLabel(source) + ".");
      cleanedIds.add(change.sourceId);
      const text = change.text.trim();
      // Semantic safety (including quantities and ingredient identity) is
      // checked by the shopping model against the untouched original source.
      return text === source.text.trim() ? [] : [{ sourceId: change.sourceId, text }];
    });
    return { groups, cleanedSources };
  }

  async function normalize(sources, options = {}) {
    const settings = connection();
    if (!settings) throw failure("AI_NOT_CONNECTED", "AI matching uses your existing mini-app connection. Open Mini Apps connection settings on this device to enable it.");
    const input = inputSources(sources);
    if (options.signal?.aborted) throw new DOMException("Cancelled", "AbortError");
    try {
      const response = await environment.MiniAppsConnection.request("/shopping-list/normalize", {
        connection: settings, method: "POST", timeoutMs: TIMEOUT_MS,
        signal: options.signal, body: { sources: input, presentationVersion: 2, shopLabels: true }
      });
      if (response.status === 404) throw failure("AI_UPDATE_REQUIRED", "Your mini-app AI connection needs the shopping-list update. The combined list below is ready to use.");
      if (response.status === 401 || response.status === 403) throw failure("AI_CONNECTION", "Check your AI connection in Mini Apps settings. The combined list below is ready to use.");
      if (response.status === 429) throw failure("AI_BUSY", "AI matching is busy or has reached its usage limit. Keep this list or try again shortly.");
      if (response.status === 502) {
        // The shared service produces these bounded explanations itself; it
        // never forwards provider response bodies, keys or raw diagnostics.
        let detail;
        try { detail = await response.json(); } catch { /* Use the safe fallback. */ }
        if (plainText(detail?.error, 1000) && detail.error.startsWith("AI shopping check: ") &&
            !/<[^>]*>/.test(detail.error)) {
          throw failure("AI_UNAVAILABLE", detail.error.trim());
        }
      }
      if (!response.ok) throw failure("AI_UNAVAILABLE", "AI matching couldn’t finish. Keep this list or try again.");
      let value;
      try { value = await response.json(); }
      catch { throw failure("AI_RESULT", "AI matching returned an unreadable result. Your combined list is still available."); }
      if (options.signal?.aborted) throw new DOMException("Cancelled", "AbortError");
      if (object(value) && Object.hasOwn(value, "products")) {
        const { checkProducts } = await import("../shared/shopping-products.mjs");
        try { return checkProducts(value,input); }
        catch (error) { throw failure("AI_RESULT", error.message + " Your original list is still available."); }
      }
      return validatePlan(value, input);
    } catch (error) {
      if (options.signal?.aborted) throw new DOMException("Cancelled", "AbortError");
      if (typeof error?.code === "string") throw error;
      throw failure("AI_NETWORK", "Couldn’t reach AI matching. Your combined list is still available.");
    }
  }

  return Object.freeze({ available: () => !!connection(), maxSources: MAX_SOURCES, normalize });
});
