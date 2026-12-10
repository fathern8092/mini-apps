import test from "node:test";
import assert from "node:assert/strict";
import worker from "./worker.mjs";
import { taskModels } from "./task-models.mjs";

const origin = "https://fathern8092.github.io";
const env = { OPENAI_API_KEY: "unit-test-openai-secret", SCAN_TOKEN: "unit-test-private-access-code" };
const headers = { Origin: origin, Authorization: "Bearer " + env.SCAN_TOKEN };
const paths = ["/scan", "/game-scan", "/game-scan/terra", "/album-match", "/shopping-list/normalize", "/recipes/parse", "/recipes/edit", "/recipes/photo", "/meal-plan/ingredients"];
const response = value => Response.json({ status: "completed", output: [{ type: "message", content: [{ type: "output_text", text: JSON.stringify(value) }] }] });
const researchResponse = () => Response.json({ status: "completed", output: [
  { type: "web_search_call", status: "completed" },
  { type: "message", content: [{ type: "output_text", text: "A documented recording with detailed arrangements.", annotations: [{ type: "url_citation", url: "https://label.example/album", title: "Album liner notes" }] }] }
], usage: { input_tokens: 24, output_tokens: 12, total_tokens: 36 } });
const sleeveResult = { identification: "likely", artist: "Test artist", album: "Test album", artistOriginal: "", albumOriginal: "", catalogue: "", genre: "Folk", sleeveClues: "Test title" };
const gameResult = { identification: "likely", region: "Japan", title: "Test game", jp: "テスト", romanised: "Test", international: "Test", system: "jp-gameboy", code: "TEST", summary: "A test game." };
const jsonRequest = (path, value, more = {}) => new Request("https://service.test" + path, { method: "POST", headers: { ...headers, "Content-Type": "application/json", ...more }, body: JSON.stringify(value) });
function photoRequest(path, options = {}) {
  const form = new FormData();
  form.set("photo", new Blob([options.bytes || new Uint8Array([255, 216, 255, 224, 0, 16])], { type: options.type || "image/jpeg" }), "test.jpg");
  if (!options.omitProfile) form.set("profile", "private listener preference");
  if (options.system !== undefined) form.set("system", options.system);
  return new Request("https://service.test" + path, { method: "POST", headers, body: form });
}
async function mocks(fetcher, run) {
  const previous = globalThis.fetch, info = console.info, timeout = AbortSignal.timeout;
  const calls = [], logs = [], deadlines = [];
  globalThis.fetch = async (url, options) => {
    calls.push({ url, options, body: options?.body ? JSON.parse(options.body) : null });
    return fetcher(url, options, calls.length);
  };
  console.info = value => logs.push(JSON.parse(value));
  AbortSignal.timeout = value => { deadlines.push(value); return timeout(value); };
  try { return await run({ calls, logs, deadlines }); }
  finally { globalThis.fetch = previous; console.info = info; AbortSignal.timeout = timeout; }
}
const noFetch = () => { throw new Error("No provider request expected"); };

test("every task route requires the existing bearer credential and allowed origin", async () => {
  await mocks(noFetch, async ({ calls }) => {
    for (const path of paths) {
      const missing = await worker.fetch(new Request("https://service.test" + path, { method: "POST", headers: { Origin: origin } }), env);
      assert.equal(missing.status, 401, path);
      const wrong = await worker.fetch(new Request("https://service.test" + path, { method: "POST", headers: { ...headers, Authorization: "Bearer wrong" } }), env);
      assert.equal(wrong.status, 401, path);
      const otherOrigin = await worker.fetch(new Request("https://service.test" + path, { method: "POST", headers: { ...headers, Origin: "https://untrusted.invalid" } }), env);
      assert.equal(otherOrigin.status, 403, path);
      const badMethod = await worker.fetch(new Request("https://service.test" + path, { headers }), env);
      assert.equal(badMethod.status, 405, path);
    }
    assert.equal((await worker.fetch(new Request("https://service.test/connection", { headers }), {})).status, 503);
    assert.equal((await worker.fetch(new Request("https://service.test/arbitrary-model", { headers }), env)).status, 404);
    assert.equal(calls.length, 0);
  });
});

