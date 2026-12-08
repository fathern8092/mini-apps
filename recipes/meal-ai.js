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
    return error?.reason || ({ AI_NETWORK: "network", AI_TIMEOUT: "timeout", AI_RESULT: "invalid", AI_CONNECTION: "connection", AI_BUSY: "busy",
      AI_INPUT: "update", AI_NOT_CONNECTED: "disconnected" })[error?.code] || "service";
  }
  async function requestMeal(body, connection, signal) {
    const res = await root.MiniAppsConnection.request("/meal-plan/ingredients", { connection, method: "POST", timeoutMs: 55000, signal, body });
    if (!res.ok) throw failure(({ 400:"input", 401:"connection", 403:"connection", 404:"update", 413:"input",
      408:"timeout", 422:"invalid", 429:"busy", 504:"timeout" })[res.status] || "service");
    try { return await res.json(); } catch { throw failure("invalid"); }
  }
  async function checkConnection(connection, signal) {
    try {
      const info = await root.MiniAppsConnection.check(connection, {signal, timeoutMs:5000});
      return info.capabilities && !info.capabilities.includes("recipes.meal-plan") ? "update" : "";
    } catch (error) {
      signal.throwIfAborted();
      return reasonFor(error);
    }
  }

  // Cache grocery identity only. The exact recipe wording and current set of
  // saved staples define the decision; pantry notes and quantities on hand do not.
  const stapleCacheKey = "kins-cookbook.staple-matches.v1";
  async function matchStaples(lines, staples, connection, signal, progress) {
    signal.throwIfAborted();
    const names = [...new Set(staples)].filter(name => name.trim() && name.length <= 120).sort();
    const scope = JSON.stringify(names);
    const aliases = new Map();
    if (!names.length) return { aliases };
    try {
      const saved = JSON.parse(localStorage.getItem(stapleCacheKey));
      if (saved?.scope === scope) {
        for (const [line,name] of saved.entries) {
          if (typeof line === "string" && (name === null || names.includes(name))) aliases.set(line,name);
        }
      }
    } catch { /* An unavailable cache just means checking the lines again. */ }
    if (!connection) return { aliases };
    const pending = [...new Set(lines)].filter(line => line.trim() && line.length <= 4000 && !aliases.has(line));
    if (!pending.length) return { aliases };
    progress?.("Matching kitchen staples…");
    let issue;
    try {
      for (let start = 0; start < pending.length;) {
        // Bound both the line count and encoded request size for long recipes.
        const batch = [];
        let length = 0;
        while (start < pending.length && batch.length < 48 && length < 10000) {
          const line = pending[start++];
          length += JSON.stringify(line).length;
          batch.push(line);
        }
        const decisions = new Map();
        for (let offset = 0; offset < names.length && decisions.size < batch.length; offset += 80) {
          const choices = names.slice(offset,offset+80);
          const unresolved = batch.filter(line => !decisions.has(line));
          const result = await requestMeal({mode:"staples",staples:choices,lines:unresolved},connection,signal);
          signal.throwIfAborted();
          if (!Array.isArray(result?.matches) || result.matches.length !== unresolved.length ||
              !result.matches.every(i => Number.isInteger(i) && i >= -1 && i < choices.length)) throw failure("invalid");
          result.matches.forEach((i,index) => {
            if (i < 0) return;
            const line = unresolved[index], name = choices[i], model = root.MealModel;
            if (model.compatibleSupply(model.ingredient(line),model.ingredient(name))) decisions.set(line,name);
          });
        }
        for (const line of batch) aliases.set(line,decisions.get(line) ?? null);
        try { localStorage.setItem(stapleCacheKey,JSON.stringify({scope,entries:[...aliases].slice(-4000)})); }
        catch { /* The current match remains usable without persistent storage. */ }
      }
    } catch (err) {
      signal.throwIfAborted();
      issue = reasonFor(err);
    }
    return { aliases, issue };
  }

  async function interpret(recipes, text, signal, progress, entryIssue = "", staples = []) {
    const M = root.MealModel;
    const lines = new Set(recipes.flatMap(r => r.ingredients.flatMap(g => g.items)));
    const cache = readRecipeCache(lines);
    let book = M.catalogue(recipes, cache, staples), pantry = M.localPantry(text);
    const connection = root.MiniAppsConnection?.read();
    const unmatched = book.flatMap(recipe => recipe.lines.filter(line => !line.staple).map(line => line.raw));
    async function fallback(reason) {
      const { aliases } = await matchStaples(unmatched,staples,null,signal);
      book = M.catalogue(recipes,cache,staples,aliases);
      return { book, pantry, basic: true, message: "Using basic pantry matches. " + reasons[reason],
        settings: reason === "disconnected" || reason === "connection" };
    }
    signal.throwIfAborted();
    if (!book.length) return { book, pantry, basic: true };
    if (!connection || entryIssue) return fallback(connection ? entryIssue : "disconnected");
    async function request(body) {
      const result = await requestMeal(body, connection, signal);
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
    const stapleResult = await matchStaples(unmatched,staples,issue && issue !== "invalid" ? null : connection,signal,progress);
    book = M.catalogue(recipes,cache,staples,stapleResult.aliases);
    const message = [issue && "AI matched your pantry. Some cookbook ingredients use basic matches. " + reasons[issue],
      stapleResult.issue && "Some kitchen staples use basic matching. " + reasons[stapleResult.issue]].filter(Boolean).join(" ");
    return { book, pantry, basic: false, message, allowCoverage: !issue || issue === "invalid" };
  }
  async function assess(rows, pantry, signal) {
    const groceries = rows.filter(row => row.status !== "staple");
    if (!groceries.some(row => !row.exact) || !pantry.length) return rows;
    const body = { mode: "coverage", pantry: pantry.map(({raw,name}) => ({raw,name})),
      groceries: groceries.map(row => ({ lines: row.sources.map(source => source.raw), exact: row.exact ? row.status : null })) };
    const { matches } = await requestMeal(body, root.MiniAppsConnection.read(), signal);
    signal.throwIfAborted();
    if (!Array.isArray(matches) || matches.length > groceries.length) throw failure("invalid");
    const reviewed = new Map();
    const exhausted = new Set(rows.filter(row => row.exhausted).flatMap(row => row.stocks));
    for (const match of matches) {
      const { row: index, stock, status } = match || {};
      const row = groceries[index];
      if (!Number.isInteger(index) || !row || reviewed.has(row) || !["check","covered"].includes(status) ||
          !Array.isArray(stock) || !stock.length || new Set(stock).size !== stock.length ||
          !stock.every(i => Number.isInteger(i) && i >= 0 && i < pantry.length)) throw failure("invalid");
      const stocks = stock.map(i => pantry[i]);
      if (row.sources.some(line => !stocks.some(stock => root.MealModel.compatibleSupply(line,stock)))) {
        reviewed.set(row,row);
        continue;
      }
      let decision = status;
      if (stocks.every(s => exhausted.has(s)) || row.weightUncertain) decision = "check";
      reviewed.set(row, row.exact ? row : { ...row, status: decision, stocks, pantryNote: stocks.map(s=>s.raw).join(", ") });
    }
    return rows.map(row => reviewed.get(row) || row);
  }
  root.MealAI = { interpret, assess, checkConnection, matchStaples, errorMessage: err => reasons[reasonFor(err)] };
})(window);
