"use strict";
const test = require("node:test");
const assert = require("node:assert/strict");
const factory = require("./connection.js");
const KEY = "mini-apps.connection.v1", LEGACY = "sleevenote.connection";
const config = { url: "https://example.workers.dev", token: "test-only-private-access-code" };
const next = { ...config, token: "another-test-only-access-code" };

function setup(initial = {}, fetch = async () => Response.json({ ready: true }), storageOptions = {}) {
  const values = new Map(Object.entries(initial)), events = new Map(), calls = [];
  const env = {
    localStorage: {
      getItem(key) { if (storageOptions.readFails) throw Error("blocked"); return values.get(key) ?? null; },
      setItem(key, value) { if (storageOptions.writeFails || storageOptions.writeFailKey === key) throw Error("blocked"); values.set(key, value); },
      removeItem(key) { if (storageOptions.removeFails || storageOptions.removeFailKey === key) throw Error("blocked"); values.delete(key); }
    },
    addEventListener(name, fn) { events.set(name, fn); },
    fetch: async (...args) => { calls.push(args); return fetch(...args); }
  };
  return { client: factory(env), env, values, events, calls };
}
const saved = value => JSON.stringify({ version: 1, ...value });

test("migrates a valid Sleevenote connection once and preserves unrelated browser data", () => {
  const { client, values } = setup({ [LEGACY]: JSON.stringify(config), "recipes.data": "untouched" });
  assert.deepEqual(client.read(), config);
  assert.deepEqual(JSON.parse(values.get(KEY)), { version: 1, ...config });
  assert.equal(values.get(LEGACY), JSON.stringify(config));
  assert.equal(values.get("recipes.data"), "untouched");
  const copy = client.read(); copy.token = "changed";
  assert.deepEqual(client.read(), config);
});

test("shared connection is authoritative over old credentials and unknown versions do not revive legacy access", () => {
  for (const current of [saved(next), JSON.stringify({ version: 1, connected: false }), JSON.stringify({ version: 2, ...config }), "broken JSON"]) {
    const { client } = setup({ [KEY]: current, [LEGACY]: JSON.stringify(config) });
    assert.deepEqual(client.read(), current === saved(next) ? next : null);
  }
});

test("rejects provider keys, unsafe service addresses and malformed access codes", () => {
  const invalid = [
    { ...config, url: "http://example.workers.dev" }, { ...config, url: "https://example.com" },
    { ...config, url: "https://example.workers.dev/path" }, { ...config, url: "https://example.workers.dev/?secret=x" },
    { ...config, url: "https://user:password@example.workers.dev" }, { ...config, url: "https://example.workers.dev:8443" },
    { ...config, url: "https://example.workers.dev#fragment" }, { ...config, token: "sk-example-provider-key-do-not-save" },
    { ...config, token: "SK-example-provider-key-do-not-save" }, { ...config, token: "short" },
    { ...config, token: "x".repeat(513) }, { ...config, token: "a private access code with spaces" }
  ];
  for (const value of invalid) {
    const { client, values } = setup({ [LEGACY]: JSON.stringify(value) });
    assert.equal(client.available(), false);
    assert.throws(() => client.save(value), error => error.code === "AI_INPUT");
    assert.equal(values.has(KEY), false);
  }
});

test("saving updates current and legacy clients; clearing prevents fallback from resurrecting a connection", () => {
  const { client, values } = setup({ [LEGACY]: JSON.stringify(config) });
  assert.deepEqual(client.save(next), { persistent: true });
  assert.deepEqual(JSON.parse(values.get(KEY)), { version: 1, ...next });
  assert.deepEqual(JSON.parse(values.get(LEGACY)), next);
  assert.deepEqual(client.clear(), { persistent: true });
  assert.equal(client.read(), null);
  assert.equal(values.has(KEY), false);
  assert.equal(values.has(LEGACY), false);
});

test("blocked storage gives an honest page-only fallback and blocked clear remains disconnected in this page", () => {
  const limits = { writeFails: true, removeFails: true };
  const { client, values } = setup({ [KEY]: saved(config), [LEGACY]: JSON.stringify(config) }, undefined, limits);
  assert.deepEqual(client.read(), config);
  assert.deepEqual(client.save(next), { persistent: false });
  assert.deepEqual(client.read(), next);
  assert.deepEqual(JSON.parse(values.get(KEY)), { version: 1, ...config });
  assert.deepEqual(client.clear(), { persistent: false });
  assert.equal(client.read(), null);
  const migrated = setup({ [LEGACY]: JSON.stringify(config) }, undefined, { writeFails: true });
  assert.deepEqual(migrated.client.read(), config);
});

