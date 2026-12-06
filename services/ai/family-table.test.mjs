import test from "node:test";
import assert from "node:assert/strict";
import worker from "./worker.mjs";
import { normalizeShoppingList, ShoppingListError } from "./tasks/family-table.mjs";

const env = { OPENAI_API_KEY: "unit-test-key", SCAN_TOKEN: "unit-test-private-access-code" };
const origin = "https://fathern8092.github.io";
const source = (id, text, name, extra = {}) => ({ id, text, name, optional: false, alternative: false, opaque: false, ...extra });
const categories = ["produce", "meat", "dairy", "bread_eggs", "cupboard", "alcohol", "frozen"];
const group = (name, sourceIds, category = "produce") => ({ name, sourceIds, category });
const sources = [source("s1", "2 aubergines, chopped", "aubergines"), source("s2", "1 eggplant, diced", "eggplant")];
const plan = { groups: [group("aubergines", ["s1", "s2"])] };
const request = (value = { sources }, options = {}) => new Request("https://worker.test/shopping-list/normalize", {
  method: "POST", headers: { "Content-Type": "application/json", ...options.headers },
  body: JSON.stringify(value), ...options
});
const completed = (value = plan) => Response.json({ status: "completed", output: [{ type: "message", content: [{ type: "output_text", text: JSON.stringify(value) }] }] });

async function mockFetch(mock, body) {
  const previous = globalThis.fetch;
  const previousInfo = console.info;
  console.info = () => {};
  let calls = 0;
  globalThis.fetch = (...args) => { calls++; return mock(...args); };
  try { return await body(() => calls); }
  finally { globalThis.fetch = previous; console.info = previousInfo; }
}

test("normalization makes one bounded structured Luna call, strips extra fields and returns categorized source grouping", async () => {
  await mockFetch(async (url, options) => {
    assert.equal(url, "https://api.openai.com/v1/responses");
    assert.equal(options.method, "POST");
    assert.equal(options.headers.Authorization, "Bearer unit-test-key");
    assert(options.signal instanceof AbortSignal);
    const body = JSON.parse(options.body);
    assert.equal(body.model, "gpt-6-luna");
    assert.deepEqual(body.reasoning, { effort: "none" });
    assert.equal(body.store, false);
    assert.equal(body.max_output_tokens, 6000);
    assert(!Object.hasOwn(body, "tools"));
    assert.equal(body.text.format.type, "json_schema");
    assert.equal(body.text.format.strict, true);
    assert.deepEqual(body.text.format.schema.properties.groups.items.properties.sourceIds.items.enum, ["s1", "s2"]);
    assert.deepEqual(body.text.format.schema.properties.groups.items.properties.name.enum, ["aubergines", "eggplant"]);
    assert.deepEqual(body.text.format.schema.properties.groups.items.required, ["name", "sourceIds", "category"]);
    assert.equal(body.text.format.schema.properties.groups.items.additionalProperties, false);
    assert.deepEqual(body.text.format.schema.properties.groups.items.properties.category, { type: "string", enum: categories });
    const sent = JSON.parse(body.input);
    assert.deepEqual(sent.sources, sources);
    return completed();
  }, async calls => {
    const enriched = sources.map(item => ({ ...item, quantity: { min: 2, max: 2 }, recipeTitle: "Not needed", url: "https://untrusted.invalid", category: "alcohol" }));
    assert.deepEqual(await normalizeShoppingList(request({ sources: enriched }), env), plan);
    assert.equal(calls(), 1);
  });
});

