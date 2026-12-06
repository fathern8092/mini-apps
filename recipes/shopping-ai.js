(function (root, factory) {
  "use strict";
  if (typeof module === "object" && module.exports) module.exports = factory;
  else root.RecipeShoppingAI = factory(root);
})(typeof globalThis !== "undefined" ? globalThis : this, function (environment) {
  "use strict";

  const MAX_SOURCES = 150;
  const TIMEOUT_MS = 35000;

  function failure(code, message) {
    return Object.assign(new Error(message), { code });
  }

  function connection() {
    try {
      const value = JSON.parse(environment.localStorage.getItem("sleevenote.connection") || "null");
      if (!value || typeof value.url !== "string" || typeof value.token !== "string") return null;
      const url = new URL(value.url);
      if (url.protocol !== "https:" || !url.hostname.endsWith(".workers.dev") || url.port ||
          url.username || url.password || url.pathname !== "/" || url.search || url.hash ||
          value.url !== url.origin || value.token.length < 24 || value.token.length > 512 ||
          /\s/.test(value.token) || value.token.startsWith("sk-")) return null;
      return { url: url.origin, token: value.token };
    } catch { return null; }
  }

  function inputSources(sources) {
    if (!Array.isArray(sources) || !sources.length || sources.length > MAX_SOURCES) {
      throw failure("AI_LIST_LIMIT", "AI matching can handle up to 150 ingredient lines at a time. Your combined list is still available.");
    }
    const ids = new Set();
    return sources.map(source => {
      if (!source || typeof source.id !== "string" || !/^[a-zA-Z0-9_-]{1,64}$/.test(source.id) ||
          ids.has(source.id) || typeof source.text !== "string" || !source.text.trim() ||
          source.text.length > 400 || typeof source.name !== "string" || !source.name.trim() ||
          source.name.length > 120 || /[\u0000-\u001f\u007f]/.test(source.name)) {
        throw failure("AI_INPUT", "Some ingredient lines need a manual check. Your combined list is still available.");
      }
      ids.add(source.id);
      return { id: source.id, text: source.text, name: source.name,
        optional: !!source.optional, alternative: !!source.alternative, opaque: !!source.opaque };
    });
  }

  function validatePlan(value, sources) {
    const invalid = () => failure("AI_RESULT", "AI matching returned an incomplete list. Your original combined list is still available.");
    if (!value || !Array.isArray(value.groups) || !value.groups.length || value.groups.length > sources.length) throw invalid();
    const allowed = new Map(sources.map(source => [source.id, source]));
    const seen = new Set();
    const groups = value.groups.map(group => {
      if (!group || typeof group.name !== "string" || !group.name.trim() || group.name.length > 120 ||
          /[\u0000-\u001f\u007f]/.test(group.name) || !Array.isArray(group.sourceIds) || !group.sourceIds.length) throw invalid();
      const sourceIds = group.sourceIds.map(id => {
        if (typeof id !== "string" || !allowed.has(id) || seen.has(id)) throw invalid();
        if (group.sourceIds.length > 1 && (allowed.get(id).optional || allowed.get(id).alternative || allowed.get(id).opaque)) throw invalid();
        seen.add(id);
        return id;
      });
      const name = group.name.trim();
      if (!sourceIds.some(id => allowed.get(id).name.trim() === name)) throw invalid();
      return { name, sourceIds };
    });
    if (seen.size !== allowed.size) throw invalid();
    return { groups };
  }

  async function normalize(sources, options = {}) {
    const settings = connection();
    if (!settings) throw failure("AI_NOT_CONNECTED", "AI matching uses your existing mini-app connection. Open Sleevenote’s connection settings on this device to enable it.");
    const input = inputSources(sources);
    const controller = new AbortController();
    const abort = () => controller.abort();
    if (options.signal?.aborted) throw new DOMException("Cancelled", "AbortError");
    options.signal?.addEventListener("abort", abort, { once: true });
    const timer = setTimeout(abort, TIMEOUT_MS);
    try {
      const response = await environment.fetch(settings.url + "/shopping-list/normalize", {
        method: "POST", credentials: "omit", redirect: "error", referrerPolicy: "no-referrer", cache: "no-store",
        headers: { Authorization: "Bearer " + settings.token, "Content-Type": "application/json" },
        signal: controller.signal, body: JSON.stringify({ sources: input })
      });
      if (response.status === 404) throw failure("AI_UPDATE_REQUIRED", "Your mini-app AI connection needs the shopping-list update. The combined list below is ready to use.");
      if (response.status === 401 || response.status === 403) throw failure("AI_CONNECTION", "Check your AI connection in Sleevenote’s settings. The combined list below is ready to use.");
      if (response.status === 429) throw failure("AI_BUSY", "AI matching is busy or has reached its usage limit. Keep this list or try again shortly.");
      if (!response.ok) throw failure("AI_UNAVAILABLE", "AI matching couldn’t finish. Keep this list or try again.");
      let value;
      try { value = await response.json(); }
      catch { throw failure("AI_RESULT", "AI matching returned an unreadable result. Your combined list is still available."); }
      if (options.signal?.aborted) throw new DOMException("Cancelled", "AbortError");
      return validatePlan(value, input);
    } catch (error) {
      if (options.signal?.aborted) throw new DOMException("Cancelled", "AbortError");
      if (typeof error.code === "string") throw error;
      if (controller.signal.aborted) throw failure("AI_TIMEOUT", "AI matching took too long. Keep this list or try again.");
      throw failure("AI_NETWORK", "Couldn’t reach AI matching. Your combined list is still available.");
    } finally {
      clearTimeout(timer);
      options.signal?.removeEventListener("abort", abort);
    }
  }

  return Object.freeze({ available: () => !!connection(), normalize });
});
