import { test } from "node:test";
import assert from "node:assert/strict";
import worker from "./worker.mjs";

const env = { SCAN_TOKEN: "private-fixture-connection-code", GOOGLE_ROUTES_API_KEY: "fixture-google-key" };
const origin = "https://fathern8092.github.io";
const pin = { latitude: 51.32, longitude: -0.55 };
const result = { routes: [{ distanceMeters: 1504, duration: "183.6s", private: "hidden" }] };

function request(body = pin, options = {}, settings = env) {
  const { method = "POST", headers, signal } = options;
  return worker.fetch(new Request("https://worker.example/house-tinder/station-drive", {
    method, signal, headers: { Authorization: "Bearer " + env.SCAN_TOKEN, Origin: origin, "Content-Type": "application/json", ...headers },
    body: method === "POST" ? (typeof body === "string" ? body : JSON.stringify(body)) : undefined
  }), settings);
}

async function read(promise, status = 200) {
  const response = await promise;
  const body = await response.json();
  assert.equal(response.status, status, JSON.stringify(body));
  assert.equal(response.headers.get("Cache-Control"), "no-store");
  assert.equal(response.headers.get("Access-Control-Allow-Origin"), origin);
  assert.doesNotMatch(JSON.stringify(body), /hidden|private-fixture|fixture-google-key|GU21/);
  if (status >= 400) assert.deepEqual(Object.keys(body), ["error"]);
  return body;
}

test("station drive requires the shared connection, correct origin, route key and bounded JSON before Google", async t => {
  const mock = t.mock.method(globalThis, "fetch", async () => Response.json(result));
  await read(request(pin, { headers: { Authorization: "Bearer wrong" } }), 401);
  await read(request(pin, { headers: { Origin: "https://untrusted.example" } }), 403);
  await read(request(pin, { method: "GET" }), 405);
  assert.equal((await request(pin, { method: "OPTIONS" })).status, 204);
  await read(request(pin, {}, { SCAN_TOKEN: env.SCAN_TOKEN }), 503);
  await read(request(pin, {}, { ...env, GOOGLE_ROUTES_API_KEY: "  " }), 503);
  await read(request(pin, { headers: { "Content-Type": "text/plain" } }), 415);
  await read(request(" ".repeat(1025)), 413);
  await read(request("{"), 400);
  await read(request(pin, { signal: AbortSignal.abort() }), 408);
  for (const invalid of [null, [pin], { ...pin, destination: "other" }, { ...pin, routingPreference: "TRAFFIC_AWARE" },
    { latitude: "51.3", longitude: -0.6 }, { longitude: -0.55 }, { address: "x".repeat(241) }, { address: {} },
    { address: "https://untrusted.example" }]) await read(request(invalid), 400);
  for (const vague of [{}, { latitude: 0, longitude: 0 }, { latitude: 53.8, longitude: -1.5 },
    { address: "Woking, Surrey, GU21" }, { address: "GU21", postcode: "GU21" }, { address: "High Street" },
    { address: "St Johns, Woking" }, { address: "Woking Road" },
    { address: "Main Street, Boston, USA" }, { postcode: "M1 1AA" }]) await read(request(vague), 422);
  assert.equal(mock.mock.callCount(), 0);
});

test("one fixed station, no route options from the client, pin before postcode before road", async t => {
  const mock = t.mock.method(globalThis, "fetch", async () => Response.json(result));
  const cases = [
    [{ ...pin, address: "Do not forward", postcode: "GU21 1AA" }, "pin", { location: { latLng: pin } }],
    [{ latitude: null, longitude: null, address: "Woking", postcode: "gu211aa" }, "postcode", { address: "GU21 1AA, UK" }],
    [{ address: "7 Example Road, Woking, GU21 1AA" }, "postcode", { address: "7 Example Road, GU21 1AA, UK" }],
    [{ address: "Flat 1, 12 Example Lane, Woking", postcode: "GU21 1AA" }, "postcode", { address: "12 Example Lane, GU21 1AA, UK" }],
    [{ address: "Example Road, Woking", outcode: "GU21" }, "street", { address: "Example Road, Woking, GU21, UK" }],
    [{ address: "Example Lane, Horsell, Surrey, GU21", outcode: "GU21" }, "street", { address: "Example Lane, Horsell, Surrey, GU21, UK" }],
    [{ address: "Example Crescent, Woking", outcode: null }, "street", { address: "Example Crescent, Woking, UK" }]
  ];
  for (const [input, source, location] of cases) {
    assert.deepEqual(await read(request(input)), { distanceMeters: 1504, durationSeconds: 184, source });
    const [url, options] = mock.mock.calls.at(-1).arguments;
    assert.equal(url, "https://routes.googleapis.com/directions/v2:computeRoutes");
    assert.equal(options.redirect, "manual");
    assert.equal(options.method, "POST");
    assert.deepEqual(options.headers, { "Content-Type": "application/json", "X-Goog-Api-Key": env.GOOGLE_ROUTES_API_KEY,
      "X-Goog-FieldMask": "routes.distanceMeters,routes.duration" });
    assert.deepEqual(JSON.parse(options.body), {
      origin: location, destination: { address: "Woking Railway Station, Woking, Surrey, UK" },
      travelMode: "DRIVE", routingPreference: "TRAFFIC_UNAWARE"
    });
  }
  assert.equal(mock.mock.callCount(), cases.length);
});