test("aisle order and earliest original source override model ordering while every ingredient remains intact", async () => {
  const values = [
    source("milk", "300 ml milk", "milk"),
    source("tinned-tomatoes", "1 x 400g tin chopped tomatoes", "tomatoes"),
    source("frozen-peas", "200g frozen peas", "peas"),
    source("wine", "100 ml white wine, optional", "white wine", { optional: true }),
    source("eggs", "2 eggs", "eggs"),
    source("parsley-first", "Small handful fresh parsley", "parsley"),
    source("salmon", "2 salmon fillets", "salmon"),
    source("dried-parsley", "1 tsp dried parsley", "parsley"),
    source("cucumber", "½ cucumber, sliced", "cucumber"),
    source("frozen-prawns", "250g frozen prawns", "prawns"),
    source("flour", "2 tbsp plain flour", "plain flour"),
    source("vinegar", "1 tbsp red wine vinegar", "red wine vinegar"),
    source("flatbreads", "4 flatbreads", "flatbreads"),
    source("yoghurt", "150g Greek yoghurt", "Greek yoghurt"),
    source("tinned-tuna", "1 tin tuna in spring water", "tuna"),
    source("condensed-milk", "1 tin condensed milk", "condensed milk"),
    source("breadcrumbs", "50g breadcrumbs", "breadcrumbs"),
    source("pasta", "300g dried pasta", "pasta"),
    source("parsley-later", "2 tbsp fresh parsley, chopped", "parsley"),
    source("chicken", "2 chicken breasts", "chicken breasts"),
    source("frozen-spinach", "100g frozen spinach", "spinach"),
    source("fresh-tomatoes", "2 fresh tomatoes, diced", "tomatoes")
  ];
  const original = structuredClone(values);
  const expected = { groups: [
    group("parsley", ["parsley-later", "parsley-first"], "produce"),
    group("cucumber", ["cucumber"], "produce"),
    group("tomatoes", ["fresh-tomatoes"], "produce"),
    group("salmon", ["salmon"], "meat"),
    group("chicken breasts", ["chicken"], "meat"),
    group("milk", ["milk"], "dairy"),
    group("Greek yoghurt", ["yoghurt"], "dairy"),
    group("eggs", ["eggs"], "bread_eggs"),
    group("flatbreads", ["flatbreads"], "bread_eggs"),
    group("tomatoes", ["tinned-tomatoes"], "cupboard"),
    group("parsley", ["dried-parsley"], "cupboard"),
    group("plain flour", ["flour"], "cupboard"),
    group("red wine vinegar", ["vinegar"], "cupboard"),
    group("tuna", ["tinned-tuna"], "cupboard"),
    group("condensed milk", ["condensed-milk"], "cupboard"),
    group("breadcrumbs", ["breadcrumbs"], "cupboard"),
    group("pasta", ["pasta"], "cupboard"),
    group("white wine", ["wine"], "alcohol"),
    group("peas", ["frozen-peas"], "frozen"),
    group("prawns", ["frozen-prawns"], "frozen"),
    group("spinach", ["frozen-spinach"], "frozen")
  ] };
  await mockFetch(async (_url, options) => {
    const body = JSON.parse(options.body);
    assert.deepEqual(JSON.parse(body.input).sources, original);
    assert.match(body.instructions, /original ingredient text as well as its source name/);
    assert.match(body.instructions, /All explicitly frozen goods belong in frozen regardless of food type/);
    assert.match(body.instructions, /Canned, tinned and preserved shelf goods belong in cupboard/);
    assert.match(body.instructions, /Dried herbs and spices also belong in cupboard/);
    assert.match(body.instructions, /Wine itself belongs in alcohol; wine vinegar belongs in cupboard/);
    assert.match(body.instructions, /Breadcrumbs, flour and pasta belong in cupboard, not bread_eggs/);
    assert.match(body.instructions, /Category is metadata only/);
    return completed({ groups: [...expected.groups].reverse() });
  }, async calls => {
    const result = await normalizeShoppingList(request({ sources: values }), env);
    assert.deepEqual(result, expected);
    assert.deepEqual(result.groups.flatMap(item => item.sourceIds).sort(), original.map(item => item.id).sort());
    assert.deepEqual(values, original);
    assert.equal(calls(), 1);
  });
});

test("legacy requests need no category fields or request version to receive the new metadata", async () => {
  const legacySources = [{ id: "old-1", text: "4 eggs", name: "eggs" }];
  const expected = { groups: [group("eggs", ["old-1"], "bread_eggs")] };
  await mockFetch(async (_url, options) => {
    assert.deepEqual(JSON.parse(JSON.parse(options.body).input), { sources: [source("old-1", "4 eggs", "eggs")] });
    return completed(expected);
  }, async calls => {
    const reply = await worker.fetch(request({ sources: legacySources }, {
      headers: { "Content-Type": "application/json", Origin: origin, Authorization: "Bearer " + env.SCAN_TOKEN }
    }), env);
    assert.equal(reply.status, 200);
    assert.deepEqual(await reply.json(), expected);
    assert.equal(calls(), 1);
  });
});

