const test = require("node:test");
const assert = require("node:assert/strict");
const vm = require("node:vm");
const fs = require("node:fs");
const M = require("./meal-model.js");

function setup(reply, connected = true) {
  const storage = new Map(), calls = [];
  const window = { MealModel:M, MiniAppsConnection:{
    read:()=>connected ? {} : null,
    request:async (_,options) => {
      calls.push(options.body);
      const result = await reply(options.body);
      return result instanceof Response ? result : { ok:true, json:async()=>result };
    }
  }};
  vm.runInNewContext(fs.readFileSync(require.resolve("./meal-ai.js"),"utf8"),{window,localStorage:{
    getItem:key=>storage.get(key),setItem:(key,v)=>storage.set(key,v)
  }});
  return { run:(book,text,signal=new AbortController().signal)=>window.MealAI.interpret(book,text,signal,()=>{}),storage,calls };
}
const row = (source,name,quote="")=>({source,name,quote,role:"regular",urgent:false,perishable:true});
const recipe = (id,line)=>({id:String(id),title:"Dinner "+id,ingredients:[{items:[line]}]});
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
