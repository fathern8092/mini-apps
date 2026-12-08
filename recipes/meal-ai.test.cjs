const test = require("node:test");
const assert = require("node:assert/strict");
const vm = require("node:vm");
const fs = require("node:fs");
const M = require("./meal-model.js");

function setup(reply, connected = true, check) {
  const storage = new Map(), calls = [];
  const window = { MealModel:M, MiniAppsConnection:{
    read:()=>connected ? {} : null, check,
    request:async (_,options) => {
      calls.push(options.body);
      const result = await reply(options.body);
      return result instanceof Response ? result : { ok:true, json:async()=>result };
    }
  }};
  vm.runInNewContext(fs.readFileSync(require.resolve("./meal-ai.js"),"utf8"),{window,localStorage:{
    getItem:key=>storage.get(key),setItem:(key,v)=>storage.set(key,v)
  }});
  return { run:(book,text,signal=new AbortController().signal,issue,staples)=>window.MealAI.interpret(book,text,signal,()=>{},issue,staples),
    matchStaples:(lines,staples,connection={},signal=new AbortController().signal)=>window.MealAI.matchStaples(lines,staples,connection,signal),
    checkConnection:signal=>window.MealAI.checkConnection({},signal),
    assess:(rows,pantry)=>window.MealAI.assess(rows,pantry,new AbortController().signal),storage,calls };
}
const row = (source,name,quote="")=>({source,name,quote,role:"regular",urgent:false,perishable:true});
const recipe = (id,line)=>({id:String(id),title:"Dinner "+id,ingredients:[{items:[line]}]});
test("entry checks the saved connection and skips model calls after a failed check",async()=>{
  const signal=new AbortController().signal;
  for (const [reply,issue] of [[{ready:true},""],[{capabilities:["recipes.meal-plan"]},""],[{capabilities:["recipes.parse"]},"update"]]) {
    const app=setup(undefined,true,async()=>reply);
    assert.equal(await app.checkConnection(signal),issue);
    assert.deepEqual(app.calls,[]);
  }
  const rejected=setup(undefined,true,async()=>{ throw Object.assign(new Error(),{code:"AI_CONNECTION"}); });
  const issue=await rejected.checkConnection(signal);
  assert.equal(issue,"connection");
  const result=await rejected.run([recipe(1,"2 eggs")],"2 eggs",signal,issue);
  assert.equal(result.settings,true); assert.equal(result.basic,true);
  assert.deepEqual(rejected.calls,[]);
});
test("100-recipe interpretation is bounded, reused by exact source, and pantry input never enters storage",async()=>{
  const books=Array.from({length:100},(_,i)=>recipe(i,i+" g sample"));
  const note="my last bag of mushrooms";
  const {run,calls,storage}=setup(({mode,lines})=>({rows:mode==="pantry"?[row(0,"mushroom",lines[0])]:lines.map((_,i)=>row(i,"sample"))}));
  const result=await run(books,note);
  assert.equal(result.book.length,100);assert.equal(result.basic,false);assert.equal(result.pantry[0].raw,note);
  assert.deepEqual(calls.filter(c=>c.mode==="recipe").map(c=>c.lines.length),[32,32,32,4]);
  assert(!JSON.stringify([...storage]).includes(note));
  await run([...books.slice(0,99),recipe(99,"changed")],"a carrot");
  assert.equal(calls.filter(c=>c.mode==="recipe").length,5);
  assert.deepEqual([...calls.at(-1).lines],["changed"]);
});

test("an invalid cookbook batch preserves the AI pantry, other batches and their cache", async () => {
  const books = Array.from({ length: 70 }, (_, i) => recipe(i, i + " g sample"));
  let fail = true;
  const { run, calls } = setup(({ mode, lines }) => {
    if (mode === "pantry") return { rows: [row(0, "coriander", lines[0])] };
    if (fail && lines[0] === "32 g sample") return new Response(null, { status: 422 });
    return { rows: lines.map((_, i) => row(i, "sample")) };
  });
  const partial = await run(books, "cilantro");
  assert.equal(calls[0].mode, "pantry");
  assert.equal(partial.pantry[0].name, "coriander");
  assert.equal(partial.basic, false);
  assert.match(partial.message, /AI matched your pantry.*reply could not be matched/);
  assert.equal(calls.length, 4);

  fail = false;
  calls.length = 0;
  const complete = await run(books, "cilantro");
  assert.equal(complete.message, "");
  assert.equal(calls.length, 2);
  assert.equal(calls[1].lines[0], "32 g sample");
  assert.equal(calls[1].lines.length, 32);
});

