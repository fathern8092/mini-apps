const test = require("node:test");
const assert = require("node:assert/strict");
const fs = require("node:fs");
const vm = require("node:vm");
const {setImmediate:tick} = require("node:timers/promises");

function setup() {
  const timers = new Map();
  const ctx = {window:{},AbortController,setTimeout:fn=>{timers.set(fn,fn);return fn;},clearTimeout:fn=>timers.delete(fn)};
  for (const file of ["core","station-drive"]) vm.runInNewContext(fs.readFileSync(__dirname+"/"+file+".js","utf8"),ctx);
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
