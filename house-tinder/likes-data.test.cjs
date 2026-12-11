const test = require("node:test");
const assert = require("node:assert/strict");
const fs = require("node:fs");
const vm = require("node:vm");
const sandbox = {window:{}};
for (const file of ["core.js","likes-data.js"]) vm.runInNewContext(fs.readFileSync(__dirname+"/"+file,"utf8"), sandbox);
const {HouseTinderCore:C, HouseTinderLikesData:D} = sandbox.window;
const homes = [
  {id:"a",price:900000,sizeSqFt:1500,bedrooms:4,bathrooms:2,wokingStationMiles:0,address:"The Crescent, Weybridge, Surrey, KT13"},
  {id:"b",price:900000,sizeSqFt:1500,bedrooms:4,bathrooms:3,address:"Weybridge, Surrey, KT13"},
  {id:"c",price:1000000,sizeSqFt:2000,bedrooms:4,bathrooms:3,wokingStationMiles:6},
  {id:"d",bedrooms:null,bathrooms:5}
];
function saved() {
  const state = C.feed(C.empty(),homes,"snapshot");
  return {...state,decisions:homes.map((p,i)=>({id:p.id,property:p,choice:"like",at:"2026-01-0"+(i+1)+"T00:00:00Z",starred:i===0}))};
}
const rows = s => D.entries(s,new Set(["weybridge"]));
const ids = items => Array.from(items,item=>item.id);
test("both directions keep missing values last and ties in a stable save order",()=>{
  const entries = rows(saved());
  assert.deepEqual(ids(D.ordered(entries,"price",1)),["b","a","c","d"]);
  assert.deepEqual(ids(D.ordered(entries,"price",-1)),["c","b","a","d"]);
  assert.deepEqual(ids(D.ordered(entries,"recent",-1)),["d","c","b","a"]);
  assert.deepEqual(ids(D.ordered(entries,"listed",1)),["d","c","b","a"]);
  assert.equal(entries[0].address.street,"The Crescent");
  assert.equal(entries[0].address.area,"Weybridge");
  assert.equal(entries[1].address.area,"Weybridge");
});
test("Listed sorts by earliest evidence and only confirmed listings can be highlighted as fresh",()=>{
  const state=saved();
  state.decisions[0].property={...homes[0],firstListedDate:"2023-06-01",lastReducedDate:"2023-01-01"};
  state.decisions[1].property={...homes[1],firstListedDate:"2023-04-01"};
  state.decisions[2].property={...homes[2],firstListedDate:"2023-05-01",listingDateIsMinimum:true};
  const entries=rows(state);
  assert.deepEqual(ids(D.ordered(entries,"listed",-1)),["c","b","a","d"]);
  assert.deepEqual(ids(D.ordered(entries,"listed",1)),["a","b","c","d"]);
  assert.equal(entries[0].age.minimum,true);
  assert.equal(entries[1].age.minimum,false);
  assert.match(entries[2].age.compact,/\+ days ago$/);
  assert.equal(entries[2].age.fresh,false);
});
test("ties, partial data, all-equal values and bedroom tie-breaks",()=>{
  const entries = rows(saved()), win = D.winners(entries);
  assert.deepEqual([...win.price],["a","b"]);
  assert.deepEqual([...win.beds],["b","c"]);
  assert.deepEqual([...win.size],["c"]);
  assert.deepEqual([...win.value],["c"]);
  const equal = D.winners([entries[0],entries[1],entries[3]]);
  for (const key of ["price","size","value"]) assert.equal(equal[key].size,0);
  assert.equal(D.winners([entries[0]]).beds.size,0);
});
test("removal undo preserves the saved time and star and uses the latest listing",()=>{
  const state=saved(), removed=state.decisions[0], fresh={...homes[0],price:925000};
  const updated=C.feed(C.remove(state,"a"),[fresh],"latest");
  const restored=D.restoreDecision(updated,removed,0);
  assert.deepEqual(ids(restored.decisions),["a","b","c","d"]);
  assert.equal(restored.decisions[0].property.price,925000);
  assert.equal(restored.decisions[0].at,removed.at);
  assert.equal(rows(restored)[0].starred,true);
  assert.equal(D.restoreDecision(restored,removed,0),restored);
});

test("each drive independently ranks its valid distances with ties and unknowns last",()=>{
  const rows = [
    {id:"a",index:0,drive0:0,drive1:1200,drive2:null},
    {id:"b",index:1,drive0:200,drive1:null,drive2:500},
    {id:"c",index:2,drive0:200,drive1:900,drive2:500},
    {id:"d",index:3,drive0:null,drive1:900,drive2:500}
  ];
  const winners=D.winners(rows,["drive0","drive1","drive2"]);
  assert.deepEqual([...winners.drive0],["a"]);
  assert.deepEqual([...winners.drive1],["c","d"]);
  assert.equal(winners.drive2.size,0);
  assert.deepEqual(ids(D.ordered(rows,"drive1",1)),["d","c","a","b"]);
  assert.deepEqual(ids(D.ordered(rows,"drive0",-1)),["c","b","a","d"]);
});
