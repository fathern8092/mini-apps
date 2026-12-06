"use strict";
const test = require("node:test");
const assert = require("node:assert/strict");
const createAI = require("./shopping-ai.js");
const createConnection = require("../shared/connection.js");
const settings = { url: "https://example.workers.dev", token: "test-only-access-code-not-a-secret" };
const sources = [{ id: "s1", text: "2 onions", name: "onion" }, { id: "s2", text: "2 onions, diced", name: "onion" }];
const plan = { groups: [{ name: "onion", sourceIds: ["s1", "s2"] }] };
const environment = (fetch, connection = settings) => {
  const values = new Map([["sleevenote.connection", JSON.stringify(connection)]]);
  const sharedEnvironment = {
    localStorage: { getItem: key => values.get(key) ?? null, setItem: (key, value) => values.set(key, value), removeItem: key => values.delete(key) },
    fetch, URL, Headers, Response, AbortController, DOMException, setTimeout, clearTimeout
  };
  return { MiniAppsConnection: createConnection(sharedEnvironment) };
};

test("uses the shared authenticated connection and sends no model or arithmetic instructions", async () => {
  let request;
  const ai = createAI(environment(async (url, options) => { request = { url, options }; return Response.json(plan); }));
  assert.equal(ai.available(), true);
  assert.deepEqual(await ai.normalize(sources), plan);
  assert.equal(request.url, settings.url + "/shopping-list/normalize");
  assert.equal(new Headers(request.options.headers).get("Authorization"), "Bearer " + settings.token);
  assert.equal(request.options.credentials, "omit");
  assert.equal(request.options.redirect, "error");
  assert.equal(request.options.cache, "no-store");
  assert.deepEqual(JSON.parse(request.options.body), { sources: sources.map(s => ({ ...s, optional: false, alternative: false, opaque: false })) });
});

test("preserves every supported shopping category from a complete plan", async () => {
  const categories = ["produce", "meat", "dairy", "bread_eggs", "cupboard", "alcohol", "frozen"];
  const names = ["onion", "chicken", "feta", "egg", "rice", "wine", "frozen peas"];
  const input = names.map((name, index) => ({ id: "s" + (index + 1), name, text: "100g " + name }));
  const categorized = { groups: input.map((source, index) => ({ name: source.name, sourceIds: [source.id], category: categories[index] })).reverse() };
  const ai = createAI(environment(async () => Response.json(categorized)));
  assert.deepEqual(await ai.normalize(input), categorized);
});

test("accepts fully category-less legacy plans but rejects invalid or partial category plans", async () => {
  const groups = sources.map(source => ({ name: source.name, sourceIds: [source.id] }));
  assert.deepEqual(await createAI(environment(async () => Response.json({ groups }))).normalize(sources), { groups });
  for (const category of [null, "", "vegetables", "Produce", "produce ", 0, {}, ["produce"]]) {
    const invalid = { groups: groups.map(group => ({ ...group, category })) };
    await assert.rejects(createAI(environment(async () => Response.json(invalid))).normalize(sources), error => error.code === "AI_RESULT");
  }
  for (const partial of [
    [{ ...groups[0], category: "produce" }, groups[1]],
    [groups[0], { ...groups[1], category: "produce" }]
  ]) await assert.rejects(createAI(environment(async () => Response.json({ groups: partial }))).normalize(sources), error => error.code === "AI_RESULT");
});

test("missing or unsafe connections never send any request", async () => {
  const missingHelper = createAI({});
  assert.equal(missingHelper.available(), false);
  await assert.rejects(missingHelper.normalize(sources), error => error.code === "AI_NOT_CONNECTED");
  for (const connection of [null, {}, { ...settings, url: "https://example.com" }, { ...settings, url: "https://example.workers.dev/path" },
    { ...settings, url: "https://name:password@example.workers.dev" }, { ...settings, token: "sk-test-openai-key-must-not-be-used" }]) {
    const ai = createAI(environment(() => { throw Error("Must not fetch"); }, connection));
    assert.equal(ai.available(), false);
    await assert.rejects(ai.normalize(sources), error => error.code === "AI_NOT_CONNECTED");
  }
});

test("rejects missing, repeated, invented IDs, renamed sources and unsafe grouping", async () => {
  const invalid = [
    { groups: [{ name: "Onion", sourceIds: ["s1"] }] },
    { groups: [{ name: "Onion", sourceIds: ["s1", "s1", "s2"] }] },
    { groups: [{ name: "Onion", sourceIds: ["s1", "s2", "s3"] }] },
    { groups: [{ name: "Onion\n4 carrots", sourceIds: ["s1", "s2"] }] },
    { groups: [{ name: "carrot", sourceIds: ["s1", "s2"] }] }
  ];
  for (const fields of [{}, { category: "produce" }]) {
    const withFields = value => ({ groups: value.groups.map(group => ({ ...group, ...fields })) });
    for (const value of invalid) await assert.rejects(createAI(environment(async () => Response.json(withFields(value)))).normalize(sources), error => error.code === "AI_RESULT");
    for (const flag of ["optional", "alternative", "opaque"])
      await assert.rejects(createAI(environment(async () => Response.json(withFields(plan)))).normalize([{ ...sources[0], [flag]: true }, sources[1]]), error => error.code === "AI_RESULT");
  }
});

test("keeps clear failures for old workers, rejected access and temporary limits", async () => {
  for (const [status, code] of [[404, "AI_UPDATE_REQUIRED"], [401, "AI_CONNECTION"], [403, "AI_CONNECTION"], [429, "AI_BUSY"], [502, "AI_UNAVAILABLE"]]) {
    await assert.rejects(createAI(environment(async () => Response.json({ error: "private upstream diagnostic" }, { status }))).normalize(sources), error => error.code === code && !error.message.includes("private"));
  }
});

test("cancelled matching cannot apply a late result", async () => {
  const controller = new AbortController();
  let resolve;
  const response = new Promise(r => { resolve = r; });
  const pending = createAI(environment(() => response)).normalize(sources, { signal: controller.signal });
  controller.abort();
  resolve(Response.json(plan));
  await assert.rejects(pending, error => error.name === "AbortError");
});

test("invalid or excessive input is rejected before spending an API call", async () => {
  const ai = createAI(environment(() => { throw Error("Must not fetch"); }));
  await assert.rejects(ai.normalize(Array.from({ length: 151 }, (_, i) => ({ id: "s" + i, text: "Onion", name: "onion" }))), error => error.code === "AI_LIST_LIMIT");
  await assert.rejects(ai.normalize([sources[0], sources[0]]), error => error.code === "AI_INPUT");
  for (const name of ["", " ", "x".repeat(121), "onion\nother"])
    await assert.rejects(ai.normalize([{ ...sources[0], name }]), error => error.code === "AI_INPUT");
});

test("a request timeout is a retryable failure rather than a silent user cancellation", async context => {
  context.mock.timers.enable({ apis: ["setTimeout"] });
  const ai = createAI(environment((url, options) => new Promise((resolve, reject) => {
    options.signal.addEventListener("abort", () => reject(new DOMException("Aborted", "AbortError")));
  })));
  const pending = ai.normalize(sources);
  context.mock.timers.tick(35000);
  await assert.rejects(pending, error => error.code === "AI_TIMEOUT");
});
