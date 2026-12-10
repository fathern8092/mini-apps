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

const run = (text, bold = false, italic = false) => ({ text, bold, italic });
const source = { ...recipe, ingredients: [{ title: "Sauce", items: ["200 g toamtoes (or tinned tomatoes)"] }],
  steps: [{ runs: [run("Chop the "), run("toamtoes", false, true), run(" finely. Reserve the juice.")] },
    { runs: [run("Simmer for 8–10 min, until glossy.")] }] };

test("all four shortcuts build a review proposal from the source and leave unrelated fields alone", async t => {
  let suggestion, expectedInput;
  t.mock.method(globalThis, "fetch", async (_url, options) => {
    const payload = JSON.parse(options.body);
    assert.match(payload.instructions, /Never summarise away details/);
    assert.deepEqual(JSON.parse(payload.input), expectedInput);
    return Response.json({ status: "completed", output: [{ content: [{ type: "output_text", text: JSON.stringify(suggestion) }] }] });
  });
  const instruction = "Keep the British spelling";
  const stepInput = { recipeName: source.title, instruction, steps: ["Chop the toamtoes finely. Reserve the juice.", "Simmer for 8–10 min, until glossy."] };
  const submit = async (action, output) => {
    suggestion = output;
    const response = await worker.fetch(request({ action, richSteps: true, instruction, recipe: source }), env);
    assert.equal(response.status, 200);
    return (await response.json()).proposal;
  };
  expectedInput = stepInput;
  const empty = Object.fromEntries(editFields.map(key => [key, null]));
  assert.deepEqual(await submit("titles", { titles: ["Chop tomatoes", "Simmer"] }), { ...empty, steps: source.steps.map((step, i) => ({
    runs: [run(i ? "Simmer:" : "Chop tomatoes:", true), run(" "), ...step.runs]
  })) });
  assert.deepEqual(await submit("combine", { joinToPrevious: [2] }), { ...empty, steps: [{ runs: [...source.steps[0].runs, run(" "), ...source.steps[1].runs] }] });
  assert.deepEqual(await submit("expand", { splits: [{ step: 1, startsWith: "Reserve the juice." }] }), { ...empty,
    steps: [{ runs: [...source.steps[0].runs.slice(0, 2), run(" finely. ")] }, { runs: [run("Reserve the juice.")] }, source.steps[1]] });
  expectedInput = { recipeName: source.title, instruction, lines: ["Sauce", source.ingredients[0].items[0], ...source.steps.flatMap(step => step.runs.map(r => r.text))] };
  assert.deepEqual(await submit("typos", { corrections: [
    { line: 2, before: "toamtoes", after: "tomatoes" }, { line: 4, before: "toamtoes", after: "tomatoes" }
  ] }), { ...empty, ingredients: [{ title: "Sauce", items: ["200 g tomatoes (or tinned tomatoes)"] }],
    steps: [{ runs: [run("Chop the "), run("tomatoes", false, true), run(" finely. Reserve the juice.")] }, source.steps[1]] });
  assert.deepEqual(await submit("typos", { corrections: [] }), empty);
});

test("shortcuts reject invalid references or attempts to rewrite a recipe", async () => {
  const { applyAction } = await import("./tasks/recipe-edit-actions.mjs");
  for (const [action, output] of [
    ["combine", { joinToPrevious: [1] }], ["combine", { joinToPrevious: [3] }],
    ["titles", { titles: ["Just one"] }], ["expand", { splits: [{ step: 1, startsWith: "Add salt" }] }],
    ["expand", { splits: [{ step: 1, startsWith: "amtoes" }] }],
    ["typos", { corrections: [{ line: 2, before: "200", after: "100" }] }],
    ["typos", { corrections: [{ line: 2, before: "toamtoes", after: "lentils" }] }],
    ["typos", { corrections: [{ line: 3, before: "ho", after: "cut" }] }],
    ["typos", { corrections: [{ line: 99, before: "finly", after: "finely" }] }]
  ]) assert.throws(() => applyAction(action, source, output), /original recipe/);
  const titled = { ...source, steps: [{ runs: [run("Chop:", true), run(" Finely dice the onion.")] }] };
  assert.equal(applyAction("titles", titled, { titles: ["Chop"] }).steps, null);
  const legacy = { ...source, steps: [{ runs: [run("Simmer", true), run("\nCover and cook for 10 minutes.")] }] };
  assert.deepEqual(applyAction("titles", legacy, { titles: ["Simmer"] }).steps, [{ runs: [run("Simmer:", true), ...legacy.steps[0].runs.slice(1)] }]);
  const bad = { richSteps: true, action: "rewrite", instruction: "Edit", recipe: source };
  assert.equal((await worker.fetch(request(bad), env)).status, 400);
});