test("no retries or leaked error data on rejected, redirected, missing, malformed or oversized routes", async t => {
  const upstream = [
    [403, 503], [401, 503], [429, 429], [307, 502], [500, 502], [400, 502]
  ].map(([status, expected]) => [new Response("hidden", { status, headers: { Location: "https://example.test/" } }), expected]);
  const cases = [...upstream,
    [new Error("hidden"), 502], [new Response("hidden"), 502], [new Response(" ".repeat(8200)), 502],
    [{}, 422], [{ routes: [] }, 422], [{ routes: [null] }, 502], [{ routes: [...result.routes, ...result.routes] }, 502],
    ...[[-1, "30s"], [1000000, "1s"], [12, "-1s"], [42, "1min"], ["120", "15s"]]
      .map(([distanceMeters, duration]) => [{ routes: [{ distanceMeters, duration }] }, 502])
  ];
  let next;
  const mock = t.mock.method(globalThis, "fetch", async () => {
    if (next instanceof Error) throw next;
    return next instanceof Response ? next : Response.json(next);
  });
  for (const [fixture, expected] of cases) {
    next = fixture;
    await read(request(), expected);
  }
  assert.equal(mock.mock.callCount(), cases.length);
});

test("an interrupted request cancels the Google call and the next home can still load", async t => {
  const pending = new AbortController();
  let signalToGoogle;
  const mock = t.mock.method(globalThis, "fetch", async (_url, { signal }) => {
    if (pending.signal.aborted) return Response.json(result);
    signalToGoogle = signal;
    pending.abort();
    throw new Error("hidden");
  });
  await read(request(pin, { signal: pending.signal }), 408);
  assert.equal(signalToGoogle.aborted, true);
  assert.deepEqual(await read(request()), { distanceMeters: 1504, durationSeconds: 184, source: "pin" });
  assert.equal(mock.mock.callCount(), 2);
});

