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
  const shared = environment(async (url, options) => { request = { url, options }; return Response.json(plan); });
  const sharedRequest = shared.MiniAppsConnection.request;
  shared.MiniAppsConnection = { ...shared.MiniAppsConnection, request(path, options) {
    assert.equal(options.timeoutMs, 45000, "Allow validation and transfer after the 35-second provider deadline");
    return sharedRequest(path, options);
  } };
  const ai = createAI(shared);
  assert.equal(ai.available(), true);
  assert.deepEqual(await ai.normalize(sources), plan);
  assert.equal(request.url, settings.url + "/shopping-list/normalize");
  assert.equal(new Headers(request.options.headers).get("Authorization"), "Bearer " + settings.token);
  assert.equal(request.options.credentials, "omit");
  assert.equal(request.options.redirect, "error");
  assert.equal(request.options.cache, "no-store");
  assert.deepEqual(JSON.parse(request.options.body), { sources: sources.map(s => ({ ...s, optional: false, alternative: false, opaque: false })), presentationVersion: 2, shopLabels: true });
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
  for (const name of ["", " ", "x".repeat(401), "onion\nother"])
    await assert.rejects(ai.normalize([{ ...sources[0], name }]), error => error.code === "AI_INPUT");
});

test("accepts wordy 400-character source names without changing their spelling or flourish text", async () => {
  const name = "a generous flourish of fresh flat-leaf parsley, roughly chopped for a bright finish".padEnd(400, "!");
  const text = name;
  const input = [{ id: "long", text, name, opaque: true }];
  const proposed = { groups: [{ name, sourceIds: ["long"], category: "produce", categoryReason: "" }], cleanedSources: [] };
  let sent;
  const ai = createAI(environment(async (url, options) => { sent = JSON.parse(options.body); return Response.json(proposed); }));
  assert.deepEqual(await ai.normalize(input), proposed);
  assert.equal(sent.sources[0].name, name);
  assert.equal(sent.sources[0].text, text);
  assert.equal(sent.presentationVersion, 2);
  assert.deepEqual(input, [{ id: "long", text, name, opaque: true }]);
});

test("preserves cleaned-label proposals separately from unchanged original anchors and source IDs", async () => {
  const input = [
    { id: "s1", text: "A generous handful of fresh corriander leaves", name: "A generous handful of fresh corriander leaves", opaque: true },
    { id: "s2", text: "2 onions, finely diced", name: "onion" }
  ];
  const original = structuredClone(input);
  const proposal = { groups: [
    { name: input[0].name, sourceIds: ["s1"], category: "produce", categoryReason: "" },
    { name: "onion", sourceIds: ["s2"], category: "produce", categoryReason: "" }
  ], cleanedSources: [
    { sourceId: "s1", text: "A handful of fresh coriander" },
    { sourceId: "s2", text: "2 onions" }
  ] };
  assert.deepEqual(await createAI(environment(async () => Response.json(proposal))).normalize(input), proposal);
  assert.deepEqual(input, original, "A spelling or flourish cleanup must never mutate the original ingredient data");
  const unchanged = structuredClone(proposal);
  unchanged.cleanedSources = [{ sourceId: "s1", text: input[0].text }];
  const accepted = await createAI(environment(async () => Response.json(unchanged))).normalize(input);
  assert.deepEqual(accepted.cleanedSources, [], "Only changed-line proposals travel to the shopping model");
});

test("new presentation mode preserves Other and explains missing or unsupported categories without losing the plan", async () => {
  const base = { groups: sources.map(source => ({ name: source.name, sourceIds: [source.id], category: "produce", categoryReason: "" })), cleanedSources: [] };
  for (const category of [undefined, null, "unknown-section", {}, ["produce"]]) {
    const proposal = structuredClone(base);
    if (category === undefined) delete proposal.groups[0].category;
    else proposal.groups[0].category = category;
    const value = await createAI(environment(async () => Response.json(proposal))).normalize(sources);
    assert.equal(value.groups[0].category, "other");
    assert.match(value.groups[0].categoryReason, /recognised shopping section/);
    assert.deepEqual(value.groups[1], base.groups[1]);
    assert.deepEqual(value.cleanedSources, []);
  }
  const other = structuredClone(base);
  other.groups[0].category = "other";
  other.groups[0].categoryReason = "The source does not say whether this item is fresh or preserved.";
  assert.deepEqual(await createAI(environment(async () => Response.json(other))).normalize(sources), other);
  other.groups[0].categoryReason = "";
  assert.match((await createAI(environment(async () => Response.json(other))).normalize(sources)).groups[0].categoryReason, /could not confidently/);
  delete other.groups[1].categoryReason;
  assert.equal((await createAI(environment(async () => Response.json(other))).normalize(sources)).groups[1].categoryReason, "");
});

