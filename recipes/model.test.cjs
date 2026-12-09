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
const clone = value => JSON.parse(JSON.stringify(value));

test("optional first-line bold survives shared saves, search and portable exports", () => {
  const titled = { text: "Make the dressing\nWhisk in the lemon juice.", boldFirstLine: true };
  const literal = "\u2063\u2060Keep these literal characters.";
  const steps = [titled, "**Serve**\nGarnish to taste.", literal];
  const saved = model.forSharedApi({ ...recipe, steps });
  assert.ok(saved.steps.every(step => typeof step === "string"));
  assert.equal(saved.steps[1], steps[1]);
  const online = model.normalizeCatalogue({ ...catalogue, recipes: [saved] }, { shared: true });
  assert.deepEqual(online.recipes[0].steps, steps);
  assert.deepEqual(model.normalizeCatalogue(clone(online)), online);
  assert.equal(model.filterRecipes(online.recipes, "dressing lemon").length, 1);
  assert.deepEqual(model.normalizeSection("steps", [{ text: "Plain", boldFirstLine: false }, { text: " ", boldFirstLine: true }]), ["Plain"]);
});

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

test("the validator loads without a document or browser storage", () => {
  const worker = vm.createContext({ URL, TextEncoder });
  vm.runInContext(fs.readFileSync(require.resolve("./model.js"), "utf8"), worker);
  assert.equal(worker.RecipeModel.normalizeCatalogue(catalogue).recipes.length, 1);
  assert.throws(() => worker.RecipeModel.normalizeCatalogue({ schemaVersion: 3, recipes: [] }));
  assert.deepEqual(Object.keys(model).sort(), ["CARD_COLORS", "deletionRecord", "filterRecipes", "forSharedApi", "getSection", "normalizeCatalogue", "normalizeRecipe", "normalizeSection", "recordCookDay", "removeCookDay", "servingLabel", "servingRange", "sharedSection", "sortRecipes", "stepRuns", "tagName", "timeMinutes"]);
});

test("home sort handles equal dates, offsets and undated recipes independently of edit time", () => {
  const source = [
    { id: "o", title: "Olives", createdAt: "2026-01-03T00:00:00+02:00" },
    { id: "p", title: "Pasta", updatedAt: "2099-01-01" },
    { id: "s", title: "Soup", createdAt: "2026-01-02T22:00:00Z" },
    { id: "a", title: "Avocado", updatedAt: "2001-01-01" },
    { id: "b", title: "Beans", createdAt: "2026-01-02T23:00:00Z" }
  ];
  const ids = list => list.map(item => item.id).join("");
  assert.equal(ids(model.sortRecipes(source)), "abops");
  assert.equal(ids(model.sortRecipes(source, "name-desc")), "spoba");
  assert.equal(ids(model.sortRecipes(source, "newest")), "bosap");
  assert.equal(ids(model.sortRecipes(source, "oldest")), "osbap");
  assert.equal(ids(source), "opsab");
});

test("date added survives shared storage alongside time and literal tags, with no date inferred for older recipes", () => {
  const createdAt = "2026-01-03T10:20:30.000Z";
  const timed = model.normalizeRecipe({ ...recipe, createdAt, totalTime: "45 min", tags: ["Lunch", "📅 Added: 2001-01-01", "⏱ Tag: Mine"] });
  const read = item => model.normalizeCatalogue({ schemaVersion: 1, recipes: [item] }, { shared: true }).recipes[0];
  assert.deepEqual(read(model.forSharedApi(timed)), timed);
  const full = { ...timed, tags: Array.from({ length: 999 }, (_, i) => "Family · " + i) };
  assert.deepEqual(read(model.forSharedApi(full)), full);
  assert.deepEqual(read(recipe), recipe);
  assert.deepEqual(read({ ...recipe, tags: ["📅 Added: a family favourite"] }).tags, ["📅 Added: a family favourite"]);
  assert.throws(() => model.normalizeRecipe({ ...recipe, createdAt: "yesterday" }), /Date added/);
});

test("optional total time survives shared storage and portable imports independently of ordinary tags", () => {
  const tags = ["Weeknight", "30 minutes", "⏱ Total time: Slow", "⏱ Tag: Family"];
  const timed = model.normalizeRecipe({ ...recipe, tags, totalTime: "  1–1½ hours  " });
  assert.equal(timed.totalTime, "1–1½ hours");
  const stored = model.forSharedApi(timed);
  stored.tags.push("Added on an older client");
  const online = model.normalizeCatalogue({ schemaVersion: 1, recipes: [stored] }, { shared: true });
  assert.deepEqual(online.recipes[0], { ...timed, tags: [...tags, "Added on an older client"] });
  assert.deepEqual(model.normalizeCatalogue(JSON.parse(JSON.stringify(online))), online);
  assert.equal(model.filterRecipes(online.recipes, "1½ hours").length, 1);
  const cleared = model.normalizeRecipe({ ...timed, totalTime: " " });
  assert.equal(Object.hasOwn(cleared, "totalTime"), false);
  assert.deepEqual(model.normalizeCatalogue({ schemaVersion: 1, recipes: [model.forSharedApi(cleared)] }, { shared: true }).recipes[0], cleared);
  for (const totalTime of [3, "x".repeat(101), "40\nminutes"]) {
    assert.throws(() => model.normalizeRecipe({ ...recipe, totalTime }), /Total time|total time/);
  }
});