test("the Google deadline covers a stalled response body without retries", async t => {
  let expire;
  t.mock.method(globalThis, "setTimeout", (callback, delay) => {
    if (delay === 8000) expire = callback;
  });
  const mock = t.mock.method(globalThis, "fetch", async (_url, { signal }) =>
    new Response(new ReadableStream({
      start(controller) {
        signal.addEventListener("abort", () => controller.error(new Error("hidden")));
        expire();
      }
    })));
  await read(request(), 504);
  assert.equal(mock.mock.callCount(), 1);
});

 
function extras(body,options={},settings=env){
 return worker.fetch(new Request("https://worker.example/house-tinder/extra-drives",{method:"POST",headers:{Authorization:"Bearer "+env.SCAN_TOKEN,Origin:origin,"Content-Type":"application/json",...options},body:JSON.stringify(body)}),settings);
}
test("extra drives require auth, bound destination count, keep private addresses out of responses",async t=>{
 const mock=t.mock.method(globalThis,"fetch",async()=>Response.json([]));
 const payload={origin:pin,destinations:["Example Lane, Farnham","GU21 1AA"]};
 await read(extras(payload,{Authorization:"Bearer wrong"}),401);
 await read(extras({...payload,destinations:["a","b","c","d"]}),400);
 await read(extras({...payload,travelMode:"WALK"}),400);
 await read(extras(payload,{}, {SCAN_TOKEN:env.SCAN_TOKEN}),503);
 assert.equal(mock.mock.callCount(),0);
});
test("matrix routes are indexed and individual missing destinations do not break valid ones",async t=>{
 const ok=(destinationIndex,distanceMeters,duration)=>({originIndex:0,destinationIndex,status:{},condition:"ROUTE_EXISTS",distanceMeters,duration});
 let rows=[ok(1,3218,"600s"),ok(0,8047,"901s")];
 const mock=t.mock.method(globalThis,"fetch",async()=>Response.json(rows));
 const body={origin:pin,destinations:["Example Lane, Farnham","GU21 1AA"]};
 const got=await read(extras(body));
 assert.deepEqual(got,{routes:[{distanceMeters:8047,durationSeconds:901,source:"pin"},{distanceMeters:3218,durationSeconds:600,source:"pin"}]});
 const [url,opts]=mock.mock.calls[0].arguments;
 assert.equal(url,"https://routes.googleapis.com/distanceMatrix/v2:computeRouteMatrix");
 assert.equal(opts.headers["X-Goog-Api-Key"],env.GOOGLE_ROUTES_API_KEY);
 assert.deepEqual(JSON.parse(opts.body),{origins:[{waypoint:{location:{latLng:pin}}}],destinations:[{waypoint:{address:"Example Lane, Farnham, UK"}},{waypoint:{address:"GU21 1AA, UK"}}],travelMode:"DRIVE",routingPreference:"TRAFFIC_UNAWARE"});
 rows=[{originIndex:0,destinationIndex:0,status:{code:5},condition:"ROUTE_NOT_FOUND"},ok(1,3218,"600s")];
 assert.deepEqual(await read(extras(body)),{routes:[null,{distanceMeters:3218,durationSeconds:600,source:"pin"}]});
 rows=[ok(0,3218,"600s")];
 assert.deepEqual(await read(extras({...body,destinations:["https://bad.example","GU21 1AA"]})),{routes:[null,{distanceMeters:3218,durationSeconds:600,source:"pin"}]});
 assert.equal(JSON.parse(mock.mock.calls.at(-1).arguments[1].body).destinations.length,1);
 assert.deepEqual(await read(extras({...body,destinations:["Town"]})),{routes:[null]});
 rows=[ok(0,3218,"600s"),ok(0,1234,"60s")];
 await read(extras(body),502);
});

 
test("three card routes use one matrix, preserve destination order and accept full public business address",async t=>{
 const success=(i,n)=>({originIndex:0,destinationIndex:i,status:{},condition:"ROUTE_EXISTS",distanceMeters:n,duration:"123s"});
 const mock=t.mock.method(globalThis,"fetch",async()=>Response.json([success(2,12000),success(0,2000),success(1,5000)]));
 const destinations=["Example Road, Farnham","GU21 1AA","Cassini Court, Randalls Way, Leatherhead, Surrey, KT22 7TW, United Kingdom"];
 const got=await read(extras({origin:pin,destinations}));
 assert.deepEqual(got.routes.map(r=>r.distanceMeters),[2000,5000,12000]);
 assert.equal(mock.mock.callCount(),1);
 const request=JSON.parse(mock.mock.calls[0].arguments[1].body);
 assert.equal(request.destinations.length,3);
 assert.equal(request.destinations[2].waypoint.address,"Cassini Court, Randalls Way, Leatherhead, Surrey, KT22 7TW, UK");
});


test("optional rail ID appends a fourth route without changing the address indices",async t=>{
 const ok=(i,n)=>({originIndex:0,destinationIndex:i,status:{},condition:"ROUTE_EXISTS",distanceMeters:n,duration:"120s"});
 let rows=[ok(3,1000),ok(1,2000),ok(0,3000),ok(2,4000)];
 const mock=t.mock.method(globalThis,"fetch",async()=>Response.json(rows));
 const destinations=["Example Lane, Farnham","GU21 1AA","KT22 7TW"];
 const body={origin:pin,destinations,stationId:"9100BRKWOOD"};
 assert.deepEqual((await read(extras(body))).routes.map(r=>r.distanceMeters),[3000,2000,4000,1000]);
 const request=JSON.parse(mock.mock.calls[0].arguments[1].body);
 assert.equal(request.destinations.length,4);
 assert.deepEqual(request.destinations[3],{waypoint:{location:{latLng:{latitude:51.303758,longitude:-0.635748}}}});
 rows=[ok(0,1000)];
 assert.equal((await read(extras({origin:pin,destinations:[],stationId:"9100BRKWOOD"}))).routes[0].distanceMeters,1000);
 rows=[ok(0,3000)];
 assert.deepEqual((await read(extras({origin:pin,destinations:["GU21 1AA"],stationId:"9100ZZZZZZ"}))).routes,[{distanceMeters:3000,durationSeconds:120,source:"pin"},null]);
 await read(extras({...body,stationId:"https://example.com"}),400);
});