test("a rate limit on the cookbook keeps the pantry and stops subsequent batches", async () => {
  const books = Array.from({ length: 100 }, (_, i) => recipe(i, i + " g sample"));
  const { run, calls } = setup(({ mode }) => mode === "pantry" ?
    { rows: [row(0, "coriander", "cilantro")] } : new Response(null, { status: 429 }));
  const result = await run(books, "cilantro");
  assert.equal(result.pantry[0].name, "coriander");
  assert.match(result.message, /usage or request limit/);
  assert.equal(calls.length, 3);
});

test("pantry fallback explains the failure and offers settings only for a connection issue", async () => {
  const books = [recipe(1, "1 onion")];
  for (const [reply, cause, settings] of [
    [401, /rejected this browser/, true],
    [404, /needs updating/, false],
    [422, /reply could not be matched/, false],
    [429, /usage or request limit/, false],
    [504, /timed out/, false],
    ["AI_NETWORK", /could not be reached/, false],
    ["AI_TIMEOUT", /timed out/, false]
  ]) {
    const { run, calls } = setup(() => {
      if (typeof reply === "string") throw Object.assign(new Error(), { code: reply });
      return new Response(null, { status: reply });
    });
    const result = await run(books, "1 onion");
    assert.equal(result.basic, true);
    assert.equal(result.pantry[0].raw, "1 onion");
    assert.match(result.message, cause);
    assert.equal(result.settings, settings);
    assert.deepEqual(calls.map(call => call.mode), ["pantry"]);
  }
  const offline = setup(undefined, false);
  const result = await offline.run(books, "1 onion");
  assert.match(result.message, /no saved Mini Apps AI connection/);
  assert.equal(result.settings, true);
  assert.equal(offline.calls.length, 0);
});
test("unavailable or invalid matching offers a local plan, cancellation returns no late result", async()=>{
  const books=[recipe(1,"100g feta")];
  const {run}=setup(()=>({rows:[]}));
  assert.equal((await run(books,"half a block of feta")).basic,true);
  const controller=new AbortController();controller.abort();
  await assert.rejects(run(books,"feta",controller.signal));
});

test("AI can clear household surpluses while exact shortfalls, uncertain groceries and sources survive", async () => {
  const needs = ["1 onion","400 g tinned chickpeas","3 tbsp Greek yoghurt","5–7 cloves garlic",
    "100–150 g feta","1 lb mushrooms","3 aubergines","4 flatbreads or pittas","1 tsp olive oil"];
  const foods = [["a couple of onions","onion"],["2 tins of chickpeas","tinned chickpea"],
    ["half a tub of Greek yoghurt","Greek yoghurt"],["a bulb of garlic","garlic"],["half a block of feta","feta"],
    ["a big punnet of mushrooms","mushroom"],["2 aubergines","aubergine"]];
  const pantry = foods.map(([raw,name])=>M.ingredient(raw,{name}));
  const menu = M.catalogue([{ id:"menu",title:"Dinner",ingredients:[{items:needs}] }],undefined,["olive oil"]);
  const rows = M.decisions(menu,pantry);
  const { assess,storage } = setup(body => {
    assert.equal(body.mode,"coverage");
    assert.equal(body.groceries.length,8);
    assert.equal(body.groceries[6].exact,"buy");
    assert.equal(body.groceries[7].lines[0],"4 flatbreads or pittas");
    const matches = foods.map((_,i) => ({row:i,stock:[i],status:i === 4 || i === 5 ? "check" : "covered"}));
    return {matches};
  });
  const reviewed = await assess(rows,pantry);
  assert.deepEqual(Array.from(reviewed,r=>r.status),["covered","covered","covered","covered","check","check","buy","buy","staple"]);
  assert.equal(reviewed[6].text,"1 aubergine");
  assert.equal(reviewed[5].text,"1 lb mushrooms");
  assert.equal(reviewed[4].pantryNote,"half a block of feta");
  assert.equal(reviewed[7].sources[0].originalText,needs[7]);
  assert.equal(storage.size,0);
});

test("coverage cannot spend exhausted stock twice, promote known weight conflicts or erase a bottled/whole distinction", async () => {
  const raw = ["1 aubergine","aubergine, optional","400 g tinned chickpeas, drained","Lemon wedges"];
  const menu = M.catalogue([{id:"d",title:"D",ingredients:[{items:raw}]}]);
  const pantry = M.localPantry("1 aubergine, 1 × 400 g tin chickpeas, bottled lemon juice");
  const rows = M.decisions(menu,pantry);
  const {assess} = setup(() => ({matches:rows.map((r,i) => ({row:i,stock:[r.sources[0].raw.includes("chickpeas") ? 1 :
    r.sources[0].raw.includes("Lemon") ? 2 : 0],status:"covered"}))}));
  const results = await assess(rows,pantry);
  assert.equal(results.find(r => r.sources[0].optional).status,"check");
  assert.equal(results.find(r => r.sources[0].raw.includes("chickpeas")).status,"check");
  assert.equal(results.find(r => r.sources[0].raw.includes("Lemon")).status,"buy");
});

