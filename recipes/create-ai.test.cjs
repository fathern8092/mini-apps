"use strict";
const test = require("node:test");
const assert = require("node:assert/strict");
const createAI = require("./create-ai.js");
const createConnection = require("../shared/connection.js");
const settings = { url: "https://example.workers.dev", token: "test-only-access-code-not-a-secret" };
const source = "  Roasted Aubergine\nServes 2–3\n½–1 tsp cumin\n1 × 400g tin chickpeas\nRoast at 210°C fan for 25–30 minutes.\nMint, optional\n";
const result = () => ({
  recipe: {
    title: "Roasted Aubergine", servings: "2–3", tags: [],
    ingredients: [{ title: "For the aubergine", items: ["½–1 tsp cumin", "1 × 400g tin chickpeas", "Mint, optional"] }],
    steps: ["Roast at 210°C fan for 25–30 minutes."], notes: "Use a little restraint with the drizzle."
  },
  warnings: ["The aubergine quantity is missing from the source."]
});

function environment(fetch, connection = settings) {
  const values = new Map([["sleevenote.connection", JSON.stringify(connection)]]);
  return { MiniAppsConnection: createConnection({
    localStorage: { getItem: key => values.get(key) ?? null, setItem: (key, value) => values.set(key, value), removeItem: key => values.delete(key) },
    fetch
  }) };
}
const withResult = value => createAI(environment(async () => Response.json(value)));
const invalidResult = error => error.code === "AI_RESULT";

test("organises the original source through one shared authenticated request and preserves recipe values", async () => {
  const calls = [];
  const ai = createAI(environment(async (url, options) => { calls.push([url, options]); return Response.json(result()); }));
  assert.equal(ai.available(), true);
  assert.deepEqual(await ai.parse(source), result());
  assert.equal(calls.length, 1);
  const [url, request] = calls[0];
  assert.equal(url, settings.url + "/recipes/parse");
  assert.equal(request.method, "POST");
  assert.equal(new Headers(request.headers).get("Authorization"), "Bearer " + settings.token);
  assert.equal(request.credentials, "omit");
  assert.equal(request.redirect, "error");
  assert.equal(request.cache, "no-store");
  assert.deepEqual(JSON.parse(request.body), { text: source });
  assert.equal(request.body.includes("model"), false);
  assert.equal(request.body.includes(settings.token), false);
});

test("soft line breaks and page breaks in a paste reach the parser as newlines", async () => {
  const bodies = [];
  const ai = createAI(environment(async (_url, request) => {
    bodies.push(JSON.parse(request.body));
    return Response.json(result());
  }));
  const pasted = "Lemon pasta\vServes 2–3\n180\u00a0g spaghetti\v½ lemon\fBoil for 8–10 minutes.\n";
  assert.deepEqual(await ai.parse(pasted), result());
  assert.deepEqual(bodies, [{ text: "Lemon pasta\nServes 2–3\n180\u00a0g spaghetti\n½ lemon\nBoil for 8–10 minutes.\n" }]);
});

test("paste review copies a labelled total and leaves it open when only individual timings are supplied", async () => {
  const ai = withResult(result());
  for (const [source, expected] of [
    ["Total time: 35–45 minutes", "35–45 minutes"],
    ["Serves 4 | Total time: 1hr 20mins", "1hr 20mins"],
    ["TOTAL TIME\v1 hour 15 minutes\nCook for 45 minutes.", "1 hour 15 minutes"],
    ["Prep time: 15 minutes\nCook for 45 minutes.", undefined],
    ["Total time:\nPrep time: 15 minutes", undefined],
    ["Total time:\nBake for 25 minutes.", undefined]
  ]) {
    assert.equal((await ai.parse(source)).recipe.totalTime, expected);
  }
});

test("missing or rejected connection settings never send the recipe", async () => {
  const missing = createAI({});
  assert.equal(missing.available(), false);
  await assert.rejects(missing.parse(source), error => error.code === "AI_NOT_CONNECTED");
  for (const connection of [null, {}, { ...settings, url: "https://example.com" },
    { ...settings, url: "https://example.workers.dev/path" }, { ...settings, token: "sk-test-provider-key-must-not-be-used" }]) {
    let calls = 0;
    const ai = createAI(environment(async () => { calls++; return Response.json(result()); }, connection));
    assert.equal(ai.available(), false);
    await assert.rejects(ai.parse(source), error => error.code === "AI_NOT_CONNECTED");
    assert.equal(calls, 0);
  }
});

test("blank, non-text, unsupported controls and excessive source input fail before a paid request", async () => {
  let calls = 0;
  const ai = createAI(environment(async () => { calls++; return Response.json(result()); }));
  for (const text of [undefined, null, 7, {}, "", "  \n\t\v\f "])
    await assert.rejects(ai.parse(text), error => error.code === "AI_INPUT" && /Paste the recipe text/.test(error.message));
  for (const text of ["Recipe\u0000text", "Recipe\u007ftext"])
    await assert.rejects(ai.parse(text), error => error.code === "AI_INPUT" && /control character/.test(error.message));
  await assert.rejects(ai.parse("x".repeat(30001)), error => error.code === "AI_TEXT_LIMIT");
  assert.equal(calls, 0);
  await ai.parse("x".repeat(30000));
  assert.equal(calls, 1);
});

test("legitimate incomplete source content remains an editable draft without invented fields", async () => {
  const incomplete = { recipe: { title: "", servings: "", tags: [], ingredients: [], steps: [], notes: "" }, warnings: ["No ingredients or steps were found."] };
  assert.deepEqual(await withResult(incomplete).parse(source), incomplete);
  const untitledGroup = result(); untitledGroup.recipe.ingredients[0].title = "";
  assert.deepEqual(await withResult(untitledGroup).parse(source), untitledGroup);
});