test("a failed legacy removal leaves a disconnect tombstone for future pages", () => {
  const { client, values, env } = setup({ [KEY]: saved(config), [LEGACY]: JSON.stringify(config) }, undefined, { removeFailKey: LEGACY });
  assert.deepEqual(client.clear(), { persistent: false });
  assert.deepEqual(JSON.parse(values.get(KEY)), { version: 1, connected: false });
  assert.equal(factory(env).read(), null);
});

test("subscribers see local saves, other-tab changes and focus refresh without duplicate notifications", () => {
  const { client, values, events } = setup({ [KEY]: saved(config) });
  const seen = [];
  const off = client.onChange(value => seen.push(value));
  client.save(next);
  events.get("focus")();
  values.set(KEY, saved(config)); events.get("storage")({ key: KEY });
  values.delete(KEY); values.delete(LEGACY); events.get("focus")();
  assert.deepEqual(seen, [next, config, null]);
  off(); client.save(config); assert.equal(seen.length, 3);
  client.clear(); values.set(KEY, saved(next)); events.get("focus")();
  assert.deepEqual(client.read(), next, "A successful disconnect must not hide a later connection from another tab");
});

test("transport uses one authenticated fixed-origin request, preserves HTTP failures, and serializes JSON", async () => {
  const { client, calls } = setup({ [KEY]: saved(config) }, async () => Response.json({ error: "busy" }, { status: 429 }));
  const response = await client.request("/shopping-list/normalize", { body: { sources: [] } });
  assert.equal(response.status, 429);
  assert.deepEqual(await response.json(), { error: "busy" });
  assert.equal(calls.length, 1);
  const [url, request] = calls[0];
  assert.equal(url, config.url + "/shopping-list/normalize");
  assert.equal(request.headers.Authorization, "Bearer " + config.token);
  assert.equal(request.headers["Content-Type"], "application/json");
  assert.equal(request.body, '{"sources":[]}');
  assert.equal(request.credentials, "omit"); assert.equal(request.redirect, "error");
  assert.equal(request.cache, "no-store"); assert.equal(request.referrerPolicy, "no-referrer");
});

test("transport retains FormData and Blob content types for existing photo and research requests", async () => {
  const { client, calls } = setup({ [KEY]: saved(config) });
  const form = new FormData(); form.set("photo", new Blob(["image"], { type: "image/jpeg" }), "photo.jpg");
  const blob = new Blob(['{"stage":"research"}'], { type: "application/json" });
  await client.request("/scan", { body: form, timeoutMs: 80000 });
  await client.request("/album-match", { body: blob });
  assert.equal(calls[0][1].body, form); assert.equal(calls[1][1].body, blob);
  assert.equal(calls[0][1].headers["Content-Type"], undefined);
  assert.equal(calls[1][1].headers["Content-Type"], undefined);
});

test("recipe parsing reuses the migrated connection without broadening the route allowlist or touching app data", async () => {
  const { client, calls, values } = setup({ [LEGACY]: JSON.stringify(config), "kins-cookbook.session": "existing work" }, async () => Response.json({ recipe: {}, warnings: [] }));
  const source = "Soup\n2 onions\nCook for 20 minutes.";
  const response = await client.request("/recipes/parse", { method: "POST", body: { text: source }, timeoutMs: 55000 });
  assert.equal(response.status, 200);
  assert.equal(calls.length, 1);
  assert.equal(calls[0][0], config.url + "/recipes/parse");
  assert.equal(calls[0][1].headers.Authorization, "Bearer " + config.token);
  assert.deepEqual(JSON.parse(calls[0][1].body), { text: source });
  assert.deepEqual(JSON.parse(values.get(KEY)), { version: 1, ...config });
  assert.equal(values.get("kins-cookbook.session"), "existing work");
  for (const path of ["/recipes", "/recipes/parse?model=custom", "/recipes/parse/", "/recipes/save"])
    await assert.rejects(client.request(path, { body: {} }), error => error.code === "AI_INPUT");
  assert.equal(calls.length, 1);
});

