import test from "node:test";
import assert from "node:assert/strict";
import model from "./model.js";
import createSave from "./create-save.js";
import { saveReviewed, suggestEdits } from "./edit-ai.mjs";
import { editFields } from "../shared/recipe-edit-format.mjs";

const { storedPhoto } = createSave;
const base = model.normalizeRecipe({
  id: "tomato-soup", title: "Tomato soup", servings: "2–3", totalTime: "45 min", tags: ["Vegetarian"],
  photo: { src: "https://example.test/soup.jpg", alt: "Soup" }, cardColor: "coral",
  ingredients: [{ title: "", items: ["500 g tomatoes"] }], notes: "", steps: ["Simmer and blend."],
  createdAt: "2026-01-01", updatedAt: "2026-02-01"
});
const keep = Object.fromEntries(editFields.map(key => [key, null]));
const snapshot = (recipes, revision = 9) => ({ schemaVersion: 1, revision, recipes: recipes.map(model.forSharedApi) });
const deps = apiRequest => ({ model, apiRequest, acceptCatalogue() {}, storedPhoto: photo => storedPhoto(photo, "https://example.test") });

test("suggestions send the editable text and formatting flags, preserving the full original recipe", async () => {
  const signal = new AbortController().signal;
  const steps = [{ runs: [{ text: "Heat ", bold: false, italic: false }, { text: "gently.", bold: true, italic: true }] }, { runs: model.stepRuns("Blend until smooth.") }];
  const result = await suggestEdits(base, "  Break up the step.  ", signal, {
    async request(path, options) {
      assert.equal(path, "/recipes/edit");
      assert.equal(options.signal, signal);
      assert.equal(options.body.instruction, "Break up the step.");
      assert.deepEqual(Object.keys(options.body.recipe).sort(), [...editFields].sort());
      assert.equal(options.body.richSteps, true);
      assert.deepEqual(options.body.recipe.steps, [{ runs: model.stepRuns("Simmer and blend.") }]);
      return Response.json({ proposal: { ...keep, steps } });
    }
  }, model);
  assert.deepEqual(result, { ...base, steps: [steps[0], "Blend until smooth."] });
  assert.deepEqual(base.steps, ["Simmer and blend."]);
});

test("invalid responses and rejected instructions never become drafts", async () => {
  const call = result => ({ request: async () => Response.json(result) });
  await assert.rejects(suggestEdits(base, "Edit", null, call({ proposal: { notes: "" } }), model), /incomplete/);
  await assert.rejects(suggestEdits(base, "x".repeat(2001), null, { request: assert.fail }, model), /too long/);
  assert.deepEqual(await suggestEdits(base, "Check", null, call({ proposal: keep }), model), base);
});

test("only an unmodified standalone shortcut restricts the scope of the edit", async () => {
  const typo = "Correct clear spelling mistakes in ingredients and steps. Keep quantities and cooking details intact.";
  for (const instruction of [typo, typo + "\nGroup my ingredients by course.", "Fix typos in the notes too."]) {
    const connection = { async request(_path, { body }) {
      assert.equal(body.instruction, instruction);
      assert.equal(body.action, instruction === typo ? "typos" : undefined);
      return Response.json({ proposal: keep });
    } };
    await suggestEdits(base, instruction, null, connection, model);
  }
});

test("a selective save uses the fresh revision and preserves concurrent changes outside the selected fields", async () => {
  const latest = { ...base, notes: "Chill overnight.", cardColor: "yellow", excludeFromMealPlans: true };
  const changes = { steps: ["Simmer.", "Blend."] };
  let writes = 0;
  await saveReviewed(base, changes, deps(async (path, options) => {
    if (!options) return snapshot([latest]);
    assert.equal(path, "/api/recipes/import");
    const body = JSON.parse(options.body);
    assert.equal(body.baseRevision, 9);
    assert.deepEqual(body.recipes, [model.forSharedApi({ ...latest, ...changes })]);
    writes++;
    return snapshot([{ ...latest, ...changes }], 10);
  }));
  assert.equal(writes, 1);
});

test("a same-field change needs review, and a deleted recipe cannot be recreated", async () => {
  const changed = { ...base, notes: "Updated elsewhere." };
  const get = recipes => deps(async (_path, options) => { assert.equal(options, undefined); return snapshot(recipes); });
  assert.deepEqual(await saveReviewed(base, { notes: "My edits." }, get([changed])), { current: changed, conflicts: ["notes"] });
  await assert.rejects(saveReviewed(base, { notes: "My edits." }, get([])), /removed/);
  assert.equal(await saveReviewed(base, { notes: changed.notes }, get([changed])), undefined);
});

test("a revision race refreshes the comparison, while a lost acknowledgment checks an uploaded photo without resubmitting", async () => {
  const latest = { ...base, title: "New title" };
  const result = await saveReviewed(base, { title: "My title" }, deps(async (_path, options) => {
    if (!options) return snapshot([base]);
    throw Object.assign(new Error("conflict"), { status: 409, catalogue: snapshot([latest], 10) });
  }));
  assert.deepEqual(result, { current: latest, conflicts: ["title"] });
  const photo = { src: "data:image/png;base64,AQID", alt: "Fresh tomatoes" };
  const saved = { ...base, photo: await storedPhoto(photo, "https://example.test") };
  let reads = 0, writes = 0;
  await saveReviewed(base, { photo }, deps(async (_path, options) => {
    if (!options) return snapshot([reads++ ? saved : base]);
    writes++;
    throw new Error("Connection lost");
  }));
  assert.equal(writes, 1);
  assert.equal(reads, 2);
});