test("rejects missing fields, wrong shapes and extraneous recipe metadata before showing a draft", async () => {
  const invalid = [null, [], {}, { recipe: result().recipe }, { ...result(), status: "ok" },
    { recipe: [], warnings: [] }, { recipe: result().recipe, warnings: "look here" }];
  for (const field of ["title", "servings", "tags", "ingredients", "steps", "notes"]) {
    const missing = result(); delete missing.recipe[field]; invalid.push(missing);
    const wrong = result(); wrong.recipe[field] = null; invalid.push(wrong);
  }
  for (const field of ["id", "photo", "updatedAt", "model", "__proto__"]) {
    const extra = result(); Object.defineProperty(extra.recipe, field, { value: "untrusted", enumerable: true }); invalid.push(extra);
  }
  for (const ingredients of [[], [{ title: "Spice", items: [] }], [{ items: ["Cumin"] }], [{ title: "", items: ["Cumin"], extra: true }]]) {
    if (!ingredients.length) continue; // An omitted source section is an allowed empty draft.
    const wrong = result(); wrong.recipe.ingredients = ingredients; invalid.push(wrong);
  }
  for (const value of invalid) await assert.rejects(withResult(value).parse(source), invalidResult);
});

test("enforces bounded text and arrays without silently dropping any recipe content", async () => {
  const variants = [
    r => { r.recipe.title = "x".repeat(241); },
    r => { r.recipe.servings = "x".repeat(101); },
    r => { r.recipe.tags = Array(13).fill("Tag"); },
    r => { r.recipe.tags = ["x".repeat(41)]; },
    r => { r.recipe.tags = [""]; },
    r => { r.recipe.ingredients = Array.from({ length: 41 }, () => ({ title: "", items: ["Cumin"] })); },
    r => { r.recipe.ingredients[0].title = "x".repeat(241); },
    r => { r.recipe.ingredients[0].items = Array(101).fill("Cumin"); },
    r => { r.recipe.ingredients[0].items = ["x".repeat(501)]; },
    r => { r.recipe.ingredients[0].items = [" "]; },
    r => { r.recipe.ingredients = Array.from({ length: 4 }, () => ({ title: "", items: Array(100).fill("Cumin") })); },
    r => { r.recipe.steps = Array(101).fill("Mix."); },
    r => { r.recipe.steps = ["x".repeat(2001)]; },
    r => { r.recipe.steps = [""]; },
    r => { r.recipe.notes = "x".repeat(8001); },
    r => { r.warnings = Array(9).fill("Check source."); },
    r => { r.warnings = ["x".repeat(301)]; },
    r => { r.warnings = [""]; },
    r => { r.recipe.steps = ["Cook\u001b<script>"]; },
    r => { r.recipe.ingredients[0].items = ["1 onion\u0007"]; }
  ];
  for (const change of variants) {
    const value = result(); change(value);
    await assert.rejects(withResult(value).parse(source), invalidResult);
  }
});

test("HTTP failures are actionable and never expose untrusted service diagnostics or retry automatically", async () => {
  for (const [status, code] of [[400, "AI_INPUT"], [401, "AI_CONNECTION"], [403, "AI_CONNECTION"], [404, "AI_UPDATE_REQUIRED"],
    [413, "AI_TEXT_LIMIT"], [415, "AI_INPUT"], [429, "AI_BUSY"], [502, "AI_UNAVAILABLE"], [503, "AI_UNAVAILABLE"], [504, "AI_TIMEOUT"]]) {
    let calls = 0;
    const ai = createAI(environment(async () => { calls++; return Response.json({ error: "private upstream diagnostic" }, { status }); }));
    await assert.rejects(ai.parse(source), error => error.code === code && !error.message.includes("private upstream"));
    assert.equal(calls, 1);
  }
  await assert.rejects(createAI(environment(async () => new Response("not JSON"))).parse(source), invalidResult);
  await assert.rejects(createAI(environment(async () => { throw Error("private upstream diagnostic"); })).parse(source), error => error.code === "AI_NETWORK" && !error.message.includes("private upstream"));
});

test("cancellation before work or after a late response never returns a recipe draft", async () => {
  const before = new AbortController(); before.abort();
  let calls = 0;
  await assert.rejects(createAI(environment(async () => { calls++; return Response.json(result()); })).parse(source, { signal: before.signal }), error => error.name === "AbortError");
  assert.equal(calls, 0);
  const controller = new AbortController();
  let finish;
  const ai = createAI(environment(() => new Promise(resolve => { finish = resolve; })));
  const pending = ai.parse(source, { signal: controller.signal });
  controller.abort();
  await assert.rejects(pending, error => error.name === "AbortError");
  finish(Response.json(result()));

  // The adapter also checks cancellation after reading a body, even if a
  // transport implementation happens to deliver that result late.
  const late = new AbortController();
  const direct = createAI({ MiniAppsConnection: { read: () => settings, request: async () => ({
    status: 200, ok: true, json: async () => { late.abort(); return result(); }
  }) } });
  await assert.rejects(direct.parse(source, { signal: late.signal }), error => error.name === "AbortError");
});

test("the recipe deadline is distinct from user cancellation and never retries", async context => {
  context.mock.timers.enable({ apis: ["setTimeout"] });
  let calls = 0;
  const ai = createAI(environment((url, options) => {
    calls++;
    return new Promise((resolve, reject) => options.signal.addEventListener("abort", () => reject(new DOMException("Aborted", "AbortError"))));
  }));
  const pending = ai.parse(source);
  context.mock.timers.tick(55000);
  await assert.rejects(pending, error => error.code === "AI_TIMEOUT");
  assert.equal(calls, 1);
});
