const test = require("node:test");
const assert = require("node:assert/strict");
const fs = require("node:fs");
const vm = require("node:vm");
const {setImmediate:tick} = require("node:timers/promises");

function setup(withRail=false) {
  const timers = new Map();
  const ctx = {window:{},AbortController,setTimeout:fn=>{timers.set(fn,fn);return fn;},clearTimeout:fn=>timers.delete(fn)};
  for (const file of withRail?["core","rail-stations-data","station-drive"]:["core","station-drive"]) vm.runInNewContext(fs.readFileSync(__dirname+"/"+file+".js","utf8"),ctx);
  return {D:ctx.window.StationDrive,run:()=>{
    for (const fn of timers.values()) { timers.delete(fn); fn(); }
  }};
}
const pin = {id:"p",latitude:51.33,longitude:-.56,postcode:"GU21",address:"Town",description:"private",price:800000};
const road = {id:"r",address:"Example Lane, Woking",outcode:"GU21"};
const route = {distanceMeters:12174,durationSeconds:1387,source:"pin"};

test("only a usable local point or minimal address fields leave the card",()=>{
  const {D}=setup();
  const json=v=>JSON.parse(JSON.stringify(v));
  assert.deepEqual(json(D.origin(pin)), {latitude:pin.latitude,longitude:pin.longitude});
  for (const point of [{},{latitude:0,longitude:0},{latitude:25,longitude:20}]) {
    assert.deepEqual(json(D.origin({...road,...point})), {address:road.address,outcode:road.outcode,postcode:""});
  }
  assert.equal(D.origin({id:"empty"}),null);
});

test("convert road metres to miles, label approximate origins and reject invalid replies",()=>{
  const {D}=setup();
  assert.equal(D.describe(route).miles,"7.6");
  assert.equal(D.describe(route).minutes,23);
  assert.equal(D.describe({...route,distanceMeters:10}).miles,"<0.1");
  assert.equal(D.describe({...route,durationSeconds:10}).minutes,"<1");
  assert.equal(D.describe({...route,source:"street"}).location,"Street estimate");
  assert.equal(D.describe({...route,source:"postcode"}).location,"Postcode estimate");
  for (const data of [null,{...route,distanceMeters:-100},{...route,durationSeconds:"1s"},{...route,source:"bad"},{...route,distanceMeters:NaN}]) {
    assert.equal(D.describe(data),null);
  }
});

test("one lookup serves the card and its detail, late responses cannot paint another home",async()=>{
  const {D,run}=setup();
  const calls=[], shown=[];
  const ui=D.create((body,ctl)=>new Promise(done=>calls.push({body,ctl,done})),r=>shown.push(r));
  ui.show(pin);ui.show(road);ui.show({...road});run();
  assert.equal(calls.length,1);
  assert.equal(calls[0].body.address,road.address);
  ui.show(pin);run();
  assert.ok(calls[0].ctl.signal.aborted);
  calls[1].done(route);await tick();
  calls[0].done({...route,distanceMeters:1});await tick();
  assert.equal(shown.at(-1).miles,"7.6");
  ui.show({...pin,price:5});run();
  assert.equal(calls.length,2);
  assert.equal(shown.at(-1).miles,"7.6");
  ui.show({...pin,latitude:51.34});run();
  assert.equal(calls.length,3);
  ui.reset();
  calls[2].done(route);await tick();
  assert.equal(shown.at(-1),undefined);
});

