import { test } from "node:test";
import assert from "node:assert/strict";
import worker from "./worker.mjs";

const env = { SCAN_TOKEN: "test-house-tinder-private-code", APIFY_API_TOKEN: "fixture-apify-key", HOUSE_TINDER_TASK_ID: "taskFixture" };
const actor = "P7qVwhagNWSj7OITw";
const run = { actId: actor, id: "privateRun42", status: "SUCCEEDED", defaultDatasetId: "privateData42", finishedAt: "2026-12-11T06:00:00Z" };
const search = { radiusMiles: 3, minPrice: 925000, maxPrice: 1200000 };
const dailyInput = {"locations":["Woking"],"listingType":"buy","radiusMiles":"5.0","minPrice":900000,"maxPrice":1250000,"includeDetails":true,"includeUnavailable":true,"sort":"newest","maxItems":500,"maxItemsPerSearch":500};
const start = { ...search, confirmCharge: true };
const listing = (price, id = price) => ({ price, id, url: "https://example.test/" + id, address: "Example", listingType: "buy" });
const origin = "https://fathern8092.github.io";
const api = "https://api.apify.com/v2";

function request(path = "search", body = start, headers = {}, method = "POST", settings = env, signal) {
  return worker.fetch(new Request("https://worker.example/house-tinder/" + path, {
    method, signal, headers: { Authorization: "Bearer " + env.SCAN_TOKEN, Origin: origin, "Content-Type": "application/json", ...headers },
    body: method === "POST" ? (typeof body === "string" ? body : JSON.stringify(body)) : undefined
  }), settings);
}
function mock(t, ...responses) {
  const calls = [];
  t.mock.method(globalThis, "fetch", async (url, options) => {
    calls.push({ url, ...options });
    const next = responses.shift();
    if (next instanceof Error) throw next;
    return next instanceof Response ? next : Response.json(next);
  });
  return calls;
}
const reply = async (promise, status = 200) => {
  const res = await promise;
  const data = await res.json();
  assert.equal(res.status, status, JSON.stringify(data));
  assert.equal(res.headers.get("Cache-Control"), "no-store");
  assert.equal(res.headers.get("Access-Control-Allow-Origin"), origin);
  if (status >= 400) assert.deepEqual(Object.keys(data), ["error"]);
  assert.doesNotMatch(JSON.stringify(data), /privateRun42|privateData42|fixture-apify-key|test-house-tinder|secret diagnostic/);
  return data;
};

test("authentication, methods, origin and input checks prevent any upstream call", async t => {
  const calls = mock(t);
  for (const path of ["search", "search/status"]) {
    await reply(request(path, start, { Authorization: "Bearer wrong" }), 401);
    await reply(request(path, start, { Origin: "https://attacker.example" }), 403);
    await reply(request(path, start, {}, "GET"), 405);
    await reply(request(path, start, {}, "POST", { SCAN_TOKEN: env.SCAN_TOKEN }), path === "search" ? 503 : 400);
    await reply(request(path, start, { "Content-Type": "text/plain" }), 415);
    await reply(request(path, "{"), 400);
    await reply(request(path, " ".repeat(1100)), 413);
    assert.equal((await request(path, null, {}, "OPTIONS")).status, 204);
  }
  for (const invalid of [
    null, [], {}, { ...start, maxItems: 9999 }, { ...start, locations: ["London"] },
    { ...start, confirmCharge: false }, { ...start, confirmCharge: 1 }, search,
    { ...start, minPrice: -1 }, { ...start, minPrice: 1.5 }, { ...start, maxPrice: 100000001 },
    { ...start, minPrice: 0, maxPrice: 0 }, { ...start, maxPrice: 500000 }, { ...start, minPrice: "1" },
    { ...start, radiusMiles: "10.0" }, { ...start, radiusMiles: 2 }, { ...start, radiusMiles: 41 }, { ...start, radiusMiles: 10 }, { ...start, minPrice: 899999 }, { ...start, maxPrice: 1250001 }
  ]) await reply(request("search", invalid), 400);
  await reply(request("search/status", { ticket: "abc", dataset: "other" }), 400);
  await reply(request("search", start, {}, "POST", env, AbortSignal.abort()), 408);
  assert.equal(calls.length, 0);
});