test("missing, partial or invalid categories and unexpected group keys are rejected without retries", async () => {
  const invalidPlans = [
    ...[undefined, null, 1, {}, [], "", "Produce", "produce ", "freezer", "other", "__proto__"].map(category => ({
      groups: [{ ...plan.groups[0], category }]
    })),
    { groups: [group("aubergines", ["s1"]), { name: "eggplant", sourceIds: ["s2"] }] },
    { groups: [{ name: "aubergines", sourceIds: ["s1", "s2"], aisle: "produce" }] },
    { groups: [{ ...plan.groups[0], aisle: "produce" }] }
  ];
  for (const value of invalidPlans) await mockFetch(async () => completed(value), async calls => {
    await assert.rejects(normalizeShoppingList(request(), env), error => error instanceof ShoppingListError && error.status === 502);
    assert.equal(calls(), 1);
  });
});

test("invalid and oversized input never calls the model", async () => {
  await mockFetch(() => { throw new Error("Must not call OpenAI"); }, async calls => {
    const cases = [
      null, {}, { sources: [] }, { sources: Array.from({ length: 151 }, (_, i) => source("s" + i, "onion", "onion")) },
      { sources: [sources[0], sources[0]] }, { sources: [source("", "onion", "onion")] },
      { sources: [source("s1", "x".repeat(401), "onion")] }, { sources: [source("s1", "onion", "x".repeat(121))] },
      { sources: [source("s1", "onion", "")] }, { sources: [source("s1", "onion", "onion\nnew name")] },
      { sources: [source("s1", "onion", "onion", { optional: "false" })] },
      { sources: [source("s1", "onion", "onion", { alternative: 1 })] },
      { sources: [source("s1", "onion", "onion", { opaque: "true" })] }
    ];
    for (const value of cases) await assert.rejects(normalizeShoppingList(request(value), env), error => error instanceof ShoppingListError && error.status === 400);
    await assert.rejects(normalizeShoppingList(request({ sources }, { headers: { "Content-Type": "text/plain" } }), env), error => error.status === 415);
    await assert.rejects(normalizeShoppingList(new Request("https://worker.test/shopping-list/normalize", { method: "POST", headers: { "Content-Type": "application/json" }, body: "{" }), env), error => error.status === 400);
    await assert.rejects(normalizeShoppingList(request({ sources }, { headers: { "Content-Type": "application/json", "Content-Length": "65537" } }), env), error => error.status === 413);
    const stream = new ReadableStream({ start(controller) { controller.enqueue(new Uint8Array(40000)); controller.enqueue(new Uint8Array(40000)); controller.close(); } });
    const streamed = new Request("https://worker.test/shopping-list/normalize", { method: "POST", headers: { "Content-Type": "application/json" }, body: stream, duplex: "half" });
    await assert.rejects(normalizeShoppingList(streamed, env), error => error.status === 413);
    await assert.rejects(normalizeShoppingList(request(), {}), error => error.status === 503);
    assert.equal(calls(), 0);
  });
});

test("model cannot omit, duplicate or invent source IDs, labels or quantities", async () => {
  const invalidPlans = [
    { groups: [] },
    { groups: [group("aubergines", ["s1"])] },
    { groups: [group("aubergines", ["s1", "s1", "s2"])] },
    { groups: [group("aubergines", ["s1", "s2", "invented"])] },
    { groups: [group("onions", ["s1", "s2"])] },
    { groups: [group("3 aubergines", ["s1", "s2"])] },
    { groups: [group("", ["s1", "s2"])] },
    { groups: [group("aubergines", ["s1"]), group("aubergines", ["s2"])] },
    { groups: [{ ...group("aubergines", ["s1", "s2"]), quantity: 3 }] },
    { groups: [group("aubergines", ["s1", "s2"])], extra: true }
  ];
  for (const value of invalidPlans) {
    await mockFetch(async () => completed(value), async calls => {
      await assert.rejects(normalizeShoppingList(request(), env), error => error.status === 502);
      assert.equal(calls(), 1);
    });
  }
});

test("optional, alternative and opaque ingredients stay singleton even if the model proposes a merge", async () => {
  for (const flag of ["optional", "alternative", "opaque"]) {
    await mockFetch(async () => completed(), async () => {
      const values = [{ ...sources[0], [flag]: true }, sources[1]];
      await assert.rejects(normalizeShoppingList(request({ sources: values }), env), error => error.status === 502);
    });
    await mockFetch(async () => completed({ groups: sources.map(item => group(item.name, [item.id])) }), async () => {
      const values = [{ ...sources[0], [flag]: true }, sources[1]];
      assert.equal((await normalizeShoppingList(request({ sources: values }), env)).groups.length, 2);
    });
  }
});