test("coverage failures identify missing and duplicated known ingredients instead of a generic result error", async () => {
  const input = [{ id: "onions", text: "2 red onions", name: "red onion" }, { id: "mint", text: "Fresh mint", name: "fresh mint" }];
  const group = { name: "red onion", sourceIds: ["onions"], category: "produce", categoryReason: "" };
  const missing = { groups: [group], cleanedSources: [] };
  await assert.rejects(createAI(environment(async () => Response.json(missing))).normalize(input), error =>
    error.code === "AI_RESULT" && /left out.*fresh mint/.test(error.message) && /basic shopping list/.test(error.message));
  const duplicated = { groups: [group, group, { name: "fresh mint", sourceIds: ["mint"], category: "produce", categoryReason: "" }], cleanedSources: [] };
  await assert.rejects(createAI(environment(async () => Response.json(duplicated))).normalize(input), error =>
    error.code === "AI_RESULT" && /red onion.*more than once/.test(error.message));
  const unknown = { groups: [{ ...group, sourceIds: ["onions", "invented"] }, { name: "fresh mint", sourceIds: ["mint"], category: "produce", categoryReason: "" }], cleanedSources: [] };
  await assert.rejects(createAI(environment(async () => Response.json(unknown))).normalize(input), error =>
    error.code === "AI_RESULT" && /not in the recipes/.test(error.message) && /red onion/.test(error.message) && !error.message.includes("invented"));
});

test("rejects malformed cleanup structures, unknown and duplicated IDs, and unsafe plain-text fields", async () => {
  const groups = sources.map(source => ({ name: source.name, sourceIds: [source.id], category: "produce", categoryReason: "" }));
  for (const cleanedSources of [null, {}, "onion", [{ sourceId: "s1" }], [{ sourceId: "s3", text: "Mint" }],
    [{ sourceId: "s1", text: "Onion", extra: true }], [{ sourceId: "s1", text: "Onion" }, { sourceId: "s1", text: "Onions" }],
    [{ sourceId: "s1", text: "" }], [{ sourceId: "s1", text: "x".repeat(401) }], [{ sourceId: "s1", text: "Onion\nMint" }]]) {
    await assert.rejects(createAI(environment(async () => Response.json({ groups, cleanedSources }))).normalize(sources), error => error.code === "AI_RESULT");
  }
  for (const reason of [null, 3, {}, "x".repeat(241), "A category\nAnother instruction"]) {
    const invalid = { groups: groups.map(group => ({ ...group, categoryReason: reason })), cleanedSources: [] };
    await assert.rejects(createAI(environment(async () => Response.json(invalid))).normalize(sources), error => error.code === "AI_RESULT" && /category explanation/.test(error.message));
  }
});

test("presentation proposals still require original-name anchors and singleton handling for uncertain sources", async () => {
  const grouped = { groups: [{ name: "onion", sourceIds: ["s1", "s2"], category: "produce", categoryReason: "" }], cleanedSources: [] };
  for (const flag of ["optional", "alternative", "opaque"]) {
    await assert.rejects(createAI(environment(async () => Response.json(grouped))).normalize([{ ...sources[0], [flag]: true }, sources[1]]), error =>
      error.code === "AI_RESULT" && /onion/.test(error.message) && /must stay separate/.test(error.message));
  }
  const renamed = structuredClone(grouped); renamed.groups[0].name = "red onion";
  await assert.rejects(createAI(environment(async () => Response.json(renamed))).normalize(sources), error =>
    error.code === "AI_RESULT" && /renamed.*onion/.test(error.message));
});

test("only bounded recognisable shopping-validation errors from HTTP 502 reach the review UI", async () => {
  const detailed = "AI shopping check: AI left out an ingredient for “fresh mint”. Your original shopping list is still available.";
  const ai = createAI(environment(async () => Response.json({ error: detailed }, { status: 502 })));
  await assert.rejects(ai.normalize(sources), error => error.code === "AI_UNAVAILABLE" && error.message === detailed);
  for (const error of ["private upstream diagnostic", "AI returned private upstream data", "AI connection failed with raw provider data", "AI shopping check: <script>secret</script>", "AI shopping check: invalid\nprivate data", "AI shopping check: " + "x".repeat(1000), { message: "AI returned an error" }]) {
    await assert.rejects(createAI(environment(async () => Response.json({ error }, { status: 502 }))).normalize(sources), failure =>
      failure.code === "AI_UNAVAILABLE" && failure.message === "AI matching couldn’t finish. Keep this list or try again.");
  }
  await assert.rejects(createAI(environment(async () => new Response("not json", { status: 502 }))).normalize(sources), error => error.code === "AI_UNAVAILABLE");
});

test("a request timeout is a retryable failure rather than a silent user cancellation", async context => {
  context.mock.timers.enable({ apis: ["setTimeout"] });
  const ai = createAI(environment((url, options) => new Promise((resolve, reject) => {
    options.signal.addEventListener("abort", () => reject(new DOMException("Aborted", "AbortError")));
  })));
  const pending = ai.normalize(sources);
  context.mock.timers.tick(45000);
  await assert.rejects(pending, error => error.code === "AI_TIMEOUT");
});

test("accepts semantic product names and checks every reference even on an untrusted response", async () => {
  const proposed = {products:[{name:"Fresh onions",category:"produce",parts:[{id:"s1",amount:"1",unit:""},{id:"s2",amount:"2",unit:""}]}]};
  let reply = proposed;
  const ai = createAI(environment(async () => Response.json(reply)));
  assert.deepEqual(await ai.normalize(sources),proposed);
  for (const id of ["s1","invented"]) {
    reply = structuredClone(proposed);
    reply.products[0].parts[1].id = id;
    await assert.rejects(ai.normalize(sources),e => e.code === "AI_RESULT");
  }
});
