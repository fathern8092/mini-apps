(function (root) {
  "use strict";
  const storageKey = "kins-cookbook.recipe-products.v1";
  // Only recipe wording and its interpretation enter this cache.
  function readRecipeCache(lines) {
    try {
      const entries = JSON.parse(localStorage.getItem(storageKey) || "[]");
      return new Map(entries.filter(pair => Array.isArray(pair) && lines.has(pair[0]) && valid(pair[1])));
    } catch { return new Map(); }
  }
  function valid(row) {
    return row && typeof row.name === "string" && row.name.trim() && row.name.length <= 120 &&
      ["main","regular","garnish","optional"].includes(row.role) && typeof row.perishable === "boolean" && typeof row.urgent === "boolean";
  }
  const reasons = {
    disconnected: "This browser has no saved Mini Apps AI connection.",
    connection: "The service rejected this browser’s connection.",
    update: "This version of the app or AI service needs updating.",
    busy: "The AI service reached a usage or request limit.",
    timeout: "The AI request timed out.",
    network: "The AI service could not be reached.",
    input: "The service could not accept this ingredient request.",
    invalid: "The AI reply could not be matched to its original ingredients.",
    service: "The meal-planning service could not complete the request."
  };
  function failure(reason) { return Object.assign(new Error(reasons[reason]), { reason }); }
  function reasonFor(error) {
    return error?.reason || ({ AI_NETWORK: "network", AI_TIMEOUT: "timeout", AI_RESULT: "invalid",
      AI_INPUT: "update", AI_NOT_CONNECTED: "disconnected" })[error?.code] || "service";
  }
  async function interpret(recipes, text, signal, progress) {
    const M = root.MealModel;
    const lines = new Set(recipes.flatMap(r => r.ingredients.flatMap(g => g.items)));
    const cache = readRecipeCache(lines);
    let book = M.catalogue(recipes, cache), pantry = M.localPantry(text);
    const connection = root.MiniAppsConnection?.read();
    function fallback(reason) {
      return { book, pantry, basic: true, message: "Using basic pantry matches. " + reasons[reason],
        settings: reason === "disconnected" || reason === "connection" };
    }
    signal.throwIfAborted();
    if (!book.length) return { book, pantry, basic: true };
    if (!connection) return fallback("disconnected");
    async function request(body) {
      const res = await root.MiniAppsConnection.request("/meal-plan/ingredients", { connection, method: "POST", timeoutMs: 55000, signal, body });
      if (!res.ok) throw failure(({ 400:"input", 401:"connection", 403:"connection", 404:"update", 413:"input",
        408:"timeout", 422:"invalid", 429:"busy", 504:"timeout" })[res.status] || "service");
      let result;
      try { result = await res.json(); } catch { throw failure("invalid"); }
      if (!Array.isArray(result?.rows) || !result.rows.every(valid)) throw failure("invalid");
      return result.rows;
    }
    async function matchPantry() {
      progress("Matching what you have…");
      const names = [...new Set(book.flatMap(recipe=>recipe.lines.map(line=>line.name)))].filter(name=>name.trim() && name.length<=120).slice(0,250);
      const rows = await request({ mode: "pantry", lines: [text], names });
      signal.throwIfAborted();
      if (!rows.length) throw failure("invalid");
      let end = 0;
      const matched = [];
      function addUnmatched(fragment) {
        const rest = fragment.replace(/^[\s,;.:-]*(?:(?:and|also|plus|I have|we have)\s*)?[\s,;.:-]*$/i,"").trim();
        if (rest) matched.push(...M.localPantry(rest));
      }
      for (const row of rows) {
        const start = text.indexOf(row.quote,end);
        if (row.source !== 0 || !row.quote || start < end) throw failure("invalid");
        addUnmatched(text.slice(end,start));
        matched.push(M.ingredient(row.quote,row));
        end = start+row.quote.length;
      }
      addUnmatched(text.slice(end));
      return matched;
    }
    // Interpret the user's short input first. A later catalogue batch must
    // never discard a successful pantry match.
    try { pantry = await matchPantry(); }
    catch (err) {
      signal.throwIfAborted();
      return fallback(reasonFor(err));
    }
    async function matchBatch(batch) {
      const rows = await request({ mode: "recipe", lines: batch });
      signal.throwIfAborted();
      if (rows.length !== batch.length || new Set(rows.map(r=>r.source)).size !== rows.length ||
          !rows.every(row=>Number.isInteger(row.source) && Object.hasOwn(batch,row.source) && row.quote === "")) throw failure("invalid");
      for (const row of rows) cache.set(batch[row.source], { name: row.name, role: row.role, perishable: row.perishable, urgent: false });
    }
    const unseen = [...lines].filter(line => line.length <= 1500 && line.trim() && !cache.has(line));
    let issue;
    for (let start = 0; start < unseen.length; start += 64) {
      signal.throwIfAborted();
      progress("Matching cookbook ingredients · " + (start + 1) + "–" + Math.min(start+64,unseen.length) + " of " + unseen.length);
      const batches = [unseen.slice(start,start+32), unseen.slice(start+32,start+64)].filter(batch => batch.length);
      const results = await Promise.allSettled(batches.map(matchBatch));
      signal.throwIfAborted();
      try { localStorage.setItem(storageKey,JSON.stringify([...cache])); } catch { /* The current result remains available. */ }
      const failures = results.filter(result => result.status === "rejected").map(result => reasonFor(result.reason));
      if (failures.length) {
        issue = failures.find(reason => reason !== "invalid") || "invalid";
        if (issue !== "invalid") break;
      }
    }
    book = M.catalogue(recipes,cache);
    const message = issue ? "AI matched your pantry. Some cookbook ingredients use basic matches. " + reasons[issue] : "";
    return { book, pantry, basic: false, message };
  }
  root.MealAI = { interpret };
})(window);