test("route failure is isolated and retryable, missing origin never results in an external call",async()=>{
  const {D,run}=setup();
  const history=[];
  let count=0;
  const ui=D.create(async()=>{if(!count++)throw new Error("offline");return route;},r=>history.push(r));
  ui.show({});run();assert.equal(count,0);
  ui.show(pin);run();await tick();
  assert.equal(history.at(-1),null);assert.ok(ui.failed());
  ui.show(pin);run();assert.equal(count,1);
  ui.reset();ui.show(pin);run();await tick();
  assert.equal(history.at(-1).minutes,23);
  assert.ok(!ui.failed());
});

 
test("extra card destinations are bounded, private and safely decoded",()=>{
 const {D}=setup(),json=v=>JSON.parse(JSON.stringify(v));
 assert.deepEqual(json(D.cardDestinations()),[{label:"Nonna & Poppa",address:""},{label:"Toadhall",address:""},{label:"Datapharm",address:"Cassini Court, Randalls Way, Leatherhead, Surrey, KT22 7TW, United Kingdom"}]);
 assert.deepEqual(json(D.cardDestinations([{label:" Family ",address:" GU21 1AA "}])),[{label:"Family",address:"GU21 1AA"},{label:"Toadhall",address:""},{label:"Datapharm",address:"Cassini Court, Randalls Way, Leatherhead, Surrey, KT22 7TW, United Kingdom"}]);
 assert.equal(D.extraPayload(pin,[]),null);
 assert.equal(D.extraPayload(pin,["a","b","c","d"]),null);
 const payload=D.extraPayload(pin,["GU21 1AA","GU22 1AA"]);
 assert.deepEqual(json(payload),{origin:{latitude:51.33,longitude:-.56},destinations:["GU21 1AA","GU22 1AA"]});
 assert.equal(D.describeExtras({routes:[route]},payload),null);
 assert.equal(D.describeExtras({routes:[route,null]},payload)[0].miles,"7.6");
 assert.equal(D.describeExtras({routes:[route,null]},payload)[1],null);
});
test("extra routes keep individual failures and discard stale card replies",async()=>{
 const {D,run}=setup(),calls=[],history=[];
 const ui=D.createExtras((body,ctl)=>new Promise(done=>calls.push({body,ctl,done})),r=>history.push(r));
 ui.show(pin,[]);run();assert.equal(calls.length,0);
 ui.show(pin,["GU21 1AA","GU22 1AA"]);run();
 ui.show(road,["GU21 1AA","GU22 1AA"]);run();assert.equal(calls.length,2);assert.ok(calls[0].ctl.signal.aborted);
 calls[1].done({routes:[null,route]});await tick();assert.equal(history.at(-1)[1].minutes,23);assert.ok(ui.failed());
 calls[0].done({routes:[route,route]});await tick();assert.equal(history.at(-1)[0],null);
 ui.show(road,["GU21 1AA","GU22 1AA"]);run();assert.equal(calls.length,2);
 ui.show(road,["GU21 1AA"]);run();assert.equal(calls.length,3);
});

 
test("existing two private destinations migrate unchanged, Datapharm is third",()=>{
 const {D}=setup(),json=v=>JSON.parse(JSON.stringify(v));
 const previous=[{label:"Family",address:"Example Road, Farnham"},{label:"Nursery",address:"GU21 1AA"}];
 const migrated=json(D.cardDestinations(previous));
 assert.deepEqual(migrated.slice(0,2),previous);
 assert.equal(migrated[2].label,"Datapharm");
 assert.match(migrated[2].address,/KT22 7TW/);
 const payload=D.extraPayload(pin,migrated.map(x=>x.address));
 assert.equal(payload.destinations.length,3);
 assert.equal(D.describeExtras({routes:[route,null,route]},payload)[2].miles,"7.6");
 migrated[2].address="";
 assert.equal(D.cardDestinations(migrated)[2].address,"");
});


test("rendered deck prioritises front, loads the under-card, and preserves its route on promotion",async()=>{
 const {D,run}=setup(),calls=[],shown=[];
 const ui=D.createDeck((body,ctl)=>new Promise(done=>calls.push({body,ctl,done})),(p,r)=>shown.push({id:p.id,r}));
 const third={...pin,id:"third",latitude:51.34},fourth={...pin,id:"fourth",latitude:51.35};
 const addresses=["GU21 1AA","GU22 1AA"],answer={routes:[route,route]};
 ui.show([pin,road,third,fourth],addresses);
 assert.equal(calls.length,1);assert.equal(calls[0].body.origin.latitude,pin.latitude);
 ui.show([pin,road],addresses);assert.equal(calls.length,1);
 run();assert.equal(calls.length,2);assert.equal(calls[1].body.origin.address,road.address);
 calls[1].done(answer);await tick();assert.equal(ui.result(road,addresses)[0].miles,"7.6");
 ui.show([road,third],addresses);assert.equal(calls.length,2);
 assert.equal(ui.result(pin,addresses),undefined);assert.ok(calls[0].ctl.signal.aborted);
 assert.equal(ui.result(road,addresses)[0].miles,"7.6");
 calls[0].done(answer);await tick();assert.equal(shown.at(-1).id,"third");
 run();assert.equal(calls.length,3);assert.equal(calls[2].body.origin.latitude,third.latitude);
 ui.show([road,third],addresses);run();assert.equal(calls.length,3);
 ui.reset();assert.ok(calls[2].ctl.signal.aborted);assert.equal(ui.result(road,addresses),undefined);
});