test("personal staples survive both basic matching and AI catalogue interpretation", async () => {
  const dishes = [recipe(1,"1 tbsp olive oil"),recipe(2,"2 tbsp sesame oil")];
  for (const connected of [false,true]) {
    const app = setup(({mode,lines}) => mode === "staples" ? {matches:lines.map(() => -1)} : ({rows:mode === "pantry" ? [row(0,"rice",lines[0])] :
      lines.map((line,i) => row(i,line.includes("olive") ? "olive oil" : "sesame oil"))}),connected);
    const result = await app.run(dishes,"rice",undefined,undefined,["olive oil"]);
    assert.equal(result.basic,!connected);
    assert.deepEqual(M.decisions(result.book,result.pantry).map(item => item.status),["staple","buy"]);
  }
});

test("semantic staples count before ranking, carry through checks and shopping, and reuse the exact wording offline", async () => {
  const S = require("./shopping.js");
  const lines = ["400 g tinned chopped tomatoes","2 tomatoes","100 g tomato purée","1 tbsp olive oil"];
  const dish = {id:"pasta",title:"Pasta",ingredients:[{items:lines}]};
  const staples = ["chopped tomatoes","olive oil"];
  const app = setup(({mode,lines:input,staples:names}) => {
    if (mode === "staples") {
      assert.deepEqual([...input],lines.slice(0,3));
      return {matches:[names.indexOf("chopped tomatoes"),-1,-1]};
    }
    return {rows:mode === "recipe" ? input.map((s,i) => row(i,s)) : [row(0,"rice",input[0])]};
  });
  const result = await app.run([dish],"rice",undefined,"",staples);
  assert.equal(result.message,"");
  assert.equal(M.recipeMatch(result.book[0],result.pantry).percent,50);
  const rows = M.decisions(result.book,result.pantry);
  assert.deepEqual(rows.filter(r => r.status === "staple").map(r => r.text),staples);
  assert.equal(rows[0].sources[0].originalText,lines[0]);
  const { aliases } = await app.matchStaples(lines.slice(0,3),staples,null);
  assert.deepEqual(S.prepareForShopping([dish],staples,aliases).sources.map(s => s.text),lines.slice(1,3));
  await app.matchStaples(lines.slice(0,3),[...staples].reverse());
  assert.equal(app.calls.filter(c => c.mode === "staples").length,1);
  assert.equal((await app.matchStaples([lines[0]],["olive oil"],null)).aliases.size,0);
});

test("invalid, failed and cancelled staple decisions cannot hide a grocery or poison its cache",async () => {
  const line = "1 jar passata", staples = ["strained tomatoes"];
  for (const reply of [{matches:[3]},{matches:[]},new Response(null,{status:429})]) {
    const app = setup(() => reply);
    const result = await app.matchStaples([line],staples);
    assert.ok(result.issue);
    assert.equal(result.aliases.size,0);
    assert.equal(app.storage.size,0);
  }
  const controller = new AbortController();
  const app = setup(() => {controller.abort();return {matches:[0]};});
  await assert.rejects(app.matchStaples([line],staples,{},controller.signal));
  assert.equal(app.storage.size,0);
  const conflict = setup(() => ({matches:[0]}));
  const result = await conflict.matchStaples(["400 g canned beans"],["fresh beans"]);
  assert.equal(result.aliases.get("400 g canned beans"),null);
});

test("large staple lists check later candidates and retry only unfinished lines after a failed batch", async () => {
  const names = Array.from({length:81},(_,i) => "staple " + String(i).padStart(2,"0"));
  const lines = Array.from({length:50},(_,i) => "recipe ingredient " + i);
  let fail = true;
  const app = setup(({lines:batch,staples}) => {
    if (fail && batch.includes(lines[49])) return new Response(null,{status:429});
    return {matches:batch.map(() => staples.indexOf(names[80]))};
  });
  const first = await app.matchStaples(lines,names);
  assert.equal(first.issue,"busy");
  assert.equal(first.aliases.size,48);
  assert.equal(first.aliases.get(lines[0]),names[80]);
  fail = false;
  app.calls.length = 0;
  const second = await app.matchStaples(lines,names);
  assert.equal(second.aliases.size,50);
  assert.equal(second.aliases.get(lines[49]),names[80]);
  assert.deepEqual(app.calls.map(c => [...c.lines]),[lines.slice(48),lines.slice(48)]);
});
