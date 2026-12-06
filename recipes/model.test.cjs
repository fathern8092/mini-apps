"use strict";

const test = require("node:test");
const assert = require("node:assert/strict");
const fs = require("node:fs");
const vm = require("node:vm");
const model = require("./model.js");

const recipe = {
  id: "aubergine-flatbreads",
  title: "Aubergine, chickpea & feta flatbreads",
  servings: "2–3",
  tags: ["Vegetarian"],
  photo: null,
  ingredients: [{ title: "To roast", items: ["2 aubergines", "1–1½ tbsp pomegranate molasses"] }],
  steps: ["Heat the oven to 210°C fan / 230°C conventional.", "Roast for 25–30 minutes."],
  notes: "Use a little restraint with the drizzle.",
  updatedAt: "2026-12-06"
};
const catalogue = { schemaVersion: 1, recipes: [recipe] };
const now = "2026-12-06T12:00:00.000Z";
const clone = value => JSON.parse(JSON.stringify(value));

test("recipe normalization preserves ranges, quantities and temperatures", () => {
  const incoming = clone(catalogue);
  incoming.recipes[0].title = "  " + recipe.title + "  ";
  incoming.recipes[0].ingredients[0].items.push("   ");
  const result = model.normalizeCatalogue(incoming);
  assert.deepEqual(result, catalogue);
  assert.equal(result.recipes[0].servings, "2–3");
  assert.equal(result.recipes[0].ingredients[0].items[1], "1–1½ tbsp pomegranate molasses");
  assert.equal(incoming.recipes[0].ingredients[0].items.length, 3, "input remains untouched");
});

test("local ingredient edits survive shared updates while unedited sections receive updates", () => {
  const original = model.emptyState();
  const editedIngredients = [{ title: "To roast", items: ["3 aubergines", "1 tbsp pomegranate molasses"] }];
  const saved = model.updateSection(catalogue, original, recipe.id, "ingredients", editedIngredients, now);
  assert.equal(Object.keys(original.overrides).length, 0);
  const updated = clone(catalogue);
  updated.recipes[0].notes = "Updated family tip.";
  let merged = model.mergeRecipes(updated, saved)[0];
  assert.deepEqual(merged.ingredients, editedIngredients);
  assert.equal(merged.notes, "Updated family tip.");
  assert.equal(model.sectionConflict(updated.recipes[0], saved, recipe.id, "ingredients"), false);

  updated.recipes[0].ingredients[0].items[0] = "4 aubergines";
  assert.equal(model.sectionConflict(updated.recipes[0], saved, recipe.id, "ingredients"), true);
  merged = model.mergeRecipes(updated, saved)[0];
  assert.deepEqual(merged.ingredients, editedIngredients, "a changed original never silently replaces local edits");
  const reset = model.resetSection(saved, recipe.id, "ingredients");
  assert.equal(model.mergeRecipes(updated, reset)[0].ingredients[0].items[0], "4 aubergines");
  assert.deepEqual(model.mergeRecipes(updated, saved)[0].ingredients, editedIngredients, "reset is staged, not mutating");
});

test("returning a section to the current original removes only that override", () => {
  let saved = model.updateSection(catalogue, model.emptyState(), recipe.id, "notes", "Family note", now);
  saved = model.updateSection(catalogue, saved, recipe.id, "steps", ["Do it differently."], now);
  const reset = model.updateSection(catalogue, saved, recipe.id, "notes", recipe.notes, now);
  assert.equal(Object.hasOwn(reset.overrides[recipe.id], "notes"), false);
  assert.deepEqual(model.mergeRecipes(catalogue, reset)[0].steps, ["Do it differently."]);
  assert.equal(model.mergeRecipes(catalogue, saved)[0].notes, "Family note");
});

test("shared changes that match a local edit are not reported as conflicts", () => {
  const saved = model.updateSection(catalogue, model.emptyState(), recipe.id, "notes", "Agreed family tip", now);
  const updated = clone(catalogue);
  updated.recipes[0].notes = "Agreed family tip";
  assert.equal(model.sectionConflict(updated.recipes[0], saved, recipe.id, "notes"), false);
});

test("export/import moves edits and new recipes without dropping unrelated favourites", () => {
  const second = { ...clone(recipe), id: "lemon-flatbreads", title: "Lemon flatbreads" };
  let firstPhone = model.updateSection(catalogue, model.emptyState(), recipe.id, "notes", "", now);
  firstPhone = model.importRecipes(catalogue, firstPhone, { schemaVersion: 1, recipes: [second] }, now);
  firstPhone = model.updateSection(catalogue, firstPhone, second.id, "notes", "New local note", now);
  const exported = { schemaVersion: 1, recipes: model.mergeRecipes(catalogue, firstPhone) };
  const third = { ...clone(recipe), id: "roasted-tomatoes", title: "Roasted tomatoes" };
  let secondPhone = model.importRecipes(catalogue, model.emptyState(), { schemaVersion: 1, recipes: [third] }, now);
  secondPhone = model.importRecipes(catalogue, secondPhone, exported, now);
  const restored = model.mergeRecipes(catalogue, secondPhone);
  assert.equal(restored.length, 3);
  assert.equal(restored.find(item => item.id === recipe.id).notes, "", "explicitly empty notes remain empty");
  assert.equal(restored.find(item => item.id === second.id).notes, "New local note");
  assert.equal(restored.find(item => item.id === third.id).title, third.title);
});