test("meal plan exclusion survives shared saves and exports without changing visible tags", () => {
  const read = stored => model.normalizeCatalogue({ schemaVersion: 1, recipes: [stored] }, { shared: true }).recipes[0];
  const tags = Array.from({ length: 999 }, (_, i) => "Family · " + i);
  tags[0] = "\u2063kins-cookbook/meal-plans: excluded";
  const special = model.normalizeRecipe({ ...recipe, tags, createdAt: "2026-12-06", cardColor: "yellow",
    totalTime: "45 min", excludeFromMealPlans: true });
  const stored = model.forSharedApi(special);
  assert.equal(stored.tags.length, 1000);
  assert.deepEqual(read(stored), special);
  assert.deepEqual(model.normalizeRecipe(clone(special)), special);
  const included = model.normalizeRecipe({ ...special, excludeFromMealPlans: false });
  assert.equal(Object.hasOwn(included, "excludeFromMealPlans"), false);
  assert.deepEqual(read(model.forSharedApi(included)), included);
  assert.deepEqual(read(recipe), recipe);
  assert.throws(() => model.normalizeRecipe({ ...recipe, excludeFromMealPlans: "false" }), /true or false/);
});

test("card colours are optional and round-trip with dates, durations and literal tags", () => {
  const read = value => model.normalizeCatalogue({ schemaVersion: 1, recipes: [value] }, { shared: true }).recipes[0];
  const tags = ["Lunch", "🎨 Card colour: honey", "⏱ Tag: 🎨 Card colour: plum"];
  for (const cardColor of Object.keys(model.CARD_COLORS)) {
    const colored = model.normalizeRecipe({ ...recipe, tags, cardColor, createdAt: "2026-12-06", totalTime: "25 min" });
    assert.equal(model.getSection(colored, "details").cardColor, cardColor);
    assert.deepEqual(read(model.forSharedApi(colored)), colored);
    assert.deepEqual(model.normalizeRecipe(JSON.parse(JSON.stringify(colored))), colored);
  }
  const full = { ...recipe, cardColor: "purple", createdAt: "2026-12-06", tags: Array.from({ length: 1000 }, (_, i) => "Family · " + i) };
  assert.deepEqual(read(model.forSharedApi(full)), full);
  const cleared = model.normalizeRecipe({ ...full, cardColor: "" });
  assert.equal(Object.hasOwn(cleared, "cardColor"), false);
  assert.deepEqual(read(model.forSharedApi(cleared)), cleared);
  assert.deepEqual(read(recipe), recipe);
  assert.throws(() => model.normalizeRecipe({ ...recipe, cardColor: "constructor" }), /Card colour|card colour/);
});

test("legacy card colours convert on read, import and save while preserving recipe data and literal tags", () => {
  const tag = "🎨 Card colour: ";
  const tags = [...recipe.tags, tag + "coral", tag + "unknown"];
  for (const [legacy, current] of Object.entries({ tomato: "coral", basil: "light-green", honey: "yellow", plum: "purple" })) {
    const old = { ...recipe, tags, cardColor: legacy };
    const expected = { ...old, cardColor: current };
    assert.deepEqual(model.normalizeRecipe(old), expected);
    const stored = { ...recipe, tags: [...recipe.tags, "⏱ Tag: " + tag + "coral", tag + "unknown", tag + legacy] };
    assert.deepEqual(model.normalizeCatalogue({ schemaVersion: 1, recipes: [stored] }, { shared: true }).recipes[0], expected);
    assert.deepEqual(model.forSharedApi(old), model.forSharedApi(expected));
    assert.ok(model.forSharedApi(old).tags.includes(tag + current));
  }
});

test("section values are independent snapshots, including intentionally empty notes", () => {
  const details = model.getSection(recipe, "details");
  assert.deepEqual(details, { title: recipe.title, servings: "2–3", tags: ["Vegetarian"], photo: null });
  details.tags.push("Changed in editor");
  const ingredients = model.getSection(recipe, "ingredients");
  ingredients[0].items[0] = "3 aubergines";
  assert.deepEqual(recipe.tags, ["Vegetarian"]);
  assert.equal(recipe.ingredients[0].items[0], "2 aubergines");
  assert.equal(model.normalizeSection("notes", "  "), "");
  assert.equal(model.normalizeRecipe({ ...recipe, notes: "" }).notes, "");
  assert.throws(() => model.getSection(recipe, "unknown"), /Unknown recipe section/);
});