test("connection and capability discovery stay compatible and do not spend or consume the optional rate allowance", async () => {
  await mocks(noFetch, async ({ calls }) => {
    const withLimit = { ...env, AI_RATE_LIMITER: { limit: () => { throw Error("Not for readiness"); } } };
    for (const path of ["/connection", "/v1/capabilities"]) {
      assert.equal((await worker.fetch(new Request("https://service.test" + path, { headers: { Origin: origin } }), withLimit)).status, 401);
      const res = await worker.fetch(new Request("https://service.test" + path, { headers }), withLimit);
      assert.equal(res.status, 200);
      assert.deepEqual(await res.json(), { ready: true, service: "mini-apps", apiVersion: 1, shoppingList: true,
        capabilities: ["sleevenote.scan", "sleevenote.album-match", "kart-klub.scan", "recipes.shopping-list", "recipes.parse", "recipes.edit", "recipes.meal-plan", "recipes.photo"] });
      assert.equal(res.headers.get("Access-Control-Allow-Origin"), origin);
      assert.equal(res.headers.get("Cache-Control"), "no-store");
    }
    const preflight = await worker.fetch(new Request("https://service.test/scan", { method: "OPTIONS", headers: { Origin: origin } }), env);
    assert.equal(preflight.status, 204);
    assert.equal(calls.length, 0);
  });
});

test("public health identifies the deployed runtime without secrets, provider work or credential readiness claims", async () => {
  await mocks(noFetch, async ({ calls }) => {
    const unconfigured = { AI_RATE_LIMITER: { limit: () => { throw Error("Not for health"); } } };
    for (const requestHeaders of [{}, { Origin: origin }, { Authorization: "Bearer invalid" }]) {
      const res = await worker.fetch(new Request("https://service.test/health", { headers: requestHeaders }), unconfigured);
      assert.equal(res.status, 200);
      assert.deepEqual(await res.json(), { service: "mini-apps", apiVersion: 1, status: "ok" });
      assert.equal(res.headers.get("Cache-Control"), "no-store");
      assert.equal(res.headers.get("Access-Control-Allow-Origin"), origin);
    }
    for (const method of ["POST", "PUT", "DELETE", "HEAD"])
      assert.equal((await worker.fetch(new Request("https://service.test/health", { method }), unconfigured)).status, 405);
    for (const method of ["GET", "OPTIONS"])
      assert.equal((await worker.fetch(new Request("https://service.test/health", { method, headers: { Origin: "https://untrusted.invalid" } }), unconfigured)).status, 403);
    assert.equal((await worker.fetch(new Request("https://service.test/health", { method: "OPTIONS", headers: { Origin: origin } }), unconfigured)).status, 204);
    assert.equal(calls.length, 0);
  });
});

test("invalid or oversized image and album input is rejected before any paid request", async () => {
  await mocks(noFetch, async ({ calls }) => {
    assert.equal((await worker.fetch(jsonRequest("/scan", {}), env)).status, 415);
    assert.equal((await worker.fetch(photoRequest("/scan", { omitProfile: true }), env)).status, 400);
    assert.equal((await worker.fetch(photoRequest("/scan", { type: "image/png" }), env)).status, 400);
    assert.equal((await worker.fetch(photoRequest("/scan", { bytes: new Uint8Array([1, 2, 3]) }), env)).status, 400);
    assert.equal((await worker.fetch(photoRequest("/game-scan", { system: "invented-console" }), env)).status, 400);
    const large = new Uint8Array(620001); large.set([255, 216, 255]);
    assert.equal((await worker.fetch(photoRequest("/scan", { bytes: large }), env)).status, 413);
    assert.equal((await worker.fetch(jsonRequest("/album-match", { stage: "plan" }), env)).status, 400);
    assert.equal((await worker.fetch(jsonRequest("/album-match", { stage: "bad", scan: { album: "Album" } }), env)).status, 400);
    assert.equal((await worker.fetch(jsonRequest("/album-match", { stage: "choose", scan: { album: "Album" }, candidates: Array(31).fill({}) }), env)).status, 400);
    assert.equal((await worker.fetch(jsonRequest("/album-match", { text: "x".repeat(65000) }), env)).status, 413);
    for (const path of ["/album-match", "/shopping-list/normalize", "/recipes/parse", "/recipes/edit", "/recipes/photo", "/meal-plan/ingredients"])
      assert.equal((await worker.fetch(new Request("https://service.test" + path, { method: "POST", headers: { ...headers, "Content-Type": "application/json" } }), env)).status, 400);
    assert.equal(calls.length, 0);
  });
});

