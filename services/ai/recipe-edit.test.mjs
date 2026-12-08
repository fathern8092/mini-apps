import test from "node:test";
import assert from "node:assert/strict";
import worker from "./worker.mjs";
import { editFields } from "../../shared/recipe-edit-format.mjs";
import { taskModels } from "./task-models.mjs";
const env = { OPENAI_API_KEY: "test-key", SCAN_TOKEN: "fixture-access-code-for-edit-test" };
const recipe = { title: "Beans", servings: "", totalTime: "", tags: [], ingredients: [{ title: "", items: ["200 g beans"] }],
  steps: [{ text: "Simmer\nCover and cook.", boldFirstLine: true }], notes: "" };
const request = body => new Request("https://test.invalid/recipes/edit", { method: "POST", headers: {
  "Content-Type": "application/json", Authorization: "Bearer " + env.SCAN_TOKEN }, body: JSON.stringify(body) });
test("only a valid prompt and recipe reach the edit task; incomplete or unsafe-shaped proposals never reach review", async t => {
  const body = { instruction: "Separate the two actions", recipe };
  const proposal = Object.fromEntries(editFields.map(key => [key, null]));
  proposal.steps = [{ text: "Cover the pan.", boldFirstLine: false }, { text: "Simmer.", boldFirstLine: false }];
  let result = proposal, status = "completed";
  const provider = t.mock.method(globalThis, "fetch", async (_url, options) => {
    const payload = JSON.parse(options.body);
    assert.deepEqual(JSON.parse(payload.input), body);
    assert.equal(payload.store, false); assert.equal(payload.tools, undefined);
    assert.equal(payload.model, taskModels["recipes.edit"].model);
    assert.equal(payload.text.format.name, "recipe_edits");
    return Response.json({ status, output: [{ content: [{ type: "output_text", text: JSON.stringify(result) }] }] });
  });
  for (const bad of [{ ...body, model: "other" }, { ...body, instruction: " " }, { ...body, recipe: { ...recipe, photo: {} } }])
    assert.equal((await worker.fetch(request(bad), env)).status, 400);
  assert.equal(provider.mock.callCount(), 0);
  assert.deepEqual(await (await worker.fetch(request(body), env)).json(), { proposal });
  for (result of [{}, { ...proposal, id: "other" }, { ...proposal, steps: [{ text: "Missing flag" }] }])
    assert.equal((await worker.fetch(request(body), env)).status, 502);
  result = proposal; status = "incomplete";
  assert.equal((await worker.fetch(request(body), env)).status, 502);
});

test("rich-step clients send and receive inline styles without altering the legacy contract", async t => {
  const runs = [{ text: "Cook ", bold: false, italic: false }, { text: "gently", bold: true, italic: true }];
  const body = { richSteps: true, instruction: "Emphasise gently", recipe: { ...recipe, steps: [{ runs }] } };
  const result = Object.fromEntries(editFields.map(key => [key, key === "steps" ? [{ runs }] : null]));
  t.mock.method(globalThis, "fetch", async (_url, options) => {
    const payload = JSON.parse(options.body);
    assert.deepEqual(JSON.parse(payload.input), body);
    assert.match(payload.instructions, /inline bold and italic/);
    return Response.json({ status: "completed", output: [{ content: [{ type: "output_text", text: JSON.stringify(result) }] }] });
  });
  assert.deepEqual(await (await worker.fetch(request(body), env)).json(), { proposal: result });
});