test("one capped Actor start, read-only status checks and isolated daily results", async t => {
  const listings = [
    listing(924999), listing(925000), listing(925000), listing(950000),
    { ...listing(1200000), nearestStations: [{ name: "Woking", distanceMiles: 18.8 }] },
    listing(1200001), { ...listing(1100000), listingType: "rent" }, { ...listing(1099000), status: "Under offer" }
  ];
  const calls = mock(t, { data: run }, { data: { ...run, status: "RUNNING" } }, { data: run }, listings,
    { data: { items: [{ ...run, defaultDatasetId: "dailySet" }] } }, dailyInput, listings);
  const token = await reply(request());
  assert.deepEqual(Object.keys(token), ["ticket"]);
  assert.ok(token.ticket.length > 40 && token.ticket.length <= 512);
  const poll = () => request("search/status", token);
  assert.deepEqual(await reply(poll()), { status: "pending" });
  const ready = await reply(poll());
  assert.deepEqual(ready.search, search);
  assert.equal(ready.status, "ready");
  assert.equal(ready.capped, false);
  assert.deepEqual(ready.unavailable,[{id:"example.test:1099000",status:"under_offer"}]);
  assert.equal(ready.updatedAt, "2026-12-11T06:00:00.000Z");
  assert.deepEqual(ready.listings.map(p => p.price), [925000, 950000, 1200000]);
  assert.equal(ready.listings.at(-1).wokingStationMiles, 18.8);
  const daily = await reply(request("listings", null, {}, "GET"));
  assert.deepEqual(daily.listings.map(p => p.price), [924999,925000,950000,1200000,1200001]);
  assert.deepEqual(calls.map(c => c.method), ["POST", "GET", "GET", "GET", "GET", "GET", "GET"]);
  assert.equal(calls[0].url, api + "/actors/" + actor + "/runs?maxTotalChargeUsd=0.35&restartOnError=false");
  assert.deepEqual(JSON.parse(calls[0].body), {
    locations: ["Woking"], listingType: "buy", radiusMiles: "3.0", includeDetails: true,
    includeUnavailable: true, sort: "newest", maxItems: 500, maxItemsPerSearch: 500, minPrice: 925000, maxPrice: 1200000
  });
  for (const call of calls) {
    assert.equal(call.headers.Authorization, "Bearer " + env.APIFY_API_TOKEN);
    assert.ok(call.url.startsWith(api + "/") && !call.url.includes(env.APIFY_API_TOKEN));
    assert.equal(call.redirect, "manual");
  }
  assert.equal(calls[1].url, api + "/actor-runs/privateRun42");
  assert.equal(calls[2].url, calls[1].url);
  assert.ok(calls[3].url.startsWith(api + "/datasets/privateData42/items?clean=true&limit=500&fields="));
  assert.ok(calls[4].url.startsWith(api + "/actor-tasks/taskFixture/runs?status=SUCCEEDED"));
  assert.ok(calls[5].url.includes("/records/INPUT"));
  assert.ok(calls[6].url.startsWith(api + "/datasets/dailySet/"));
});

test("expired, tampered, arbitrary or rotated-key tickets cannot read a run", async t => {
  const calls = mock(t, { data: run });
  const { ticket } = await reply(request());
  const first = ticket[0] === "A" ? "B" : "A";
  for (const bad of ["", "privateRun42", first + ticket.slice(1), ticket.slice(1), ticket + " "]) {
    await reply(request("search/status", { ticket: bad }), 410);
  }
  await reply(request("search/status", { ticket }, {}, "POST", { ...env, APIFY_API_TOKEN: "another-key" }), 410);
  const future = Date.now() + 86400000;
  t.mock.method(Date, "now", () => future);
  await reply(request("search/status", { ticket }), 410);
  assert.equal(calls.length, 1);
});

test("no retries, redirects or raw diagnostics on ambiguous and rejected starts", async t => {
  const calls = mock(t,
    new Error("secret diagnostic"), new Response(null, { status: 307, headers: { Location: api + "/other" } }),
    { data: { ...run, actId: "other" } }, { data: { ...run, id: "../other" } },
    Response.json({ statusMessage: "secret diagnostic" }, { status: 403 }),
    new Response(null, { status: 429 }));
  for (let i = 0; i < 4; i++) assert.match((await reply(request(), 502)).error, /before trying again/);
  assert.match((await reply(request(), 503)).error, /Run permission/);
  await reply(request(), 429);
  assert.equal(calls.length, 6);
  assert.ok(calls.every(c => c.method === "POST" && c.url === calls[0].url));
});

test("polling recovers without resubmission and never reads a mismatched or redirected dataset", async t => {
  const calls = mock(t, { data: run },
    { data: { ...run, id: "different" } }, { data: { ...run, actId: "different" } },
    { data: { ...run, defaultDatasetId: "../other" } },
    new Response(null, { status: 301, headers: { Location: api + "/other" } }),
    { data: run }, new Error("secret diagnostic"),
    { data: run }, Array.from({ length: 501 }, (_, i) => listing(925000 + i)),
    { data: { ...run, status: "TIMED-OUT" } }, new Response(null, { status: 404 }));
  const token = await reply(request());
  const poll = () => request("search/status", token);
  for (let i = 0; i < 5; i++) await reply(poll(), 502);
  const ready = await reply(poll());
  assert.equal(ready.listings.length, 500);
  assert.equal(ready.capped, true);
  await reply(poll(), 410);
  await reply(poll(), 410);
  assert.equal(calls.length, 11);
  assert.ok(calls.slice(1).every(c => c.method === "GET"));
  assert.equal(calls.filter(c => c.url.includes("/datasets/")).length, 2);
});