test("Sleevenote keeps its independent Terra identification schema and pending-research behavior", async () => {
  await mocks(async () => response(sleeveResult), async ({ calls, deadlines }) => {
    const res = await worker.fetch(photoRequest("/scan"), env);
    assert.equal(res.status, 200);
    const value = await res.json();
    assert.equal(value.artist, sleeveResult.artist);
    assert.equal(value.fit, "Taste fit unclear");
    assert.equal(value.source, null);
    assert.match(value.reason, /Checking how this recording sounds/);
    assert.equal(calls.length, 1);
    const body = calls[0].body;
    assert.equal(calls[0].url, "https://api.openai.com/v1/responses");
    assert.equal(body.model, "gpt-6.1-terra");
    assert.deepEqual(body.reasoning, { effort: "low" });
    assert.equal(body.max_output_tokens, 2048);
    assert.equal(body.store, false);
    assert(body.input[0].content.some(item => item.type === "input_image"));
    assert(!JSON.stringify(body).includes("private listener preference"));
    assert.deepEqual(deadlines, [35000]);
  });
});

test("both Kart Klub routes use Terra and preserve the selected console constraint", async () => {
  await mocks(async () => response(gameResult), async ({ calls, deadlines }) => {
    for (const path of ["/game-scan", "/game-scan/terra"]) {
      const res = await worker.fetch(photoRequest(path, { system: "jp-gameboy", omitProfile: true }), env);
      assert.equal(res.status, 200);
      assert.deepEqual(await res.json(), gameResult);
    }
    assert.equal(calls.length, 2);
    assert.deepEqual(deadlines, [80000, 80000]);
    for (const call of calls) {
      assert.equal(call.body.model, "gpt-6.1-terra");
      assert.deepEqual(call.body.reasoning, { effort: "medium" });
      assert.equal(call.body.max_output_tokens, 4096);
      assert.deepEqual(call.body.text.format.schema.properties.system.enum, ["jp-gameboy"]);
      assert.deepEqual(JSON.parse(call.body.input[0].content[0].text), { consoleConstraint: "jp-gameboy" });
      assert.match(call.body.instructions, /exact console/);
    }
  });
});

test("album planning and comparison retain separate models and bounded candidate behavior", async () => {
  await mocks(async (_url, _options, index) => response(index === 1 ? { primary: " Test album ", alternate: "Test album" } : { id: "42" }), async ({ calls }) => {
    const plan = await worker.fetch(jsonRequest("/album-match", { stage: "plan", scan: { artist: "Artist", album: "Album" }, model: "unapproved" }), env);
    assert.equal(plan.status, 200);
    assert.deepEqual(await plan.json(), { queries: ["Test album"] });
    const choose = await worker.fetch(jsonRequest("/album-match", { stage: "choose", scan: { artist: "Artist", album: "Album" }, candidates: [{ id: 42, title: "Artist - Album" }] }), env);
    assert.equal(choose.status, 200);
    assert.deepEqual(await choose.json(), { id: 42 });
    const empty = await worker.fetch(jsonRequest("/album-match", { stage: "choose", scan: { album: "Album" }, candidates: [] }), env);
    assert.deepEqual(await empty.json(), { id: null });
    assert.equal(calls.length, 2);
    assert.equal(calls[0].body.model, "gpt-4.1-mini");
    assert.equal(calls[0].body.max_output_tokens, 650);
    assert.equal(calls[1].body.model, "gpt-6.1-sol");
    assert.equal(calls[1].body.service_tier, "ultrafast");
    assert.deepEqual(calls[1].body.text.format.schema.properties.id.enum, ["none", "42"]);
  });
});