test("opaque ingredient quantities retain their whole source name in the model request and result", async () => {
  const values = [source("s1", "2 pints milk", "2 pints milk", { opaque: true }), source("s2", "300 ml milk", "milk")];
  const safePlan = { groups: values.map(item => group(item.name, [item.id], "dairy")) };
  await mockFetch(async (_url, options) => {
    const body = JSON.parse(options.body);
    assert.deepEqual(JSON.parse(body.input).sources, values);
    assert.match(body.instructions, /opaque must be in its own singleton group/);
    return completed(safePlan);
  }, async calls => {
    assert.deepEqual(await normalizeShoppingList(request({ sources: values }), env), safePlan);
    assert.equal(calls(), 1);
  });
});

test("incomplete, refused, malformed and overlarge model responses are rejected safely", async () => {
  const outputs = [
    () => Response.json({ status: "incomplete", output: [] }),
    () => Response.json({ status: "completed", output: [{ content: [{ type: "refusal", refusal: "No" }] }] }),
    () => Response.json({ status: "completed", output: [{ content: [{ type: "output_text", text: JSON.stringify(plan) }, { type: "refusal", refusal: "No" }] }] }),
    () => Response.json({ status: "completed", output: [{ content: [{ type: "output_text", text: "{" }] }] }),
    () => new Response("{"),
    () => new Response("x".repeat(256 * 1024 + 1)),
    () => Response.json({ status: "completed", output: [{ content: [{ type: "output_text", text: JSON.stringify(plan) }, { type: "output_text", text: JSON.stringify(plan) }] }] })
  ];
  for (const output of outputs) await mockFetch(async () => output(), async () => {
    await assert.rejects(normalizeShoppingList(request(), env), error => error.status === 502 && !error.message.includes("unit-test-key"));
  });
});

test("upstream limits, authorization errors, timeout and network failure never leak internals or retry", async () => {
  for (const [status, expected] of [[429, 429], [401, 502], [403, 502], [500, 502]]) {
    await mockFetch(async () => new Response("Private upstream diagnostic", { status }), async calls => {
      await assert.rejects(normalizeShoppingList(request(), env), error => error.status === expected && !error.message.includes("Private"));
      assert.equal(calls(), 1);
    });
  }
  for (const error of [new DOMException("private diagnostics", "TimeoutError"), new DOMException("private diagnostics", "AbortError"), new Error("unit-test-key private diagnostics")]) {
    await mockFetch(async () => { throw error; }, async calls => {
      await assert.rejects(normalizeShoppingList(request(), env), result => result.status === (error.name === "Error" ? 502 : 504) && !result.message.includes("private diagnostics") && !result.message.includes("unit-test-key"));
      assert.equal(calls(), 1);
    });
  }
});

test("Worker route preserves authentication, CORS and connection compatibility", async () => {
  await mockFetch(async () => completed(), async calls => {
    const auth = { "Content-Type": "application/json", Origin: origin, Authorization: "Bearer " + env.SCAN_TOKEN };
    const unauthorized = await worker.fetch(request({ sources }, { headers: { "Content-Type": "application/json", Origin: origin } }), env);
    assert.equal(unauthorized.status, 401);
    const badOrigin = await worker.fetch(request({ sources }, { headers: { ...auth, Origin: "https://untrusted.invalid" } }), env);
    assert.equal(badOrigin.status, 403);
    const wrongMethod = await worker.fetch(new Request("https://worker.test/shopping-list/normalize", { headers: auth }), env);
    assert.equal(wrongMethod.status, 405);
    const connection = await worker.fetch(new Request("https://worker.test/connection", { headers: auth }), env);
    const capability = await connection.json();
    assert.equal(capability.ready, true);
    assert.equal(capability.shoppingList, true);
    assert.equal(capability.service, "mini-apps");
    assert(capability.capabilities.includes("recipes.shopping-list"));
    assert.equal(calls(), 0);
    const reply = await worker.fetch(request({ sources }, { headers: auth }), env);
    assert.equal(reply.status, 200);
    assert.equal(reply.headers.get("Access-Control-Allow-Origin"), origin);
    assert.equal(reply.headers.get("Cache-Control"), "no-store");
    assert.deepEqual(await reply.json(), plan);
    assert.equal(calls(), 1);
    const preflight = await worker.fetch(new Request("https://worker.test/shopping-list/normalize", { method: "OPTIONS", headers: { Origin: origin } }), env);
    assert.equal(preflight.status, 204);
    assert.equal(calls(), 1);
  });
});
