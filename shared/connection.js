(function (root, factory) {
  "use strict";
  if (typeof module === "object" && module.exports) module.exports = factory;
  else root.MiniAppsConnection = factory(root);
})(typeof globalThis !== "undefined" ? globalThis : this, function (environment) {
  "use strict";

  const KEY = "mini-apps.connection.v1";
  const LEGACY_KEY = "sleevenote.connection";
  const PATHS = new Set(["/connection", "/v1/capabilities", "/scan", "/game-scan", "/game-scan/terra", "/album-match", "/shopping-list/normalize", "/recipes/parse", "/recipes/edit", "/recipes/photo", "/meal-plan/ingredients"]);
  const MAX_RESPONSE_BYTES = 1024 * 1024;
  const MAX_REQUEST_BYTES = 2 * 1024 * 1024;
  const subscribers = new Set();
  let sessionOverride;
  let lastRead = null;
  let lastNotified;

  const copy = value => value ? { url: value.url, token: value.token } : null;
  const fingerprint = value => value ? value.url + "\n" + value.token : "";
  const failure = (code, message) => Object.assign(new Error(message), { code });
  const cancelled = () => new DOMException("Cancelled", "AbortError");

  function valid(value) {
    try {
      if (!value || typeof value.url !== "string" || typeof value.token !== "string") return null;
      const url = new URL(value.url);
      if (url.protocol !== "https:" || !url.hostname.endsWith(".workers.dev") || url.port ||
          url.username || url.password || url.pathname !== "/" || url.search || url.hash || value.url !== url.origin ||
          value.token.length < 24 || value.token.length > 512 || /\s/.test(value.token) || /^sk-/i.test(value.token)) return null;
      return { url: url.origin, token: value.token };
    } catch { return null; }
  }

  function parse(raw) {
    try { return JSON.parse(raw); } catch { return null; }
  }

  function read() {
    if (sessionOverride !== undefined) return copy(sessionOverride);
    try {
      const current = environment.localStorage.getItem(KEY);
      if (current !== null) {
        const data = parse(current);
        // Presence of a newer or disconnected record is authoritative. Do not
        // resurrect a legacy credential when this record cannot be read.
        lastRead = data?.version === 1 && data.connected !== false ? valid(data) : null;
        return copy(lastRead);
      }
      const legacy = valid(parse(environment.localStorage.getItem(LEGACY_KEY)));
      lastRead = legacy;
      if (legacy) {
        try { environment.localStorage.setItem(KEY, JSON.stringify({ version: 1, ...legacy })); }
        catch { sessionOverride = copy(legacy); }
      }
      return copy(legacy);
    } catch { return copy(lastRead); }
  }

  function notify(force = false) {
    const value = read(), next = fingerprint(value);
    if (!force && next === lastNotified) return;
    lastNotified = next;
    for (const listener of subscribers) {
      try { listener(copy(value)); } catch { /* One app listener must not block another. */ }
    }
  }

  function save(value) {
    const connection = valid(value);
    if (!connection) throw failure("AI_INPUT", "Enter your Mini Apps service address and private access code. Use the access code, rather than an OpenAI API key.");
    sessionOverride = copy(connection);
    lastRead = copy(connection);
    let persistent = false;
    try {
      environment.localStorage.setItem(KEY, JSON.stringify({ version: 1, ...connection }));
      persistent = true;
      sessionOverride = undefined;
      // Keep already-open, older app versions working during the migration.
      try { environment.localStorage.setItem(LEGACY_KEY, JSON.stringify(connection)); } catch { /* The shared record is saved. */ }
    } catch { /* The connection remains usable only in this page. */ }
    notify(true);
    return { persistent };
  }

  function clear() {
    sessionOverride = null;
    lastRead = null;
    let legacyRemoved = false, currentRemoved = false;
    // A tombstone prevents another tab from reviving the legacy key partway
    // through clearing, and remains protective if one removal is blocked.
    try { environment.localStorage.setItem(KEY, JSON.stringify({ version: 1, connected: false })); } catch { /* Try removals too. */ }
    try { environment.localStorage.removeItem(LEGACY_KEY); legacyRemoved = true; } catch { /* Report a page-only disconnect. */ }
    if (legacyRemoved) {
      try { environment.localStorage.removeItem(KEY); currentRemoved = true; } catch { /* The tombstone may still be present. */ }
    }
    if (legacyRemoved && currentRemoved) sessionOverride = undefined;
    notify(true);
    return { persistent: legacyRemoved && currentRemoved };
  }

  function onChange(listener) {
    if (typeof listener !== "function") throw new TypeError("A connection listener is required.");
    if (lastNotified === undefined) lastNotified = fingerprint(read());
    subscribers.add(listener);
    return () => subscribers.delete(listener);
  }

  environment.addEventListener?.("storage", event => {
    if (event.key !== KEY && event.key !== LEGACY_KEY && event.key !== null) return;
    sessionOverride = undefined;
    notify();
  });
  environment.addEventListener?.("focus", () => notify());

  function requestBody(value) {
    if (value === undefined || value === null) return { body: undefined, headers: {} };
    const tag = Object.prototype.toString.call(value);
    if (tag === "[object FormData]") {
      let size = 0;
      for (const [name, item] of value.entries()) size += name.length + (typeof item === "string" ? new TextEncoder().encode(item).byteLength : item.size || 0);
      if (size > MAX_REQUEST_BYTES) throw failure("AI_INPUT", "This request is too large. Choose a smaller image or fewer ingredients.");
      return { body: value, headers: {} };
    }
    if (tag === "[object Blob]" || tag === "[object File]") {
      if (value.size > MAX_REQUEST_BYTES) throw failure("AI_INPUT", "This request is too large. Choose a smaller image or fewer ingredients.");
      return { body: value, headers: {} };
    }
    let body;
    try { body = typeof value === "string" ? value : JSON.stringify(value); }
    catch { throw failure("AI_INPUT", "This request could not be prepared. Try again."); }
    if (typeof body !== "string" || new TextEncoder().encode(body).byteLength > MAX_REQUEST_BYTES) {
      throw failure("AI_INPUT", "This request is too large or could not be prepared. Try again.");
    }
    return { body, headers: { "Content-Type": "application/json" } };
  }

  async function request(path, options = {}) {
    if (!PATHS.has(path)) throw failure("AI_INPUT", "This AI operation is not supported by Mini Apps.");
    const connection = options.connection === undefined ? read() : valid(options.connection);
    if (!connection) throw failure("AI_NOT_CONNECTED", "Connect AI in Mini Apps settings on this browser to use this feature.");
    const method = options.method || (options.body === undefined ? "GET" : "POST");
    if (!["GET", "POST"].includes(method) || method === "GET" && options.body !== undefined) {
      throw failure("AI_INPUT", "This AI request is not supported.");
    }
    const timeoutMs = options.timeoutMs === undefined ? 35000 : options.timeoutMs;
    if (!Number.isFinite(timeoutMs) || timeoutMs <= 0 || timeoutMs > 120000) throw failure("AI_INPUT", "This AI request has an invalid time limit.");
    const maxResponseBytes = path === "/recipes/photo" ? 4 * 1024 * 1024 : MAX_RESPONSE_BYTES;
    const prepared = requestBody(options.body);
    const controller = new AbortController();
    const externalAbort = () => controller.abort();
    if (options.signal?.aborted) throw cancelled();
    options.signal?.addEventListener("abort", externalAbort, { once: true });
    const timer = setTimeout(() => controller.abort(), timeoutMs);
    let reader, abortListener;
    const abortPromise = new Promise((resolve, reject) => {
      abortListener = () => {
        reader?.cancel().catch(() => {});
        reject(cancelled());
      };
      controller.signal.addEventListener("abort", abortListener, { once: true });
    });
    try {
      const response = await Promise.race([abortPromise, (async () => {
        const upstream = await environment.fetch(connection.url + path, {
          method, credentials: "omit", redirect: "error", referrerPolicy: "no-referrer", cache: "no-store",
          headers: { ...prepared.headers, Authorization: "Bearer " + connection.token },
          body: prepared.body, signal: controller.signal
        });
        if (controller.signal.aborted) { await upstream.body?.cancel().catch(() => {}); throw cancelled(); }
        if (!upstream.status) throw failure("AI_NETWORK", "Couldn’t reach the Mini Apps AI service. Try again when you’re connected.");
        if (Number(upstream.headers.get("Content-Length")) > maxResponseBytes) {
          await upstream.body?.cancel().catch(() => {});
          throw failure("AI_RESULT", "The AI result was too large. Try again.");
        }
        // These routes return bounded JSON. Read it before returning so the
        // deadline also covers a stalled body, not just response headers.
        const chunks = [];
        let size = 0;
        reader = upstream.body?.getReader();
        if (reader) {
          try {
            for (;;) {
              const { done, value } = await reader.read();
              if (done) break;
              size += value.byteLength;
              if (size > maxResponseBytes) { await reader.cancel(); throw failure("AI_RESULT", "The AI result was too large. Try again."); }
              chunks.push(value);
            }
          } finally { reader.releaseLock(); reader = null; }
        }
        const bytes = new Uint8Array(size);
        let offset = 0;
        for (const chunk of chunks) { bytes.set(chunk, offset); offset += chunk.byteLength; }
        return new Response([204, 205, 304].includes(upstream.status) ? null : bytes, { status: upstream.status, statusText: upstream.statusText, headers: upstream.headers });
      })()]);
      if (options.signal?.aborted) throw cancelled();
      if (controller.signal.aborted) throw failure("AI_TIMEOUT", "The AI service took too long. Your current work is still here; try again.");
      return response;
    } catch (error) {
      if (options.signal?.aborted) throw cancelled();
      if (typeof error?.code === "string") throw error;
      if (controller.signal.aborted) throw failure("AI_TIMEOUT", "The AI service took too long. Your current work is still here; try again.");
      throw failure("AI_NETWORK", "Couldn’t reach the Mini Apps AI service. Try again when you’re connected.");
    } finally {
      clearTimeout(timer);
      options.signal?.removeEventListener("abort", externalAbort);
      controller.signal.removeEventListener("abort", abortListener);
    }
  }

  async function check(connection, options = {}) {
    if (!valid(connection)) throw failure("AI_INPUT", "Enter your Mini Apps service address and private access code. Use the access code, rather than an OpenAI API key.");
    const response = await request("/connection", { ...options, connection, method: "GET", timeoutMs: options.timeoutMs || 15000 });
    if ([401, 403].includes(response.status)) throw failure("AI_CONNECTION", "The access code was rejected. Check the service address and private code.");
    if (response.status === 429) throw failure("AI_BUSY", "The AI service is busy. Try checking again shortly.");
    if (!response.ok) throw failure("AI_UNAVAILABLE", "The AI service is not ready. Check its connection settings and try again.");
    let data;
    try { data = await response.json(); } catch { /* Handled below without raw response details. */ }
    if (data?.ready !== true) throw failure("AI_RESULT", "This address did not return a valid Mini Apps connection.");
    const result = { ready: true };
    if (typeof data.service === "string" && /^[a-z0-9-]{1,64}$/.test(data.service)) result.service = data.service;
    if (Number.isSafeInteger(data.apiVersion) && data.apiVersion > 0 && data.apiVersion < 1000) result.apiVersion = data.apiVersion;
    if (Array.isArray(data.capabilities)) result.capabilities = [...new Set(data.capabilities.filter(value => typeof value === "string" && /^[a-z0-9.-]{1,100}$/.test(value)))].slice(0, 64);
    if (data.shoppingList === true) result.shoppingList = true;
    return result;
  }

  return Object.freeze({ read, available: () => !!read(), check, save, clear, onChange, request });
});