test("optional Discogs enrichment keeps exact release matching, catalogue checks and graceful failure", async () => {
  const discogsEnv = { ...env, DISCOGS_TOKEN: "private-discogs-token" };
  await mocks(async (_url, _options, index) => index === 1 ? response({ ...sleeveResult, catalogue: "TEST-1" }) : Response.json({ results: [
    { id: 10, title: "Other artist - Test album", catno: "TEST-1" },
    { id: 11, title: "Test artist - Test album", catno: "TEST-2" },
    { id: 12, title: "Test artist (2) - Test album", catno: "TEST-1", style: ["Folk"], genre: ["Folk", "Rock"] }
  ] }), async ({ calls, logs, deadlines }) => {
    const res = await worker.fetch(photoRequest("/scan"), discogsEnv);
    assert.equal(res.status, 200);
    const value = await res.json();
    assert.equal(value.source, "https://www.discogs.com/release/12");
    assert.equal(value.genre, "Folk · Rock");
    assert.equal(calls.length, 2);
    assert.equal(calls[1].url.origin, "https://api.discogs.com");
    assert.equal(calls[1].url.searchParams.get("catno"), "TEST-1");
    assert.equal(calls[1].url.searchParams.get("per_page"), "8");
    assert.equal(calls[1].options.headers.Authorization, "Discogs token=" + discogsEnv.DISCOGS_TOKEN);
    assert.deepEqual(deadlines, [35000, 3500]);
    assert(!JSON.stringify(logs).includes(discogsEnv.DISCOGS_TOKEN));
  });
  for (const discogsResponse of [() => new Response("Unavailable", { status: 503 }), () => new Response("x".repeat(512 * 1024 + 1))]) {
    await mocks(async (_url, _options, index) => index === 1 ? response(sleeveResult) : discogsResponse(), async ({ calls }) => {
      const res = await worker.fetch(photoRequest("/scan"), discogsEnv);
      assert.equal(res.status, 200);
      const value = await res.json();
      assert.equal(value.artist, sleeveResult.artist);
      assert.equal(value.source, null);
      assert.equal(calls.length, 2);
    });
  }
});

test("Discogs album planning preserves deduplication and the existing expired-token fallback", async () => {
  const discogsEnv = { ...env, DISCOGS_TOKEN: "private-discogs-token" };
  const plan = () => response({ primary: "Test album", alternate: "テスト" });
  await mocks(async (_url, _options, index) => index === 1 ? plan() : Response.json({ results: [
    { id: 42, type: "master", title: "Artist - Album", year: 1973 },
    { id: 99, type: "release", title: "A pressing" },
    { id: 100, type: "master" }
  ] }), async ({ calls, deadlines }) => {
    const res = await worker.fetch(jsonRequest("/album-match", { stage: "plan", scan: { album: "Album" } }), discogsEnv);
    assert.equal(res.status, 200);
    assert.deepEqual(await res.json(), { queries: ["Test album", "テスト"], candidates: [{ id: 42, title: "Artist - Album", year: "1973" }] });
    assert.equal(calls.length, 3);
    assert.equal(calls[2].url.searchParams.get("q"), "テスト");
    assert.equal(calls[2].url.searchParams.get("type"), "master");
    assert.equal(calls[2].url.searchParams.get("per_page"), "15");
    assert.deepEqual(deadlines, [35000, 8000, 8000]);
  });
  await mocks(async (_url, _options, index) => index === 1 ? plan() : new Response("private authorization diagnostic", { status: 401 }), async ({ calls }) => {
    const res = await worker.fetch(jsonRequest("/album-match", { stage: "plan", scan: { album: "Album" } }), discogsEnv);
    assert.equal(res.status, 200);
    assert.deepEqual(await res.json(), { queries: ["Test album", "テスト"] });
    assert.equal(calls.length, 2);
  });
});