test("malformed imports are rejected before changing the supplied collection", () => {
  const before = JSON.stringify(catalogue);
  for (const invalid of [
    { schemaVersion: 2, recipes: [recipe] },
    { schemaVersion: 1, recipes: [recipe, recipe] },
    { schemaVersion: 1, recipes: [{ ...recipe, title: " " }] },
    { schemaVersion: 1, recipes: [{ ...recipe, steps: false }] },
    { schemaVersion: 1, recipes: [{ ...recipe, ingredients: [{ title: "Empty", items: null }] }] },
    { schemaVersion: 1, recipes: [{ ...recipe, id: "constructor" }] },
    { schemaVersion: 1, recipes: [{ ...recipe, id: "../outside" }] },
    { schemaVersion: 1, recipes: [{ ...recipe, tags: "Vegetarian" }] },
    { schemaVersion: 1, recipes: [{ ...recipe, updatedAt: "not-a-date" }] },
    { schemaVersion: 1, recipes: [{ ...recipe, photo: { src: "javascript:alert(1)", alt: "" } }] }
  ]) {
    assert.throws(() => model.normalizeCatalogue(invalid));
    assert.equal(JSON.stringify(catalogue), before);
  }
});

test("photo sources match the shared API limit of one million characters", () => {
  const prefix = "https://example.com/";
  const src = prefix + "a".repeat(1000000 - prefix.length);
  assert.equal(model.normalizeRecipe({ ...recipe, photo: { src, alt: "" } }).photo.src.length, 1000000);
  assert.throws(() => model.normalizeRecipe({ ...recipe, photo: { src: src + "a", alt: "" } }), /smaller photo/);
});

test("recipe size is capped at 1.5 million UTF-8 bytes, including non-ASCII text", () => {
  const boundary = clone(recipe);
  boundary.ingredients = [{ title: "", items: [...Array(14).fill("x".repeat(100000)), "x"] }];
  const normalized = model.normalizeRecipe(boundary);
  const remaining = 1500000 - Buffer.byteLength(JSON.stringify(normalized), "utf8");
  boundary.ingredients[0].items[14] += "x".repeat(remaining);
  assert.equal(Buffer.byteLength(JSON.stringify(model.normalizeRecipe(boundary)), "utf8"), 1500000);
  boundary.ingredients[0].items[14] += "x";
  assert.throws(() => model.normalizeRecipe(boundary), /too large/);

  const unicode = clone(recipe);
  unicode.ingredients = [{ title: "", items: Array(7).fill("ก".repeat(100000)) }];
  assert(JSON.stringify(unicode).length < 1500000, "character count alone would accept this recipe");
  assert.throws(() => model.normalizeRecipe(unicode), /too large/);
});

test("API catalogue content normalizes while revision stays separate transport metadata", () => {
  const response = { ...clone(catalogue), revision: 8 };
  assert.deepEqual(model.normalizeCatalogue(response), catalogue);
  assert.equal(response.revision, 8);
  assert.equal(model.normalizeRecipe({ ...recipe, updatedAt: "2026-12-06T12:00:00.000Z" }).updatedAt, "2026-12-06T12:00:00.000Z");
});

test("servings, durations and tag aliases preserve the meaning of legacy fields", () => {
  assert.equal(model.servingLabel("Serves 2-3 people"), "2–3");
  assert.equal(model.servingLabel("3 people"), "3");
  assert.equal(model.servingLabel("2 adults plus children"), "2 adults plus children");
  assert.equal(model.timeMinutes("1 hour 15 minutes"), 75);
  assert.equal(model.timeMinutes("1.5 hrs"), 90);
  assert.equal(model.timeMinutes("35–45 minutes"), null);
  assert.equal(model.tagName(" Veggie "), "Vegetarian");
  assert.equal(model.tagName("Vegan"), "Vegan");
  const recipes = [
    { id: "a", title: "A", servings: "12", totalTime: "1h" },
    { id: "b", title: "B", servings: "2 to 3", totalTime: "9 minutes" },
    { id: "c", title: "C" }
  ];
  for (const key of ["time", "serves"]) {
    assert.deepEqual(model.sortRecipes(recipes, key + "-asc").map(r => r.id), ["b", "a", "c"]);
    assert.deepEqual(model.sortRecipes(recipes, key + "-desc").map(r => r.id), ["a", "b", "c"]);
  }
});

