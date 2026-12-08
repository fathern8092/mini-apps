const test = require("node:test");
const assert = require("node:assert/strict");
const vm = require("node:vm");
const fs = require("node:fs");
const M = require("./meal-model.js");

function setup(reply) {
  const storage = new Map(), calls = [];
  const window = { MealModel:M, MiniAppsConnection:{
    read:()=>({}),
    request:async (_,options) => {
      calls.push(options.body);
      return { ok:true, json:async()=>reply(options.body) };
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
  assert.deepEqual([...calls.at(-2).lines],["changed"]);
});
test("unavailable or invalid matching offers a local plan, cancellation returns no late result", async()=>{
  const books=[recipe(1,"100g feta")];
  const {run}=setup(()=>({rows:[]}));
  assert.equal((await run(books,"half a block of feta")).basic,true);
  const controller=new AbortController();controller.abort();
  await assert.rejects(run(books,"feta",controller.signal));
});