test("album introductions retain cited research and log only bounded numeric metadata", async () => {
  await mocks(async () => researchResponse(), async ({ calls, logs, deadlines }) => {
    const res = await worker.fetch(jsonRequest("/album-match", { stage: "about", scan: { artist: "PRIVATE_ARTIST", album: "PRIVATE_ALBUM" } }), env);
    assert.equal(res.status, 200);
    const value = await res.json();
    assert.equal(value.version, 2);
    assert.equal(value.sources[0].url, "https://label.example/album");
    assert.match(value.text, /documented recording/);
    assert.equal(calls[0].body.model, "gpt-6.1-terra");
    assert.deepEqual(calls[0].body.tools, [{ type: "web_search" }]);
    assert.equal(calls[0].body.max_tool_calls, 2);
    assert.deepEqual(deadlines, [45000]);
    const serialized = JSON.stringify(logs);
    for (const secret of [env.OPENAI_API_KEY, env.SCAN_TOKEN, "PRIVATE_ARTIST", "PRIVATE_ALBUM", "documented recording", "https://label.example"])
      assert(!serialized.includes(secret), secret);
    assert(logs.some(log => log.event === "mini-apps.ai.usage" && log.total_tokens === 36));
    for (const log of logs) for (const key of Object.keys(log))
      assert(["event", "task", "model", "status", "durationMs", "input_tokens", "output_tokens", "total_tokens", "outcome"].includes(key));
  });
});

test("taste recommendations retain the two-stage research and evidence-based fit validation", async () => {
  await mocks(async (_url, _options, index) => index === 1 ? researchResponse() : response({ fit: "Strong match", reason: "Genre alone matches.", soundFit: "genre only", criticalEvidence: "unknown" }), async ({ calls, deadlines }) => {
    const res = await worker.fetch(jsonRequest("/album-match", { stage: "taste", scan: { artist: "Artist", album: "Album" }, profile: "Private taste" }), env);
    assert.equal(res.status, 200);
    const value = await res.json();
    assert.equal(value.fit, "Taste fit unclear");
    assert.equal(value.version, 2);
    assert.equal(value.sources.length, 1);
    assert.equal(calls.length, 2);
    assert.equal(calls[0].body.model, "gpt-6.1-terra");
    assert.equal(calls[1].body.model, "gpt-6.1-terra");
    assert.equal(calls[1].body.tools, undefined);
    assert.deepEqual(deadlines, [45000, 35000]);
  });
});

test("optional rate limiting covers authenticated work without exposing the credential or making a paid call", async () => {
  await mocks(noFetch, async ({ calls }) => {
    let key;
    const limited = { ...env, AI_RATE_LIMITER: { limit: async input => { key = input.key; return { success: false }; } } };
    const res = await worker.fetch(photoRequest("/scan"), limited);
    assert.equal(res.status, 429);
    assert.equal(res.headers.get("Retry-After"), "60");
    assert.equal(key, "mini-apps:shared");
    assert(!key.includes(env.SCAN_TOKEN));
    assert.equal((await res.json()).code, "AI_RATE_LIMIT");
    const failed = { ...env, AI_RATE_LIMITER: { limit: async () => { throw new Error("private internal diagnostics"); } } };
    const unavailable = await worker.fetch(photoRequest("/scan"), failed);
    assert.equal(unavailable.status, 503);
    assert(!(await unavailable.text()).includes("private"));
    assert.equal(calls.length, 0);
  });
});