test("a failed save can keep the last good state, then accept a later retry", () => {
  let committed = model.updateSection(catalogue, model.emptyState(), recipe.id, "notes", "Last good note", now);
  const lastGood = JSON.stringify(committed);
  const candidate = model.updateSection(catalogue, committed, recipe.id, "notes", "New note", now);
  const failingStorage = { setItem() { throw new Error("Quota exceeded"); } };
  assert.throws(() => {
    failingStorage.setItem("family-table.edits.v1", JSON.stringify(candidate));
    committed = candidate;
  }, /Quota/);
  assert.equal(JSON.stringify(committed), lastGood);
  assert.equal(model.mergeRecipes(catalogue, committed)[0].notes, "Last good note");
  const recoveredStorage = new Map();
  recoveredStorage.set("family-table.edits.v1", JSON.stringify(candidate));
  committed = model.normalizeState(JSON.parse(recoveredStorage.get("family-table.edits.v1")));
  assert.equal(model.mergeRecipes(catalogue, committed)[0].notes, "New note");
});

test("invalid imports and saved state fail before modifying previous edits", () => {
  const saved = model.updateSection(catalogue, model.emptyState(), recipe.id, "notes", "Keep this", now);
  const before = JSON.stringify(saved);
  for (const invalid of [
    { schemaVersion: 2, recipes: [recipe] },
    { schemaVersion: 1, recipes: [recipe, recipe] },
    { schemaVersion: 1, recipes: [{ ...recipe, steps: [] }] },
    { schemaVersion: 1, recipes: [{ ...recipe, ingredients: [{ title: "Empty", items: [] }] }] },
    { schemaVersion: 1, recipes: [{ ...recipe, id: "constructor" }] },
    { schemaVersion: 1, recipes: [{ ...recipe, photo: { src: "javascript:alert(1)", alt: "" } }] }
  ]) {
    assert.throws(() => model.importRecipes(catalogue, saved, invalid, now));
    assert.equal(JSON.stringify(saved), before);
  }
  assert.throws(() => model.normalizeState({ schemaVersion: 99, overrides: {} }));
  assert.throws(() => model.normalizeState(JSON.parse('{"schemaVersion":1,"overrides":{"__proto__":{}}}')));
  for (const missing of ["value", "base"]) {
    const corrupted = clone(saved);
    delete corrupted.overrides[recipe.id].notes[missing];
    assert.throws(() => model.normalizeState(corrupted), /missing/, "a damaged note must not silently become empty");
  }
  assert.equal({}.polluted, undefined);
});

test("photo fields accept local, secure remote and uploaded images and reject executable formats", () => {
  for (const src of ["./photos/flatbread.webp", "photos/family dinner.jpg", "https://example.com/food.jpg", "data:image/png;base64,aGVsbG8="]) {
    assert.equal(model.normalizeRecipe({ ...recipe, photo: { src, alt: "Dinner" } }).photo.src, src);
  }
  for (const src of ["//example.com/food.png", "http://example.com/food.jpg", "data:image/svg+xml;base64,aGVsbG8=", "javascript:alert(1)", "https://name:password@example.com/photo.jpg", "\\\\example.com/image.jpg"]) {
    assert.throws(() => model.normalizeRecipe({ ...recipe, photo: { src, alt: "" } }));
  }
});

test("search finds title, ingredients, notes and tags with accent-insensitive words", () => {
  const recipes = [{ ...recipe, title: "Crème fraîche flatbreads", notes: "Children’s favourite" }];
  assert.equal(model.filterRecipes(recipes, "creme pomegranate").length, 1);
  assert.equal(model.filterRecipes(recipes, "vegetarian aubergines").length, 1);
  assert.equal(model.filterRecipes(recipes, "favourite").length, 1);
  assert.equal(model.filterRecipes(recipes, "chocolate").length, 0);
  assert.equal(model.filterRecipes(recipes, "  ").length, 1);
});

test("the same validator loads without a document in a service worker context", () => {
  const worker = vm.createContext({ URL });
  vm.runInContext(fs.readFileSync(require.resolve("./model.js"), "utf8"), worker);
  assert.equal(worker.RecipeModel.normalizeCatalogue(catalogue).recipes.length, 1);
  assert.throws(() => worker.RecipeModel.normalizeCatalogue({ schemaVersion: 3, recipes: [] }));
});
