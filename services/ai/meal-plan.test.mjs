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
