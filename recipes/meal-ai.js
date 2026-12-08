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
  async function interpret(recipes, text, signal, progress) {
    const M = root.MealModel;
    const lines = new Set(recipes.flatMap(r => r.ingredients.flatMap(g => g.items)));
    const cache = readRecipeCache(lines);
    let book = M.catalogue(recipes, cache), pantry = M.localPantry(text);
    const connection = root.MiniAppsConnection?.read();
    if (!book.length || !connection) return { book, pantry, basic: true };
    async function request(body) {
      const res = await root.MiniAppsConnection.request("/meal-plan/ingredients", { connection, method: "POST", timeoutMs: 55000, signal, body });
      if (!res.ok) throw Error("AI unavailable");
      const { rows } = await res.json();
      if (!Array.isArray(rows) || !rows.every(valid)) throw Error("Incomplete interpretations");
      return rows;
    }
    try {
      const unseen = [...lines].filter(line => line.length <= 1500 && line.trim() && !cache.has(line));
      async function matchBatch(batch) {
        const rows = await request({ mode: "recipe", lines: batch });
        signal.throwIfAborted();
        if (rows.length !== batch.length || new Set(rows.map(r=>r.source)).size !== rows.length ||
            !rows.every(row=>Number.isInteger(row.source) && Object.hasOwn(batch,row.source) && row.quote === "")) throw Error("Incomplete batch");
        for (const row of rows) cache.set(batch[row.source], { name: row.name, role: row.role, perishable: row.perishable, urgent: false });
      }
      // Keep cold starts bounded while letting large cookbooks make progress.
      for (let start = 0; start < unseen.length; start += 64) {
        signal.throwIfAborted();
        progress("Matching cookbook ingredients · " + (start + 1) + "–" + Math.min(start+64,unseen.length) + " of " + unseen.length);
        const batches = [unseen.slice(start,start+32), unseen.slice(start+32,start+64)].filter(batch => batch.length);
        const results = await Promise.allSettled(batches.map(matchBatch));
        signal.throwIfAborted();
        try { localStorage.setItem(storageKey,JSON.stringify([...cache])); } catch { /* The current result remains available. */ }
        if (results.some(result => result.status === "rejected")) throw Error("Incomplete recipe matching");
      }
      book = M.catalogue(recipes,cache);
      progress("Matching what you have…");
      const names = [...new Set(book.flatMap(recipe=>recipe.lines.map(line=>line.name)))].filter(name=>name.length<=120).slice(0,250);
      const rows = await request({ mode: "pantry", lines: [text], names });
      signal.throwIfAborted();
      let end = 0;
      const matched = [];
      function addUnmatched(fragment) {
        const rest = fragment.replace(/^[\s,;.:-]*(?:(?:and|also|plus|I have|we have)\s*)?[\s,;.:-]*$/i,"").trim();
        if (rest) matched.push(...M.localPantry(rest));
      }
      for (const row of rows) {
        const start = text.indexOf(row.quote,end);
        if (row.source !== 0 || !row.quote || start < end) throw Error("Invalid pantry source");
        addUnmatched(text.slice(end,start));
        matched.push(M.ingredient(row.quote,row));
        end = start+row.quote.length;
      }
      addUnmatched(text.slice(end));
      if (matched.length) pantry = matched;
      return { book, pantry, basic: false };
    } catch (err) {
      if (signal.aborted) throw err;
      return { book: M.catalogue(recipes,cache), pantry, basic: true };
    }
  }
  root.MealAI = { interpret };
})(window);
