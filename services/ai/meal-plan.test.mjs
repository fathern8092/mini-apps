import test from "node:test";
import assert from "node:assert/strict";
import { interpretIngredients } from "./tasks/meal-plan.mjs";

test("meal interpretation keeps source identities and rejects omissions, repeated quotes and provider refusals", async () => {
  const env = { OPENAI_API_KEY: "mock" };
  const call = body => interpretIngredients(new Request("https://example.test/meal-plan/ingredients", {
    method: "POST", headers: { "Content-Type": "application/json" }, body: JSON.stringify(body)
  }), env);
  const recipe = { mode: "recipe", lines: ["100g feta", "1 onion"] };
  const row = { source: 0, name: "feta", quote: "", urgent: false, perishable: true, role: "regular" };
  let rows = [row, { ...row, source: 1, name: "onion" }];
  let refusal = false, providerStatus = 200;
  const original = globalThis.fetch;
  globalThis.fetch = async (_, options) => {
    const payload = JSON.parse(options.body);
    assert.equal(payload.store, false);
    assert.equal(payload.model, "gpt-6-luna");
    const input = JSON.parse(payload.input);
    const format = payload.text.format.schema;
    if (input.mode === "recipe") {
      assert.deepEqual(Object.keys(input.ingredients), ["i0","i1"]);
      assert.deepEqual(format.required,["i0","i1"]);
    }
    const result = input.mode === "pantry" ? { rows: rows.map(({source,...r})=>r) } :
      Object.fromEntries(rows.map(({source,quote,urgent,...product})=>["i"+source,product]));
    if (providerStatus !== 200) return new Response(null,{status:providerStatus});
    return Response.json({ status: "completed", output: [{ content: [refusal ? { type: "refusal" } :
      { type: "output_text", text: JSON.stringify(result) }] }] });
  };
  try {
    assert.deepEqual(await call(recipe), { rows });
    rows.pop();
    await assert.rejects(call(recipe), { status: 422 });
    const pantry = { mode: "pantry", lines: ["half a block of feta"] };
    rows = [{ ...row, quote: pantry.lines[0] }];
    assert.deepEqual(await call(pantry), { rows });
    rows.push({ ...rows[0] });
    await assert.rejects(call(pantry), { status: 422 });
    refusal = true;
    await assert.rejects(call(pantry), { status: 422 });
    refusal = false;
    for (const [upstream, status] of [[429,429],[504,504],[403,503],[500,502]]) {
      providerStatus = upstream;
      await assert.rejects(call(pantry), { status });
    }
    await assert.rejects(call({mode: "recipe", lines: Array(33).fill("feta")}), { status: 400 });
  } finally { globalThis.fetch = original; }
});

test("menu coverage submits all uses together and only accepts decisions tied to real stock and groceries", async () => {
  const env = { OPENAI_API_KEY: "mock" };
  const body = { mode: "coverage", pantry: [{ raw: "a bulb of garlic", name: "garlic" }],
    groceries: [{ lines: ["3 cloves garlic", "2–4 garlic cloves"], exact: null }, { lines: ["1 tbsp lime juice"], exact: null }] };
  const call = (data = body) => interpretIngredients(new Request("https://example.test/meal-plan/ingredients", {
    method: "POST", headers: { "Content-Type": "application/json" }, body: JSON.stringify(data)
  }), env);
  let matches = [{ row: 0, stock: [0], status: "covered" }], calls = 0;
  const original = globalThis.fetch;
  globalThis.fetch = async (_,options) => {
    const payload = JSON.parse(options.body);
    const sent = JSON.parse(payload.input);
    assert.equal(payload.store,false);
    assert.equal(payload.text.format.name,"menu_coverage");
    assert.deepEqual(sent.groceries[0].lines,body.groceries[0].lines);
    assert.equal(sent.pantry[0].raw,body.pantry[0].raw);
    calls++;
    return Response.json({status:"completed",output:[{content:[{type:"output_text",text:JSON.stringify({matches})}]}]});
  };
  try {
    assert.deepEqual(await call(),{matches});
    for (const invalid of [[{row:4,stock:[0],status:"check"}],[{row:0,stock:[],status:"covered"}],
      [{row:1,stock:[1],status:"covered"}],[...matches,...matches],[{row:0,stock:[0],status:"buy"}]]) {
      matches = invalid;
      await assert.rejects(call(),{status:422});
    }
    const before = calls;
    await assert.rejects(call({...body,pantry:[]}),{status:400});
    assert.equal(calls,before);
  } finally { globalThis.fetch = original; }
});

test("staple matching requires a decision tied to each recipe line and a real saved staple", async t => {
  const input = {mode:"staples",lines:["400 g tinned chopped tomatoes","1 fresh tomato"],staples:["chopped tomatoes"]};
  const call = body => interpretIngredients(new Request("https://example.test/meal-plan/ingredients", {
    method:"POST",headers:{"Content-Type":"application/json"},body:JSON.stringify(body)
  }),{OPENAI_API_KEY:"mock"});
  let reply = {i0:0,i1:-1};
  const provider = t.mock.method(globalThis,"fetch",async (_,options) => {
    const payload = JSON.parse(options.body);
    assert.equal(payload.model,"gpt-6-luna");
    assert.equal(payload.store,false);
    assert.deepEqual(JSON.parse(payload.input),{staples:input.staples,ingredients:{i0:input.lines[0],i1:input.lines[1]}});
    assert.deepEqual(payload.text.format.schema.$defs.staple.enum,[-1,0]);
    return Response.json({status:"completed",output:[{content:[{type:"output_text",text:JSON.stringify(reply)}]}]});
  });
  assert.deepEqual(await call(input),{matches:[0,-1]});
  for (reply of [{i0:0},{i0:0,i1:1},{i0:"chopped tomatoes",i1:-1},{i0:0,i1:-1,i2:0}]) {
    await assert.rejects(call(input),{status:422});
  }
  const before = provider.mock.callCount();
  for (const bad of [{lines:[]},{staples:[]},{staples:Array(81).fill("salt")},{lines:Array(49).fill("salt")}]) {
    await assert.rejects(call({...input,...bad}),{status:400});
  }
  assert.equal(provider.mock.callCount(),before);
});