test("fast promotion starts the scheduled next card immediately and keeps its in-flight request",async()=>{
 const {D,run}=setup(),calls=[];
 const ui=D.createDeck((body,ctl)=>new Promise(done=>calls.push({body,ctl,done})),()=>{});
 const addresses=["GU21 1AA"],third={...pin,id:"third",latitude:51.34};
 ui.show([pin,road],addresses);assert.equal(calls.length,1);
 ui.show([road,third],addresses);
 assert.equal(calls.length,2);assert.equal(calls[1].body.origin.address,road.address);
 assert.ok(calls[0].ctl.signal.aborted);run();assert.equal(calls.length,3);
 calls[1].done({routes:[route]});await tick();assert.equal(ui.result(road,addresses)[0].minutes,23);
});

test("route deck clears on changed destinations and retries failed views without re-requesting good views",async()=>{
 const {D,run}=setup(),calls=[];
 const ui=D.createDeck((body,ctl)=>new Promise(done=>calls.push({body,ctl,done})),()=>{});
 const addresses=["GU21 1AA"];
 ui.show([pin,road],addresses);run();
 calls[0].done({routes:[route]});calls[1].done({routes:[null]});await tick();
 assert.ok(ui.failed());ui.retryFailed();ui.show([pin,road],addresses);run();
 assert.equal(calls.length,3);assert.equal(calls[2].body.origin.address,road.address);
 ui.show([pin,road],["GU22 1AA"]);assert.ok(calls[2].ctl.signal.aborted);
 assert.equal(ui.result(pin,addresses),undefined);assert.equal(calls.length,4);
 assert.equal(calls[3].body.destinations[0],"GU22 1AA");
 ui.show([],addresses);run();assert.equal(calls.length,4);assert.ok(calls[3].ctl.signal.aborted);
});

test("Likes shares route matrices, limits concurrency and discards stale replies", async()=>{
  const {D}=setup(), calls=[], updates=[];
  const ui=D.createShortlist((payload,controller)=>new Promise(resolve=>calls.push({payload,controller,resolve})),p=>updates.push(p.id));
  const destinations=["GU21 1AA","GU22 1AA","KT22 7TW"];
  ui.show([pin,road],destinations);
  assert.equal(calls.length,1);
  assert.equal(calls[0].payload.destinations.length,3);
  ui.show([pin,road],destinations);
  calls[0].resolve({routes:[null,route,{...route,distanceMeters:0,durationSeconds:0}]});
  await tick();
  assert.equal(calls.length,2);
  assert.equal(ui.result(pin,destinations)[0],null);
  assert.equal(ui.result(pin,destinations)[1].miles,"7.6");
  assert.equal(ui.result(pin,destinations)[2].distanceMeters,0);
  ui.show([pin],destinations);
  assert.equal(calls.length,2);
  ui.reset();
  assert.equal(calls[1].controller.signal.aborted,true);
  calls[1].resolve({routes:[route,route,route]}); await tick();
  assert.deepEqual(updates,["p"]);
  assert.equal(ui.result(road,destinations),undefined);
  assert.equal(ui.result({},destinations),null);
  ui.show([pin],["GU22 1AA"]);
  calls[2].resolve({routes:[route]});await tick();
  assert.equal(ui.result(pin,destinations),undefined);
  assert.equal(ui.result({...pin,latitude:51.32},["GU22 1AA"]),undefined);
});

test("a quota failure stops the remaining shortlist requests", async()=>{
  const {D}=setup(),addresses=["GU21 1AA"];
  let calls=0;
  const ui=D.createShortlist(async()=>{calls++;throw Object.assign(Error("quota"),{status:429});},()=>{});
  ui.show([pin,road],addresses); await tick();
  assert.equal(calls,1);
  assert.equal(ui.result(road,addresses),null);
  ui.show([road],addresses);assert.equal(calls,1);
});