test("invalid operations, configurations, methods and oversized bodies are rejected before any request", async () => {
  const { client, calls } = setup({ [KEY]: saved(config) });
  for (const [path, options] of [
    ["https://evil.invalid/scan", {}], ["/scan?model=anything", {}], ["/scan", { method: "DELETE" }],
    ["/scan", { method: "GET", body: {} }], ["/scan", { timeoutMs: 120001 }],
    ["/scan", { connection: { ...config, url: "https://evil.invalid" } }], ["/album-match", { body: "x".repeat(2097153) }]
  ]) await assert.rejects(client.request(path, options), error => ["AI_INPUT", "AI_NOT_CONNECTED"].includes(error.code));
  assert.equal(calls.length, 0);
});

test("checks legacy and current connection responses without exposing untrusted response fields", async () => {
  for (const result of [{ ready: true }, { ready: true, service: "mini-apps", apiVersion: 1, shoppingList: true, capabilities: ["recipes.shopping-list", "recipes.shopping-list", "<unsafe>"], privateDetail: "not returned" }]) {
    const { client, calls } = setup({}, async () => Response.json(result));
    const checked = await client.check(config);
    assert.equal(checked.ready, true);
    assert.equal(checked.privateDetail, undefined);
    if (result.capabilities) assert.deepEqual(checked.capabilities, ["recipes.shopping-list"]);
    assert.equal(calls[0][1].method, "GET");
    assert.equal(client.read(), null, "Checking must not save before the caller chooses to");
  }
  for (const [status, code] of [[401, "AI_CONNECTION"], [403, "AI_CONNECTION"], [429, "AI_BUSY"], [503, "AI_UNAVAILABLE"]]) {
    const { client } = setup({}, async () => Response.json({ error: "private diagnostic" }, { status }));
    await assert.rejects(client.check(config), error => error.code === code && !error.message.includes("private diagnostic"));
  }
  const invalid = setup({}, async () => Response.json({ ready: false }));
  await assert.rejects(invalid.client.check(config), error => error.code === "AI_RESULT");
});

test("request deadline covers a stalled response body and does not retry", async context => {
  context.mock.timers.enable({ apis: ["setTimeout"] });
  let bodyCancelled = false;
  let began;
  const reading = new Promise(resolve => { began = resolve; });
  const stream = new ReadableStream({ cancel() { bodyCancelled = true; } });
  const getReader = stream.getReader.bind(stream);
  stream.getReader = (...args) => { began(); return getReader(...args); };
  const { client, calls } = setup({ [KEY]: saved(config) }, async () => new Response(stream));
  const pending = client.request("/scan", { body: {}, timeoutMs: 1000 });
  await reading;
  context.mock.timers.tick(1000);
  await assert.rejects(pending, error => error.code === "AI_TIMEOUT");
  assert.equal(calls.length, 1); assert.equal(bodyCancelled, true);
});

test("external cancellation is AbortError even when a fetch ignores the signal", async () => {
  const controller = new AbortController();
  let finish;
  const { client } = setup({ [KEY]: saved(config) }, () => new Promise(resolve => { finish = resolve; }));
  const pending = client.request("/scan", { body: {}, signal: controller.signal });
  controller.abort();
  await assert.rejects(pending, error => error.name === "AbortError");
  finish(Response.json({ ok: true }));
});

test("network and response-size failures remain bounded and safe", async () => {
  const network = setup({ [KEY]: saved(config) }, async () => { throw Error("internal hostname and credential diagnostic"); });
  await assert.rejects(network.client.request("/scan", { body: {} }), error => error.code === "AI_NETWORK" && !error.message.includes("internal"));
  const large = setup({ [KEY]: saved(config) }, async () => new Response("x".repeat(1048577)));
  await assert.rejects(large.client.request("/scan", { body: {} }), error => error.code === "AI_RESULT");
});

test("only recipe photo generation accepts the larger image response", async () => {
  let size = 2 * 1024 * 1024;
  const { client, calls } = setup({ [KEY]: saved(config) }, async () => new Response(new Uint8Array(size)));
  assert.equal((await (await client.request("/recipes/photo", { body: {} })).arrayBuffer()).byteLength, size);
  await assert.rejects(client.request("/recipes/edit", { body: {} }), error => error.code === "AI_RESULT");
  size = 4 * 1024 * 1024 + 1;
  await assert.rejects(client.request("/recipes/photo", { body: {} }), error => error.code === "AI_RESULT");
  assert.equal(calls.length, 3);
});