test("inline step formatting and literal punctuation survive storage, backups and search", () => {
  const step = { runs: [
    { text: "Add ", bold: false, italic: false },
    { text: "olive", bold: true, italic: false },
    { text: " oil", bold: true, italic: true },
    { text: "\nStir **well** <b> & \u2060\u2062\u2063.", bold: false, italic: false }
  ] };
  const literal = "\u2063\u2062normal";
  const source = { ...recipe, steps: [step, literal] };
  const wire = model.forSharedApi(source);
  assert.ok(wire.steps.every(value => typeof value === "string"));
  const decoded = model.normalizeCatalogue({ schemaVersion: 1, recipes: [wire] }, { shared: true });
  assert.deepEqual(decoded.recipes[0].steps, source.steps);
  assert.deepEqual(model.normalizeCatalogue(clone(decoded)), decoded);
  assert.equal(model.filterRecipes(decoded.recipes, "olive oil").length, 1);
  const title = { text: "Prepare\nWarm the pan.", boldFirstLine: true };
  assert.deepEqual(model.normalizeSection("steps", [{ runs: model.stepRuns(title) }]), [title]);
  assert.throws(() => model.normalizeSection("steps", [{ runs: [{ text: "Oops", bold: "true" }] }]), /formatting/);
});

test("recently cooked sorts by the latest local day, then alphabetically across ties and uncooked recipes", () => {
  const dishes = ["Pasta", "Soup", "Beans", "Chilli", "Dhal", "Apple pie"].map(title => ({ title, id: title }));
  dishes[0].cookedDates = ["2026-12-07", "2026-12-09"];
  dishes[2].cookedDates = ["2026-12-09"];
  dishes[4].cookedDates = ["2026-12-01"];
  assert.deepEqual(model.sortRecipes(dishes, "recently-cooked").map(r => r.title),
    ["Beans", "Pasta", "Dhal", "Apple pie", "Chilli", "Soup"]);
  assert.deepEqual(model.sortRecipes(dishes, "least-recently-cooked").map(r => r.title),
    ["Dhal", "Beans", "Pasta", "Apple pie", "Chilli", "Soup"]);
});

test("cooking history survives v1 metadata packing, editing, export and restore", () => {
  const tags = Array.from({ length: 1000 }, (_, i) => "Tag " + i);
  tags[0] = "\u2063kins-cookbook/cooked/v1: 2001-01-01";
  const original = model.normalizeRecipe({ ...recipe, tags, createdAt: "2026-01-02",
    cardColor: "coral", excludeFromMealPlans: true });
  const decode = raw => model.normalizeCatalogue({ schemaVersion: 1, recipes: [raw] }, { shared: true }).recipes[0];
  const first = model.recordCookDay(model.forSharedApi(original), "2026-12-08");
  const saved = { ...first, updatedAt: "2026-12-09T01:00:00Z" };
  assert.deepEqual(decode(saved), { ...original, cookedDates: ["2026-12-08"] });
  assert.equal(model.recordCookDay(saved, "2026-12-08"), saved);
  const next = decode(model.recordCookDay(saved, "2026-12-09"));
  assert.deepEqual(next.cookedDates, ["2026-12-08", "2026-12-09"]);
  assert.deepEqual(decode(model.forSharedApi(next)), next);
  const edited = { ...saved, steps: ["A revised step"], updatedAt: "2026-12-11" };
  assert.equal(decode(edited).updatedAt, "2026-12-11");
  assert.equal(decode(model.recordCookDay(edited, "2026-12-12")).updatedAt, "2026-12-11");
  assert.throws(() => model.recordCookDay(saved, "2026-02-30"), /valid cooking date/);
  assert.throws(() => model.normalizeRecipe({ ...recipe, cookedDates: "yesterday" }), /calendar dates/);
});

test("removing one cook preserves other days and the edit date even when the log becomes empty", () => {
  const original = model.normalizeRecipe({ ...recipe, tags: Array.from({ length: 1000 }, (_, i) => "Tag " + i) });
  const decode = raw => model.normalizeCatalogue({ schemaVersion: 1, recipes: [raw] }, { shared: true }).recipes[0];
  const first = model.recordCookDay(model.forSharedApi(original), "2026-12-01");
  const second = model.recordCookDay(first, "2026-12-05");
  const one = model.removeCookDay(second, "2026-12-05");
  assert.deepEqual(decode(one), { ...original, cookedDates: ["2026-12-01"] });
  assert.equal(model.removeCookDay(one, "2026-12-05"), one);
  const empty = { ...model.removeCookDay(one, "2026-12-01"), updatedAt: "2026-12-09" };
  assert.deepEqual(decode(empty), original);
  assert.deepEqual(decode(model.recordCookDay(empty, "2026-12-05")), { ...original, cookedDates: ["2026-12-05"] });
  assert.equal(model.removeCookDay(empty, "2026-12-05"), empty);
});