test("provider refusals, malformed responses, timeouts and failures return safe errors without retries", async () => {
  const cases = [
    [() => new Response("private provider error", { status: 500 }), 502],
    [() => new Response("private provider error", { status: 401 }), 502],
    [() => new Response("private provider error", { status: 429 }), 429],
    [() => Response.json({ status: "completed", output: [{ content: [{ type: "refusal", refusal: "private refusal" }] }] }), 422],
    [() => new Response("{"), 502],
    [() => response({ identification: "invented" }), 502],
    [() => response({ ...sleeveResult, unexpected: "private content" }), 502],
    [() => new Response("x".repeat(512 * 1024 + 1)), 502],
    [() => { throw new DOMException("private timeout", "TimeoutError"); }, 504],
    [() => { throw new Error("private network diagnostics"); }, 502]
  ];
  for (const [reply, status] of cases) await mocks(async () => reply(), async ({ calls, logs }) => {
    const res = await worker.fetch(photoRequest("/scan"), env);
    assert.equal(res.status, status);
    const text = await res.text();
    assert(!text.includes("private"));
    assert(!JSON.stringify(logs).includes("private"));
    assert.equal(calls.length, 1);
  });
});

test("task configurations are independently frozen and cannot be selected from client payloads", () => {
  assert(Object.isFrozen(taskModels));
  for (const settings of Object.values(taskModels)) assert(Object.isFrozen(settings));
  assert.notEqual(taskModels["sleevenote.scan"], taskModels["kart-klub.scan"]);
  assert.notEqual(taskModels["sleevenote.about"], taskModels["sleevenote.taste-research"]);
  assert.equal(taskModels["recipes.shopping-list"].model, "gpt-6-luna");
  assert.notEqual(taskModels["recipes.shopping-list"], taskModels["recipes.parse"]);
  assert.equal(taskModels["recipes.shopping-list"].max_output_tokens, 10000);
  assert.equal(taskModels["recipes.parse"].model, "gpt-6-luna");
  assert.equal(taskModels["recipes.parse"].max_output_tokens, 10000);
  assert.equal(taskModels["recipes.parse"].timeoutMs, 45000);
  assert.equal(taskModels["kart-klub.scan"].timeoutMs, 80000);
});

test("recipe photos use one bounded Images API request with the full cookbook text and fixed settings", async () => {
  const recipe = { title: "Leek pie", tags: "Vegetarian", ingredients: "Filling\n2 leeks\n\nCrust\nPuff pastry", steps: "1. Soften the leeks.\n2. Bake until golden.", notes: "Serve warm.", servings: "4", totalTime: "45 min" };
  const jpeg = "/9j/4AAQ/9k=";
  await mocks(() => Response.json({ data: [{ b64_json: jpeg }] }), async ({ calls, deadlines, logs }) => {
    for (const input of [{ ...recipe, title: " " }, { ...recipe, model: "custom" }, { ...recipe, steps: [] }])
      assert.equal((await worker.fetch(jsonRequest("/recipes/photo", input), env)).status, 400);
    assert.equal((await worker.fetch(jsonRequest("/recipes/photo", { ...recipe, notes: "x".repeat(32000) }), env)).status, 413);
    assert.equal(calls.length, 0);
    const res = await worker.fetch(jsonRequest("/recipes/photo", recipe), env);
    assert.deepEqual(await res.json(), { jpeg });
    assert.equal(calls.length, 1);
    const [{ body, url }] = calls;
    assert.equal(url, "https://api.openai.com/v1/images/generations");
    assert.match(body.prompt, /candid.*home-cooked/);
    assert.deepEqual(JSON.parse(body.prompt.split("\n\nRecipe:\n")[1]), recipe);
    const { prompt, ...settings } = body;
    assert.deepEqual(settings, { model: "gpt-image-2.6-sunburst", n: 1, quality: "medium", size: "1024x1024", output_format: "jpeg", output_compression: 80 });
    assert.deepEqual(deadlines, [105000]);
    assert(!JSON.stringify(logs).includes(recipe.title));
  });
  for (const [upstream, status] of [[{ data: [] }, 502], [{ data: [{ url: "https://example.invalid/photo" }] }, 502], [{ data: [{ b64_json: "/9j/AAAA" }] }, 502], [null, 429]]) {
    await mocks(() => upstream ? Response.json(upstream) : new Response(null, { status: 429 }), async ({ calls }) => {
      assert.equal((await worker.fetch(jsonRequest("/recipes/photo", recipe), env)).status, status);
      assert.equal(calls.length, 1);
    });
  }
});