test("nearest rail is appended to existing address matrices and works without configured addresses",()=>{
 const {D}=setup(),p={...pin,nearestRailStation:{id:"9100BRKWOOD",name:"Brookwood",source:"naptan"}};
 const payload=D.extraPayload(p,["GU21 1AA","GU22 1AA","KT22 7TW"]);
 assert.equal(payload.stationId,"9100BRKWOOD");
 assert.equal(payload.destinations.length,3);
 assert.equal(D.describeExtras({routes:[route,route,route,route]},payload).length,4);
 assert.equal(D.describeExtras({routes:[route,route,route]},payload),null);
 assert.equal(D.railLabel(p),"Brookwood Station");
 const stationOnly=D.extraPayload(p,[]);
 assert.equal(stationOnly.destinations.length,0);
 assert.equal(D.describeExtras({routes:[route]},stationOnly)[0].miles,"7.6");
 assert.equal(D.extraPayload({...p,nearestRailStation:{id:"bad",name:"Wrong"}},[]),null);
 assert.equal(D.railLabel(pin),"Nearest Station");
});
test("next card retains its own dynamic station on promotion",async()=>{
 const {D,run}=setup(),calls=[];
 const a={...pin,nearestRailStation:{id:"9100WOKING",name:"Woking"}},b={...road,nearestRailStation:{id:"9100BRKWOOD",name:"Brookwood"}};
 const ui=D.createDeck((body,ctl)=>new Promise(done=>calls.push({body,ctl,done})),()=>{});
 const destinations=["GU21 1AA"];
 ui.show([a,b],destinations);run();
 assert.equal(calls[0].body.stationId,"9100WOKING");assert.equal(calls[1].body.stationId,"9100BRKWOOD");
 calls[1].done({routes:[route,{...route,distanceMeters:1609}]});await tick();
 ui.show([b],destinations);assert.equal(calls.length,2);
 assert.equal(ui.result(b,destinations)[1].miles,"1.0");
 assert.equal(ui.result(a,destinations),undefined);
});


test("older saved live listings and one-off results identify their rail station locally",()=>{
 const {D}=setup(true);
 const old={...pin,latitude:51.3038,longitude:-0.6357};
 assert.equal(D.railLabel(old),"Brookwood Station");
 const payload=D.extraPayload(old,["GU21 1AA","GU22 1AA","KT22 7TW"]);
 assert.equal(payload.stationId,"9100BRKWOOD");
 assert.equal(payload.destinations.length,3);
 assert.equal(D.describeExtras({routes:[route,route,route,route]},payload).length,4);
 assert.equal(Object.hasOwn(old,"nearestRailStation"),false);
 const another={...old,id:"another",latitude:51.3392,longitude:-.5055,nearestRailStation:null};
 assert.equal(D.railStation(another).id,"9100WBYFLET");
 // Coordinates are part of identity; do not retain the old station after a change.
 old.latitude=51.211905;old.longitude=-.792427;
 assert.equal(D.railLabel(old),"Farnham Station");
 assert.equal(D.railStation({address:"Example Road, Woking"}),null);
 assert.equal(D.railStation({latitude:0,longitude:0}),null);
 assert.equal(D.railStation({latitude:53.8,longitude:-1.5}),null);
});
test("fresh verified station metadata takes precedence over the offline lookup",()=>{
 const {D}=setup(true);
 const p={...pin,nearestRailStation:{id:"9100BRKWOOD",name:"Brookwood",source:"listing"}};
 assert.equal(D.railStation(p).id,"9100BRKWOOD");
 assert.equal(D.railLabel({...p,nearestRailStation:{id:"invalid",name:"Not a station"}}),"Woking Station");
});
test("two old cached homes retain their respective station routes when the next card is promoted",async()=>{
 const {D,run}=setup(true),calls=[];
 const a={...pin,latitude:51.318469,longitude:-.556960};
 const b={...pin,id:"b",latitude:51.303758,longitude:-.635748};
 const ui=D.createDeck((body,ctl)=>new Promise(done=>calls.push({body,ctl,done})),()=>{});
 const addresses=["GU21 1AA"];
 ui.show([a,b],addresses);run();
 assert.equal(calls[0].body.stationId,"9100WOKING");
 assert.equal(calls[1].body.stationId,"9100BRKWOOD");
 calls[1].done({routes:[route,{...route,distanceMeters:1609}]});await tick();
 ui.show([b],addresses);
 assert.equal(calls.length,2);
 assert.equal(ui.result(b,addresses)[1].miles,"1.0");
});
