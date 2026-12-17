"use strict";
const test = require("node:test");
const assert = require("node:assert/strict");
const vm = require("node:vm");
const fs = require("node:fs");
const S = require("./shopping.js");

const recipe = (id, items) => ({ id, title: "Recipe " + id, ingredients: [{ title: "Main", items }] });
const make = (...lines) => S.build(lines.map((items, i) => recipe("r" + i, typeof items === "string" ? [items] : items)));
const single = (...lines) => { const result = make(...lines); assert.equal(result.items.length, 1); return result.items[0]; };
const allSourcesList = (recipes, plan) => S.build(recipes, plan, { recoverUnsafe: true, shoppingOrder: true });
const mergedPlan = (recipes, name) => ({ groups: [{ name, sourceIds: S.prepare(recipes).sources.map(source => source.id) }] });
const presentationPlan = (recipes, changes = [], categories = []) => ({
  groups: S.prepare(recipes).sources.map((source, i) => ({ name: source.name, sourceIds: [source.id], category: categories[i] || "produce", categoryReason: "" })),
  cleanedSources: changes.map(([sourceId, text]) => ({ sourceId, text }))
});

test("combines two recipes' onions and preserves both recipe sources without mutation", () => {
  const recipes = [recipe("a", ["2 onions, diced"]), recipe("b", ["2 onion, thinly sliced"])], original = structuredClone(recipes);
  const list = S.build(recipes);
  assert.equal(list.items.length, 1);
  assert.equal(list.items[0].quantity, "4");
  assert.deepEqual(list.items[0].sources.map(source => source.recipeId), ["a", "b"]);
  assert.deepEqual(list.items[0].sources.map(source => source.originalText), ["2 onions, diced", "2 onion, thinly sliced"]);
  assert.deepEqual(recipes, original);
});

test("adds Unicode and ASCII mixed fractions, ranges and approximations", () => {
  assert.equal(single("1½ tbsp tahini", "1 1/2 tablespoons tahini").quantity, "3 tbsp");
  assert.equal(single("½ cucumber", "1/2 cucumber").quantity, "1");
  assert.equal(single("1–1½ tbsp molasses", "2-3 tbsp molasses").quantity, "3–4½ tbsp");
  assert.equal(single("about ½ tsp cumin", "1 tsp cumin").quantity, "about 1½ tsp");
  assert.equal(single("⅓ cup flour", "2/3 cup flour").quantity, "1 cup");
});

test("normalizes exact metric units and preserves quantity ranges", () => {
  assert.equal(single("500g flour", "0.5 kg flour").quantity, "1 kg");
  assert.equal(single("100–150g feta", "0.2 kg feta").quantity, "300–350 g");
  assert.equal(single("750 ml milk", "0.5 litre milk").quantity, "1¼ l");
  assert.equal(single("1 lb potatoes", "8 oz potatoes").quantity, "1½ lb");
});

test("does not invent density, fruit size, cup convention or spoon conversion", () => {
  const item = single("2 onions", "300g onions");
  assert.equal(item.quantity, "2 + 300 g");
  assert.equal(single("1 cup milk", "250ml milk").quantity, "1 cup + 250 ml");
  assert.equal(single("1 tbsp olive oil", "2 tsp olive oil").quantity, "1 tbsp + 2 tsp");
  assert.equal(single("1 fl. oz. milk", "30ml milk").quantity, "1 fl oz + 30 ml");
});

test("same sized packs combine across common ingredient syntax", () => {
  assert.equal(single("1 × 400g tin chickpeas, drained and dried", "2 x 0.4kg cans chickpeas").quantity, "3 × 400 g tins");
  assert.equal(single("400g tin chickpeas", "1 (400g) can chickpeas").quantity, "2 × 400 g tins");
  assert.equal(single("1 tin (400g) chickpeas", "1 tin chickpeas (400 g)").quantity, "2 × 400 g tins");
});

test("different pack sizes and loose weights remain explicit", () => {
  assert.equal(single("1 x 400g tin chickpeas", "2 x 200g tins chickpeas").quantity, "1 × 400 g tin + 2 × 200 g tins");
  const recipes = [recipe("a", ["1 × 400g tin chickpeas", "400g canned chickpeas"])];
  const list = S.build(recipes, mergedPlan(recipes, "chickpeas"));
  assert.equal(list.items[0].quantity, "1 × 400 g tin + 400 g");
});

test("cloves, heads and small/large produce retain their distinctions", () => {
  assert.equal(single("1 garlic clove, finely grated", "2 cloves of garlic").quantity, "3 cloves");
  assert.equal(single("1 small garlic clove", "2 small cloves garlic").quantity, "3 cloves");
  assert.equal(single("1 head garlic", "2 cloves garlic").quantity, "1 head + 2 cloves");
  assert.equal(make("1 small onion", "1 large onion").items.length, 2);
});

test("common ingredient spelling synonyms normalize without AI", () => {
  assert.equal(single("1 aubergine", "2 eggplants").quantity, "3");
  assert.equal(single("2 green onions", "3 scallions", "1 spring onion").quantity, "6");
  assert.equal(single("100g Greek yogurt", "200g Greek yoghurt").quantity, "300 g");
  assert.equal(single("100g all-purpose flour", "100g plain flour").quantity, "200 g");
});

test("red/yellow onions, dried/fresh herbs and canned/dried beans are distinct", () => {
  assert.equal(make(["2 red onions", "2 yellow onions", "2 onions"]).items.length, 3);
  assert.equal(make(["1 tbsp dried parsley", "1 tbsp fresh parsley"]).items.length, 2);
  assert.equal(make(["100g dried chickpeas", "1 x 400g tin chickpeas"]).items.length, 2);
  assert.equal(make(["1 tsp cumin", "1 tsp ground cumin", "1 tsp whole cumin"]).items.length, 3);
});

test("optional ingredients and alternative choices remain visible", () => {
  const list = make(["½ tsp chilli flakes, optional", "1 tsp chilli flakes", "4 flatbreads or pittas", "Small handful fresh mint and/or parsley, roughly chopped"]);
  assert.equal(list.items.length, 4);
  assert.match(list.items[0].text, /optional/);
  assert.equal(list.items[2].alternative, true);
  assert.match(list.items[2].text, /flatbreads or pittas/i);
  assert.equal(list.items[3].quantity, "1 handful");
  assert.match(list.items[3].text, /mint and\/or parsley/);
  assert.match(list.items[3].text, /small/);
});

test("extra and unknown amounts keep provenance without presenting a subtotal as a complete total", () => {
  const molasses = single("1–1½ tbsp pomegranate molasses", "Extra pomegranate molasses");
  assert.equal(molasses.quantity, "");
  assert.equal(molasses.text, "Pomegranate molasses");
  assert.equal(molasses.amounts[0].quantity.min, 1);
  assert.equal(molasses.amounts[0].quantity.max, 1.5);
  assert.equal(molasses.sources.length, 2);
  assert.equal(single("2 tbsp oil", "Oil").quantity, "");
  const milk = single("1 tbsp milk, plus more", "2 tbsp milk");
  assert.equal(milk.quantity, "");
  assert.equal(milk.text, "Milk");
  assert.equal(milk.amounts[0].quantity.min, 3);
});

test("unquantified salt-and-pepper splits safely while shared handfuls do not", () => {
  const list = make(["Salt and black pepper", "Pinch of salt", "1 handful mint and parsley"]);
  assert.equal(list.sourceCount, 4);
  assert.equal(list.items.length, 3);
  assert.equal(list.items[0].quantity, "");
  assert.equal(list.items[0].text, "Salt");
  assert.equal(list.items[1].name, "Black pepper");
  assert.equal(list.items[0].sources[0].originalText, "Salt and black pepper");
  assert.match(list.items[2].text, /mint and parsley/i);
});

test("lemon juice and zest retain usage instead of assuming an extra whole fruit", () => {
  const list = make(["Juice of ½ lemon", "Zest of 1 lemon", "Lemon wedges"]);
  assert.equal(list.items.length, 3);
  assert.match(list.items[0].text, /\(juice\) ½/);
  assert.match(list.items[1].text, /\(zest\) x1/);
  assert.equal(list.items[2].quantity, "");
});

test("unrecognised or ambiguous quantities stay opaque rather than becoming false totals", () => {
  for (const text of ["1/0 cup flour", "2–1 onions", "1,000 g flour", "0,5 kg flour"]) {
    const source = S.parseIngredient(text);
    assert.equal(source.quantity, null, text);
    assert.equal(source.text, text);
    assert.match(make(text).items[0].text, new RegExp(text.replace(/[.*+?^${}()|[\]\\]/g, "\\$&"), "i"));
  }
  assert.equal(single("1 tbsp. olive oil", "2 tbs olive oil").quantity, "3 tbsp");
});

test("valid AI grouping combines semantic synonyms but computes its own total", () => {
  const recipes = [recipe("a", ["2 bell peppers"]), recipe("b", ["3 capsicums"])];
  const list = S.build(recipes, { groups: [{ name: "bell peppers", sourceIds: ["s1", "s2"], quantity: "999" }] });
  assert.equal(list.planApplied, true);
  assert.equal(list.items[0].quantity, "5");
  assert.deepEqual(list.items[0].sourceIds, ["s1", "s2"]);
});

test("sorts all seven shopping categories without changing item IDs, quantities or provenance", () => {
  const recipes = [recipe("a", ["200g frozen peas", "1 bottle wine", "500g pasta", "6 eggs", "250ml milk", "400g chicken", "2 carrots", "4 slices bread", "3 tomatoes", "150g cheddar"])];
  const categories = ["frozen", "alcohol", "cupboard", "bread_eggs", "dairy", "meat", "produce", "bread_eggs", "produce", "dairy"];
  const plan = { groups: S.prepare(recipes).sources.map((source, index) => ({ name: source.name, sourceIds: [source.id], category: categories[index] })).reverse() };
  const originalRecipes = structuredClone(recipes), originalPlan = structuredClone(plan);
  const legacy = S.build(recipes, { groups: plan.groups.map(({ category, ...group }) => group) });
  const list = S.build(recipes, plan);
  assert.equal(list.categoriesApplied, true);
  assert.equal(list.planApplied, true);
  assert.deepEqual(list.items.map(item => item.category), ["produce", "produce", "meat", "dairy", "dairy", "bread_eggs", "bread_eggs", "cupboard", "alcohol", "frozen"]);
  assert.deepEqual(list.items.map(item => item.sourceIds), [["s7"], ["s9"], ["s6"], ["s5"], ["s10"], ["s4"], ["s8"], ["s3"], ["s2"], ["s1"]]);
  for (const { category, ...item } of list.items) assert.deepEqual(item, legacy.items.find(previous => previous.id === item.id));
  assert.deepEqual(list.warnings, legacy.warnings);
  assert.equal(list.sourceCount, legacy.sourceCount);
  assert.deepEqual(recipes, originalRecipes);
  assert.deepEqual(plan, originalPlan);
});

test("orders groups within a category by their earliest source even when the plan reverses source IDs", () => {
  const recipes = [recipe("a", ["2 onions, diced", "1 tomato"]), recipe("b", ["3 onions, sliced", "2 tomatoes", "1 carrot"])];
  const list = S.build(recipes, { groups: [
    { name: "tomatoes", sourceIds: ["s4", "s2"], category: "produce" },
    { name: "carrot", sourceIds: ["s5"], category: "produce" },
    { name: "onions", sourceIds: ["s3", "s1"], category: "produce" }
  ] });
  assert.deepEqual(list.items.map(item => item.text), ["Onions x5", "Tomatoes x3", "Carrot x1"]);
  assert.deepEqual(list.items.map(item => item.id), ["item-3", "item-1", "item-2"]);
  assert.deepEqual(list.items[0].sourceIds, ["s3", "s1"]);
  assert.deepEqual(list.items[0].sources.map(source => [source.recipeId, source.originalText]), [["b", "3 onions, sliced"], ["a", "2 onions, diced"]]);
});

test("legacy and no-AI lists keep their original order without claiming that categories were applied", () => {
  const recipes = [recipe("a", ["200g frozen peas", "2 onions", "100g feta"])];
  const basic = S.build(recipes);
  assert.equal(basic.categoriesApplied, false);
  assert.deepEqual(basic.items.map(item => item.sourceIds), [["s1"], ["s2"], ["s3"]]);
  const legacy = S.build(recipes, { groups: S.prepare(recipes).sources.reverse().map(source => ({ name: source.name, sourceIds: [source.id] })) });
  assert.equal(legacy.categoriesApplied, false);
  assert.equal(legacy.planApplied, true);
  assert.deepEqual(legacy.items.map(item => item.sourceIds), [["s3"], ["s2"], ["s1"]]);
  assert(legacy.items.every(item => !Object.hasOwn(item, "category")));
});

test("rejects invalid categories and partial category plans instead of silently dropping ordering", () => {
  const recipes = [recipe("a", ["2 onions", "1 lemon"])];
  const groups = S.prepare(recipes).sources.map(source => ({ name: source.name, sourceIds: [source.id] }));
  for (const category of [undefined, null, "", "vegetables", "Produce", "produce ", 0, {}, ["produce"]]) {
    assert.throws(() => S.build(recipes, { groups: groups.map(group => ({ ...group, category })) }), /category/);
  }
  assert.throws(() => S.build(recipes, { groups: [{ ...groups[0], category: "produce" }, groups[1]] }), /category/);
  assert.throws(() => S.build(recipes, { groups: [groups[0], { ...groups[1], category: "produce" }] }), /category/);
});

test("AI names must come from a source or known spelling synonym", () => {
  const recipes = [recipe("a", ["2 eggplants"])];
  assert.equal(S.build(recipes, { groups: [{ name: "aubergines", sourceIds: ["s1"] }] }).items[0].quantity, "2");
  assert.throws(() => S.build(recipes, { groups: [{ name: "Chicken", sourceIds: ["s1"] }] }), /unrecognised/);
  assert.throws(() => S.build(recipes, { groups: [{ name: "999 aubergines", sourceIds: ["s1"] }] }), /unrecognised/);
  assert.throws(() => S.build(recipes, { groups: [{ name: "<script>", sourceIds: ["s1"] }] }), /invalid name/);
});

test("AI plan validation rejects invented, repeated and missing sources", () => {
  const recipes = [recipe("a", ["2 onions", "1 lemon"])];
  for (const fields of [{}, { category: "produce" }]) {
    assert.throws(() => S.build(recipes, { groups: [{ name: "onions", sourceIds: ["s99"], ...fields }] }), /changed/);
    assert.throws(() => S.build(recipes, { groups: [{ name: "onions", sourceIds: ["s1", "s1"], ...fields }] }), /duplicated/);
    assert.throws(() => S.build(recipes, { groups: [{ name: "onions", sourceIds: ["s1"], ...fields }] }), /left out/);
  }
  assert.throws(() => S.build(recipes, { groups: [] }), /incomplete/);
});

test("unsafe AI merges are rejected, including opposite variants and unrelated foods", () => {
  for (const ingredients of [
    ["1 red onion", "1 yellow onion"], ["1 onion", "1 carrot"],
    ["1 mystery vegetable", "1 onion", "1 carrot"],
    ["100g dried chickpeas", "1 tin chickpeas"], ["1 tsp ground cumin", "1 tsp whole cumin"],
    ["1 tsp salt, optional", "1 tsp salt"], ["1 small onion", "1 large onion"],
    ["Juice of 1 lemon", "Zest of 1 lemon"], ["1 tbsp mint or parsley", "1 tbsp mint"]
  ]) {
    const recipes = [recipe("a", ingredients)];
    assert.throws(() => S.build(recipes, mergedPlan(recipes, "")), /separate/, ingredients.join(" / "));
    const categorized = mergedPlan(recipes, ""); categorized.groups[0].category = "produce";
    assert.throws(() => S.build(recipes, categorized), /separate/, ingredients.join(" / "));
    assert.equal(S.build(recipes).sourceCount, ingredients.length);
  }
});

test("unknown units and qualified measures keep exact opaque lines in basic and AI lists", () => {
  for (const [line, ordinary] of [
    ["2 dozen eggs", "3 eggs"], ["2 pints milk", "300 ml milk"],
    ["2 dessertspoons sugar", "3 tbsp sugar"], ["2 heaped tbsp flour", "3 tbsp flour"],
    ["1 level tsp salt", "1 tsp salt"], ["2 approximately onions", "1 onion"]
  ]) {
    const source = S.parseIngredient(line);
    assert.equal(source.opaque, true, line);
    assert.equal(source.quantity, null, line);
    assert.equal(source.name, line, line);
    const recipes = [recipe("a", [line]), recipe("b", [ordinary])], list = S.build(recipes);
    assert.equal(list.items.length, 2, line);
    assert.equal(list.items[0].text, line, line);
    assert.throws(() => S.build(recipes, mergedPlan(recipes, S.parseIngredient(ordinary).name)), /separate/, line);
    const plan = { groups: S.prepare(recipes).sources.map(source => ({ name: source.name, sourceIds: [source.id] })) };
    assert.equal(S.build(recipes, plan).items[0].text, line, line);
  }
});

test("residual numbers, multipliers and extra quantities never disappear during normalization", () => {
  for (const line of [
    "1 and 1/2 onions", "one and a half onions", "2 × 400-g cans chickpeas",
    "1 tbsp chopped and 2 tbsp whole mint", "1–2 tbsp plus extra olive oil",
    "up to 2 onions", "1 onion, chopped and 1 clove garlic", "1 tbsp oil, plus 2 more",
    "extra 2 tbsp olive oil"
  ]) {
    const recipes = [recipe("a", [line]), recipe("b", [line])], list = S.build(recipes);
    assert.equal(S.parseIngredient(line).opaque, true, line);
    assert.equal(list.items.length, 2, line);
    assert.deepEqual(list.items.map(item => item.text), [line, line], line);
    assert.throws(() => S.build(recipes, mergedPlan(recipes, "")), /separate/, line);
    assert.equal(list.sourceCount, 2);
  }
});

test("fraction articles parse and trailing size qualifiers cannot be erased by AI", () => {
  assert.equal(single("1/2 a lemon", "½ lemon").quantity, "1");
  assert.equal(single("1½ onions", "1 1/2 onions").quantity, "3");
  const recipes = [recipe("a", ["2 onions (large)", "2 onions"])], list = S.build(recipes);
  assert.equal(list.items.length, 2);
  assert.match(list.items[0].text, /large/);
  assert.throws(() => S.build(recipes, mergedPlan(recipes, "onions")), /separate/);
});

test("shared quantities and ingredient mixtures cannot be reassigned to a component", () => {
  for (const [line, component] of [
    ["1 tbsp mint and parsley", "1 tbsp parsley"],
    ["100g flour and sugar", "100g flour"],
    ["100g canned tomatoes with basil", "100g canned tomatoes"],
    ["Salt, coriander", "Salt"]
  ]) {
    const recipes = [recipe("a", [line, component])];
    assert.equal(S.parseIngredient(line).opaque, true, line);
    assert.equal(S.build(recipes).items[0].text, line);
    assert.throws(() => S.build(recipes, mergedPlan(recipes, S.parseIngredient(component).name)), /separate/);
  }
});

test("the starter recipe preserves every ingredient and its exact provenance", () => {
  const catalogue = require("./recipes.json"), list = S.build(catalogue.recipes);
  const originals = catalogue.recipes[0].ingredients.flatMap(group => group.items);
  const sources = list.items.flatMap(item => item.sources);
  for (const text of originals) assert(sources.some(source => source.originalText === text), text);
  assert.equal(new Set(sources.map(source => source.id)).size, list.sourceCount);
  assert.equal(list.sourceCount, originals.length + 1); // Salt and pepper only.
  assert(list.items.some(item => item.text === "Feta 100–150 g"));
  assert(list.items.some(item => item.text === "Pomegranate molasses"));
});

test("exports one editable item line each and can omit checked rows", () => {
  const list = make(["2 onions", "1 lemon"]);
  assert.equal(S.formatText(list), "Onions x2\nLemon x1");
  assert.equal(S.formatText(list, { title: "Shopping list", omitIds: [list.items[0].id] }), "Shopping list\n\nLemon x1");
});

test("exports categorized items in shopping order and omits checked IDs after sorting", () => {
  const recipes = [recipe("a", ["300g frozen peas", "1 bottle wine", "100g rice", "6 eggs", "250g feta", "500g chicken", "2 onions"])];
  const categories = ["frozen", "alcohol", "cupboard", "bread_eggs", "dairy", "meat", "produce"];
  const list = S.build(recipes, { groups: S.prepare(recipes).sources.map((source, index) => ({ name: source.name, sourceIds: [source.id], category: categories[index] })) });
  assert.deepEqual(list.items.map(item => item.id), ["item-7", "item-6", "item-5", "item-4", "item-3", "item-2", "item-1"]);
  assert.equal(S.formatText(list), "Onions x2\nChicken 500 g\nFeta 250 g\nEggs x6\nRice 100 g\nWine 1 bottle\nFrozen peas 300 g");
  assert.equal(S.formatText(list, { title: "Shopping list", omitIds: ["item-6", "item-2"] }), "Shopping list\n\nOnions x2\nFeta 250 g\nEggs x6\nRice 100 g\nFrozen peas 300 g");
});

test("module loads without document, storage or network and validates recipe selection", () => {
  const context = vm.createContext({});
  vm.runInContext(fs.readFileSync(require.resolve("./shopping.js"), "utf8"), context);
  assert.equal(typeof context.RecipeShopping.build, "function");
  assert.throws(() => S.build([]), /Choose/);
  const r = recipe("a", ["1 onion"]);
  assert.throws(() => S.build([r, r]), /more than once/);
  assert.throws(() => S.build([recipe("b", [""])]), /empty/);
});

test("live shopping flow recovers a rejected merge and retains all valid categories and amounts", () => {
  const recipes = [recipe("soup", ["113g butter (1 stick)", "1 large onion", "1 garlic clove", "2 x 800g tins tomatoes", "237ml white wine (1 cup, very optional)", "1 tsp celery seeds (very optional)"]), recipe("flatbread", ["1 small garlic clove", "½ red onion", "100g feta", "4 flatbreads", "2 aubergines", "200g frozen peas"])];
  const prepared = S.prepare(recipes);
  const categories = ["dairy","produce","produce","cupboard","alcohol","cupboard","produce","produce","dairy","bread_eggs","produce","frozen"];
  const groups = prepared.sources.map((source, i) => ({name:source.name, sourceIds:[source.id], category:categories[i]}));
  // A model may reasonably try to buy garlic together, but the parser keeps
  // unspecified and small cloves distinct. This used to reject all sorting.
  groups[2].sourceIds.push(groups[6].sourceIds[0]);
  groups.splice(6, 1);
  const plan = {groups:groups.reverse()};
  assert.throws(() => S.build(recipes, plan), /separate/);
  const result = S.buildForShopping(recipes, plan);
  assert.equal(result.recoveredGroups, true);
  assert.equal(result.aiCategoriesApplied, true);
  assert.deepEqual(result.items.flatMap(item => item.sourceIds).sort(), prepared.sources.map(source => source.id).sort());
  assert.equal(result.items.filter(item => item.name.toLowerCase() === "garlic").length, 2);
  assert.deepEqual(result.items.map(item => item.category), ["produce","produce","produce","produce","produce","dairy","dairy","bread_eggs","cupboard","cupboard","alcohol","frozen"]);
  assert.match(result.items.find(item => /celery seeds/i.test(item.text)).text, /Celery seeds \(optional\) 1 tsp/);
  assert.match(S.formatText(result), /Frozen peas 200 g$/);
});

test("basic shopping flow sorts all seven aisles even without AI and preserves quantities", () => {
  const recipes = [recipe("a", ["200g frozen peas", "237ml white wine (1 cup, very optional)", "2 x 800g tins tomatoes", "1 tsp dried parsley", "4 flatbreads", "6 eggs", "113g butter (1 stick)", "400g chicken", "1 fennel bulb (reserve stalks and fronds)", "2 aubergines", "Small handful fresh mint and/or parsley", "1 tsp red wine vinegar"])];
  const original = S.build(recipes);
  const sorted = S.buildForShopping(recipes);
  assert.equal(sorted.categoriesApplied, true);
  assert.equal(sorted.aiCategoriesApplied, false);
  assert.deepEqual(sorted.items.map(item => item.category), ["produce","produce","produce","meat","dairy","bread_eggs","bread_eggs","cupboard","cupboard","cupboard","alcohol","frozen"]);
  assert.deepEqual(sorted.items.map(({category, ...item}) => item).sort((a,b)=>a.id.localeCompare(b.id)), [...original.items].sort((a,b)=>a.id.localeCompare(b.id)));
});

test("recovery never accepts incomplete or duplicated source coverage", () => {
  const recipes = [recipe("a", ["1 red onion", "1 yellow onion", "100g feta"])];
  assert.throws(() => S.buildForShopping(recipes, {groups:[{name:"red onion",sourceIds:["s1","s2"],category:"produce"}]}), /left out/);
  assert.throws(() => S.buildForShopping(recipes, {groups:[{name:"red onion",sourceIds:["s1","s2"],category:"produce"},{name:"feta",sourceIds:["s2","s3"],category:"dairy"}]}), /duplicated/);
});

test("unsafe cross-aisle groups are split and recategorised locally while safe merges survive", () => {
  const recipes = [recipe("a", ["100g frozen peas", "2 onions", "100g feta", "2 onions, chopped", "100g rice"])];
  const groups = [{name:"frozen peas",sourceIds:["s1","s3"],category:"frozen"},{name:"onions",sourceIds:["s2","s4"],category:"produce"},{name:"rice",sourceIds:["s5"],category:"cupboard"}];
  const result = S.buildForShopping(recipes, {groups});
  assert.equal(result.recoveredGroups,true);
  assert.deepEqual(result.items.map(item => item.category),["produce","dairy","cupboard","frozen"]);
  assert.equal(result.items[0].quantity,"4");
  assert.deepEqual(result.items.flatMap(item=>item.sourceIds).sort(),["s1","s2","s3","s4","s5"]);
});

test("new shopping labels consistently put the quantity last, including packs and qualifiers", () => {
  const list = make(["1 ONIONS", "200g FETA", "2 garlic cloves", "2 x 400g tins tomatoes", "1 large onion", "Salt, to taste", "Sugar", "Extra olive oil"]);
  assert.deepEqual(list.items.map(item => item.text), [
    "Onions x1", "Feta 200 g", "Garlic 2 cloves", "Tomatoes 2 tins (400 g each)",
    "Onion (large) x1", "Salt", "Sugar", "Olive oil"
  ]);
  assert.equal(list.items[3].quantity, "2 × 400 g tins");
  assert.equal(S.formatText(list), list.items.map(item => item.text).join("\n"));
  assert(!list.warnings.some(warning => /Sugar: no amount/.test(warning)));
  assert(!list.warnings.some(warning => /Salt: no amount/.test(warning)));
});

test("recognised recipe flourishes clean locally while original recipe and source text stay exact", () => {
  const lines = [
    "  1 fennel bulb (reserve stalks and fronds)  ",
    "1 fennel bulb (I saved a little bit of the fronds for the soup base)",
    "2 × 800g tins tomatoes (quality matters)",
    "1 garlic bulb"
  ];
  const recipes = [recipe("soup", lines)], before = structuredClone(recipes), list = S.buildForShopping(recipes);
  assert.equal(list.items.find(item => item.name === "Fennel").text, "Fennel 2 bulbs");
  assert.equal(list.items.find(item => item.name === "Tomatoes").text, "Tomatoes 2 tins (800 g each)");
  assert.equal(list.items.find(item => item.name === "Garlic").text, "Garlic 1 bulb");
  assert.equal(list.cleanedCount, 3);
  for (const source of list.items.flatMap(item => item.sources)) {
    assert.equal(source.text, lines[Number(source.id.slice(1)) - 1]);
    assert.equal(source.originalText, source.text);
  }
  assert.deepEqual(recipes, before);
});

test("safe AI spelling and case cleanup reparses and combines equivalent onions without changing provenance", () => {
  const recipes = [recipe("a", ["2 ONOINS, finely chopped", "1 onion", "100g PARMASAN"])];
  const before = structuredClone(recipes);
  const plan = presentationPlan(recipes, [["s1", "2 onions"], ["s3", "100g parmesan"]], ["produce", "produce", "dairy"]);
  const originalPlan = structuredClone(plan), list = S.buildForShopping(recipes, plan);
  assert.deepEqual(list.items.map(item => item.text), ["Onions x3", "Parmesan 100 g"]);
  assert.equal(list.cleanedCount, 2);
  assert.deepEqual(list.items[0].sourceIds, ["s1", "s2"]);
  assert.equal(list.items[0].sources[0].text, "2 ONOINS, finely chopped");
  assert.equal(list.items[0].sources[0].originalText, "2 ONOINS, finely chopped");
  assert.deepEqual(list.warnings, []);
  assert.deepEqual(recipes, before);
  assert.deepEqual(plan, originalPlan);
});

test("valid cleanup keeps ranges, approximation, pack sizes, optional status and alternatives", () => {
  const recipes = [recipe("a", [
    "about 1–2 tbsp OLIVE OIL, for garnish", "2 x 400g tins TOMATTOES, chopped", "½ tsp CHILLI flakes, optional",
    "Small handful fresh MINT and/or PARSLEY, roughly chopped", "1 large ONOIN"
  ])];
  const changes = [
    ["s1", "about 1–2 tbsp olive oil"], ["s2", "2 x 400g tins tomatoes"], ["s3", "½ tsp chilli flakes, optional"],
    ["s4", "Small handful fresh mint and/or parsley"], ["s5", "1 large onion"]
  ];
  const list = allSourcesList(recipes, presentationPlan(recipes, changes, ["cupboard", "cupboard", "cupboard", "produce", "produce"]));
  assert.equal(list.cleanedCount, 5);
  assert(list.items.some(item => item.text === "Olive oil about 1–2 tbsp"));
  assert(list.items.some(item => item.text === "Tomatoes 2 tins (400 g each)"));
  assert(list.items.some(item => item.text === "Chilli flakes (optional) ½ tsp"));
  assert(list.items.some(item => /Fresh mint and\/or parsley \(small\) 1 handful/.test(item.text)));
  assert(list.items.some(item => item.text === "Onion (large) x1"));
  assert.deepEqual(list.warnings, []);
});

test("unsafe cleanup is rejected per source while other valid cleanups and categories survive", () => {
  const recipes = [recipe("a", ["2 ONOINS, chopped", "200g frozen peas", "1 red onion", "1 x 400g tin tomatoes"])];
  const list = S.buildForShopping(recipes, presentationPlan(recipes, [
    ["s1", "2 onions"], ["s2", "200g peas"], ["s3", "2 red onions"], ["s4", "1 x 800g tin tomatoes"]
  ], ["produce", "produce", "produce", "cupboard"]));
  assert.equal(list.cleanedCount, 1);
  assert.deepEqual(list.items.map(item => item.text), ["Onions x2", "Red onion x1", "Tomatoes 1 tin (400 g each)", "Frozen peas 200 g"]);
  assert.equal(list.items.at(-1).category, "frozen");
  assert.equal(list.sourceCount, 4);
  assert.equal(list.warnings.filter(warning => /suggested cleanup was not used/.test(warning)).length, 3);
  assert(list.warnings.some(warning => /Frozen peas:.*buying detail/.test(warning)));
  assert(list.warnings.some(warning => /Red onion:.*amount, unit, range/.test(warning)));
  assert(list.warnings.some(warning => /Tomatoes:.*pack size/.test(warning)));
});

test("cleanup cannot discard ingredients, product details, quantities, choices or measurement qualifiers", () => {
  const cases = [
    ["100g rice", "100g milk"], ["100g peanut butter", "100g butter"],
    ["olive oil, chilli flakes and a garlic clove for garnish", "olive oil"],
    ["100g flour (gluten-free)", "100g flour"], ["1 large onion", "1 onion"],
    ["1 tsp salt, optional", "1 tsp salt"], ["1 tbsp mint or parsley", "1 tbsp mint"],
    ["1–2 onions", "1+2 onions"], ["about 2 onions", "2 onions"],
    ["2 heaped tbsp flour", "2 tbsp flour"], ["1 kg flour", "1000g flour"],
    ["100g chickpeas, drained", "100g chickpeas"],
    ["113g butter (1 stick)", "113g butter"], ["30g flour (¼ cup)", "30g flour"],
    ["237ml white wine (1 cup, very optional)", "237ml white wine, optional"],
    ["About 60ml olive oil (¼ cup)", "About 60ml olive oil"],
    ["1 onion, cut into 2cm pieces", "1 onion"],
    ["1 onion, chopped and parsley", "1 onion"]
  ];
  for (const [original, proposed] of cases) {
    const recipes = [recipe("a", [original])], basic = allSourcesList(recipes);
    const list = allSourcesList(recipes, presentationPlan(recipes, [["s1", proposed]]));
    assert.equal(list.cleanedCount, 0, original + " -> " + proposed);
    assert.equal(list.items[0].text, basic.items[0].text, original);
    assert.equal(list.items[0].sources[0].text, original);
    assert(list.warnings.some(warning => /suggested cleanup was not used/.test(warning)), original);
  }
});

test("only conservative shopping notes disappear; meaningful parentheses and composite ingredients survive locally", () => {
  for (const text of ["30g flour (¼ cup)", "237ml white wine (1 cup, very optional)", "About 60ml olive oil (¼ cup)", "olive oil, chilli flakes and a garlic clove for garnish"]) {
    const item = single(text);
    assert.equal(item.text, text);
    assert.equal(item.sources[0].originalText, text);
    assert.equal(item.sources[0].opaque, true);
  }
  assert.equal(single("100g flour (gluten-free)").text, "Flour (gluten-free) 100 g");
  assert.equal(single("2 mystery bulbs").sources[0].opaque, true);
});

test("named warnings explain incompatible units and ambiguous supplied amounts while missing amounts stay silent", () => {
  const recipes = [recipe("a", ["1 cup milk", "250ml milk", "Sugar", "30g flour (¼ cup)"])];
  const list = S.buildForShopping(recipes);
  assert(list.warnings.some(warning => /Milk:.*1 cup \+ 250 ml.*guess/.test(warning)));
  assert(!list.warnings.some(warning => /Sugar:.*amount/.test(warning)));
  assert(list.warnings.some(warning => /30g flour \(¼ cup\):.*additional amount in brackets/.test(warning)));
  assert(!list.warnings.some(warning => /^(?:Some ingredient|Different units|Unspecified amounts)/.test(warning)));
});

test("unknown categories are explained and placed after alcohol but before frozen products", () => {
  const recipes = [recipe("a", ["100g frozen peas", "Mystery ingredient", "1 bottle wine", "2 onions"])];
  const basic = S.buildForShopping(recipes);
  assert.deepEqual(basic.items.map(item => item.category), ["produce", "alcohol", "other", "frozen"]);
  assert.equal(basic.uncategorizedCount, 1);
  assert(basic.warnings.some(warning => /Mystery ingredient:.*category could not be identified.*near the end, before frozen products/.test(warning)));
  const plan = presentationPlan(recipes, [], ["frozen", "other", "alcohol", "produce"]);
  plan.groups[1].categoryReason = "The product name does not indicate which aisle it belongs in.";
  const list = S.buildForShopping(recipes, plan);
  assert.deepEqual(list.items.map(item => item.category), ["produce", "alcohol", "other", "frozen"]);
  assert(list.warnings.some(warning => /Mystery ingredient: The product name.*near the end/.test(warning)));
  assert.equal(S.formatText(list).split("\n").at(-1), "Frozen peas 100 g");
});

test("new plans recover invalid categories per group while preserving strict legacy behavior", () => {
  const recipes = [recipe("a", ["2 onions", "100g feta"])];
  const plan = presentationPlan(recipes, [], ["vegetables", "dairy"]);
  const list = S.buildForShopping(recipes, plan);
  assert.deepEqual(list.items.map(item => item.category), ["dairy", "other"]);
  assert(list.warnings.some(warning => /Onions:.*category was missing or unrecognised/.test(warning)));
  const { cleanedSources, ...legacy } = plan;
  assert.throws(() => S.buildForShopping(recipes, legacy), /category/);
});

test("recovered AI merge warnings identify differing forms, sizes, varieties and optional status", () => {
  for (const [lines, reason] of [
    [["1 red onion", "1 yellow onion"], /varieties or product types/],
    [["1 small garlic clove", "1 garlic clove"], /sizes differ/],
    [["1 tsp dried parsley", "1 tsp fresh parsley"], /product forms differ/],
    [["1 tsp salt, optional", "1 tsp salt"], /optional.*required/],
    [["1 onion", "1 carrot"], /different ingredients/]
  ]) {
    const recipes = [recipe("a", lines)], sources = S.prepare(recipes).sources;
    const list = allSourcesList(recipes, { groups: [{ name: sources[0].name, sourceIds: sources.map(source => source.id), category: "produce" }] });
    assert.equal(list.items.length, 2);
    assert.equal(list.recoveredGroups, true);
    const warning = list.warnings.find(warning => /suggested match was kept separate/.test(warning));
    assert.match(warning, reason);
    assert(warning.toLowerCase().includes(sources[0].name.toLowerCase()));
  }
});

test("new cleanup plans validate original anchors and complete unique source coverage", () => {
  const recipes = [recipe("a", ["2 ONOINS, diced", "1 lemon"])];
  const plan = presentationPlan(recipes, [["s1", "2 onions"]]);
  assert.equal(S.buildForShopping(recipes, plan).cleanedCount, 1);
  assert.throws(() => S.buildForShopping(recipes, { ...plan, groups: [{ ...plan.groups[0], name: "onions" }, plan.groups[1]] }), /unrecognised/);
  assert.throws(() => S.buildForShopping(recipes, { ...plan, cleanedSources: [...plan.cleanedSources, ...plan.cleanedSources] }), /duplicated/);
  assert.throws(() => S.buildForShopping(recipes, { ...plan, cleanedSources: [{ sourceId: "s99", text: "2 onions" }] }), /changed/);
  assert.throws(() => S.buildForShopping(recipes, { ...plan, groups: [plan.groups[0]] }), /left out/);
});

test("safe post-cleanup combining respects optional, alternative, form and size boundaries", () => {
  const recipes = [recipe("a", ["1 ONOIN, optional", "1 onion", "1 large ONOIN", "1 small onion", "1 tbsp MINT or parsley", "1 tbsp mint", "1 tsp dried PARSLEY", "1 tsp fresh parsley"])];
  const list = S.buildForShopping(recipes, presentationPlan(recipes, [
    ["s1", "1 onion, optional"], ["s3", "1 large onion"], ["s5", "1 tbsp mint or parsley"], ["s7", "1 tsp dried parsley"]
  ]));
  assert.equal(list.items.length, 8);
  assert.equal(list.cleanedCount, 4);
  assert.deepEqual(list.items.flatMap(item => item.sourceIds).sort(), S.prepare(recipes).sources.map(source => source.id).sort());
});

test("similar spellings and non-Latin names cannot be replaced or stripped by cleanup", () => {
  for (const [original, proposed] of [
    ["200g barley", "200g parsley"], ["100g beet", "100g beef"],
    ["200g 豆腐", "200g 鸡肉"], ["200g flour", "200g flour豆腐"],
    ["٢٠٠g 豆腐", "٣٠٠g 豆腐"], ["1 🌶️", "1 🥕"],
    ["100g chickpeas (drained)", "100g chickpeas"],
    ["100g cream (35% fat)", "100g cream (35 fat)"],
    ["100g 80/20 beef mince", "100g 4 beef mince"]
  ]) {
    const recipes = [recipe("a", [original])], basic = S.buildForShopping(recipes);
    const list = S.buildForShopping(recipes, presentationPlan(recipes, [["s1", proposed]]));
    assert.equal(list.cleanedCount, 0, original + " -> " + proposed);
    assert.equal(list.items[0].text, basic.items[0].text, original);
    assert(list.warnings.some(warning => /suggested cleanup was not used/.test(warning)), original);
  }
});

test("AI groups cannot merge different meats, fish, cheeses or poorly recognised ingredients", () => {
  for (const lines of [
    ["100g chicken", "100g beef"], ["100g salmon", "100g tuna"],
    ["100g beet", "100g beef"], ["100g barley", "100g parsley"],
    ["100g Cheddar cheese", "100g mozzarella cheese"]
  ]) {
    const recipes = [recipe("a", lines)], plan = presentationPlan(recipes);
    plan.groups[0].sourceIds.push("s2"); plan.groups.splice(1, 1);
    assert.throws(() => S.build(recipes, plan), /separate/);
    const list = S.buildForShopping(recipes, plan);
    assert.equal(list.items.length, 2, lines.join(" / "));
    assert(list.warnings.some(warning => /suggested match was kept separate/.test(warning)));
    assert.deepEqual(list.items.flatMap(item => item.sourceIds).sort(), ["s1", "s2"]);
  }
});

test("dual-amount warnings name bracketed Unicode fractions as well as digits", () => {
  for (const text of ["30g flour (¼ cup)", "About 60ml olive oil (¼ cup)", "237ml white wine (1 cup, very optional)"]) {
    const list = make(text);
    assert.equal(list.items[0].text, text);
    assert(list.warnings.some(warning => /both a main amount and an additional amount in brackets/.test(warning)), text);
  }
});

test("x is limited to whole implicit counts, including ranges and mixed-unit quantity parts", () => {
  const list = make(["2 onions", "½ cucumber", "Juice of ½ lemon", "200g feta", "2 cloves garlic", "2 x 400g tins tomatoes", "about 2 carrots", "1–2 courgettes", "½–1 aubergine", "2 apples", "300g apples"]);
  assert.deepEqual(list.items.map(item => item.text), [
    "Onions x2", "Cucumber ½", "Lemon (juice) ½", "Feta 200 g", "Garlic 2 cloves", "Tomatoes 2 tins (400 g each)",
    "Carrots about 2", "Courgettes x1–2", "Aubergine ½–1", "Apples x2 + 300 g"
  ]);
  assert.equal(single("½ cucumber", "½ cucumber").text, "Cucumber x1");
  assert.equal(single("1.5 onions").text, "Onions 1½");
  assert.equal(S.formatText(list), list.items.map(item => item.text).join("\n"));
});

test("missing and unmeasured amounts show only names and meaningful qualifiers without warnings", () => {
  const recipes = [recipe("a", ["Sugar", "A little milk", "Extra feta", "Parsley, to taste", "Coriander, optional", "Juice of lemon"])];
  const list = S.buildForShopping(recipes);
  assert.deepEqual(new Set(list.items.map(item => item.text)), new Set(["Sugar", "Milk", "Feta", "Parsley", "Coriander (optional)", "Lemon (juice)"]));
  assert(list.items.every(item => item.quantity === ""));
  assert.deepEqual(list.warnings, []);
  assert(!S.formatText(list).includes("amount not specified"));
});

test("unquantified wordy or composite lines do not trigger an ambiguous-amount warning", () => {
  const lines = ["Sugar, if the tomatoes aren’t sweet enough", "cheese for garnish (feta is traditional, I used gorgonzola)", "mint and parsley"];
  const list = S.buildForShopping([recipe("a", lines)]);
  assert.deepEqual(list.items.map(item => item.text).sort(), ["Cheese (feta or gorgonzola)",lines[0],lines[2]].sort());
  assert.deepEqual(list.items.flatMap(item=>item.sources.map(s=>s.originalText)).sort(),[...lines].sort());
  assert(!list.warnings.some(warning => /amount|quantity|could not be parsed/.test(warning)));
  assert.equal(list.sourceCount, 3);
});

test("grocery wording and clipboard keep the product, with the cook's examples in sources", () => {
  const lines=["1 × 400g tin chickpeas, drained and dried","1 14 oz (400g) can chickpeas","1 bunch green onions (any onion is fine)",
    "1½ cups finely sliced spring onions (scallions)","spices (I used whole cumin and fennel seeds, smoked paprika and black pepper)",
    "3 tbsp chilli crisp oil*, plus extra to serve","Fresh herb for garnish (I used mint)"];
  const list=S.buildForShopping([recipe("supper",lines)]);
  assert.equal(list.items.length,5);
  const clip=S.formatText(list);
  assert.match(clip,/2 tins \(400 g each\)/);
  assert.match(clip,/Spring onions 1 bunch \+ 1½ cups/);
  assert.doesNotMatch(clip,/\*|I used|any onion is fine/);
  assert.match(clip,/Spices of choice/);
  assert.deepEqual(list.items.flatMap(row=>row.sources.map(s=>s.originalText)).sort(),[...lines].sort());
});

test("mixed measured and unmeasured sources hide incomplete totals but retain arithmetic and every source", () => {
  const recipes = [recipe("a", ["200g sugar", "Sugar", "1 tbsp milk, plus more", "2 tbsp milk"])];
  const list = S.buildForShopping(recipes), sugar = list.items.find(item => item.name === "Sugar"), milk = list.items.find(item => item.name === "Milk");
  assert.equal(sugar.text, "Sugar"); assert.equal(sugar.quantity, "");
  assert.equal(sugar.amounts[0].quantity.min, 200); assert.equal(sugar.sources.length, 2);
  assert.equal(milk.text, "Milk"); assert.equal(milk.quantity, "");
  assert.equal(milk.amounts[0].quantity.min, 3); assert.equal(milk.sources.length, 2);
  assert.deepEqual(list.warnings, []);
  assert.deepEqual(list.items.flatMap(item => item.sourceIds).sort(), ["s1", "s2", "s3", "s4"]);
});

test("a new kitchen assumes only plain water and respects the user's specific staples", () => {
  const foods = ["Salt", "Freshly ground black pepper", "2 tbsp olive oil", "2 onions, chopped",
    "200 g basmati rice", "2 × 400g tins of chickpeas", "1 pepper", "Rice flour", "Sparkling water", "Coconut water"];
  const recipes = [recipe("a", [...foods, "250 ml cold tap water", "Boiling water for the pasta"])];
  assert.deepEqual(S.prepareForShopping(recipes).sources.map(source => source.text),foods);
  const staples = ["black pepper","Olive oil","onion","basmati rice","tinned chickpeas"];
  assert.deepEqual(S.prepareForShopping(recipes,staples).sources.map(source => source.text),
    ["Salt","1 pepper","Rice flour","Sparkling water","Coconut water"]);
  assert.equal(S.buildForShopping(recipes,undefined,staples).omittedSourceCount,7);
  assert.equal(S.prepareForShopping(recipes,[]).sources.length,foods.length);
});

test("a saved pasta staple covers its dry form and preserves distinct products on the list", () => {
  const otherFoods = ["250 g fresh spaghetti","1 spaghetti squash","200 g gluten-free spaghetti","20 g dried mushrooms"];
  const dryPasta = ["350 g dried spaghetti","350g spaghetti (dried)","350 g spaghetti, dry","200g (7 oz) spaghetti","100g dry penne"];
  const recipes = [recipe("pasta",[...dryPasta,...otherFoods])];
  const staples = ["Spaghetti","penne","mushrooms"];
  assert.deepEqual(S.prepareForShopping(recipes,staples).sources.map(source => source.originalText),otherFoods);
  assert.equal(S.buildForShopping(recipes,undefined,staples).omittedSourceCount,dryPasta.length);
  assert.equal(S.buildForShopping(recipes).omittedSourceCount,0);
  assert.equal(S.stapleMatcher(["dried spaghetti"])("350 g spaghetti"),"dried spaghetti");
});

test("salt and pepper are individually configurable even on a shared recipe line", () => {
  const recipes = [recipe("a",["Salt and pepper","olive oil or butter"])];
  assert.deepEqual(S.prepareForShopping(recipes,["salt","olive oil"]).sources.map(s => s.text),["Pepper","olive oil or butter"]);
  assert.deepEqual(S.prepareForShopping(recipes,["salt and pepper","olive oil","butter"]).sources,[]);
  assert.equal(S.isOmittedStaple("Salt"),false);
  assert.equal(S.isOmittedStaple("1 cup cold water"),true);
});

test("staple omission preserves fresh peppers, other foods, flavoured waters and retained composite ingredients", () => {
  const lines = [
    "1 pepper", "2 peppers", "200g peppers", "200g pepper", "1 red pepper", "1 green pepper", "2 bell peppers", "1 poblano pepper", "1 fresh pepper",
    "1 chilli", "1 tsp chilli flakes", "1 tsp cayenne pepper", "Pepper sauce", "Salted butter", "100g butter", "2 tbsp ghee", "200g salt cod", "100g salt pork",
    "200ml coconut milk", "200ml coconut water", "1 tsp rose water", "1 tsp rosewater", "1 tsp orange-blossom water", "1 tin water chestnuts", "Watercress",
    "1 tin tuna in olive oil", "100g oil-packed tomatoes", "2 onions in olive oil", "Garlic, oil", "Olive oil, garlic", "Salt and flour",
    "1 tbsp olive oil + 1 garlic clove", "olive oil, chilli flakes and a garlic clove for garnish", "Butter or olive oil", "Water or stock", "Salt (or flour)"
  ];
  for (const line of lines) {
    const staples = ["salt","black pepper","oil","olive oil"];
    const recipes = [recipe("a", [line])], shopping = S.prepareForShopping(recipes,staples), list = S.buildForShopping(recipes,undefined,staples);
    assert.equal(shopping.sources.length, 1, line);
    assert.equal(shopping.omittedSourceCount, 0, line);
    assert.equal(list.sourceCount, 1, line);
    assert.equal(list.items[0].sources[0].originalText, line);
    assert.equal(list.items[0].sources[0].text, line);
  }
});

test("filtered preparation and AI validation preserve stable original IDs and complete eligible coverage", () => {
  const recipes = [recipe("a", ["Salt", "2 ONOINS, chopped", "2 tbsp olive oil", "Water", "½ cucumber", "Salt and black pepper", "200g feta"])];
  const staples = ["salt","black pepper","olive oil"];
  const original = structuredClone(recipes), generic = S.prepare(recipes), shopping = S.prepareForShopping(recipes,staples);
  assert.deepEqual(shopping.sources.map(source => source.id), ["s2", "s5", "s8"]);
  assert.equal(shopping.omittedSourceCount, 5);
  assert.deepEqual(shopping.sources, generic.sources.filter(source => ["s2", "s5", "s8"].includes(source.id)));
  const plan = { groups: shopping.sources.map(source => ({ name: source.name, sourceIds: [source.id], category: source.id === "s8" ? "dairy" : "produce", categoryReason: "" })), cleanedSources: [{ sourceId: "s2", text: "2 onions" }] };
  const list = S.buildForShopping(recipes, plan, staples);
  assert.deepEqual(list.items.map(item => item.text), ["Onions x2", "Cucumber ½", "Feta 200 g"]);
  assert.equal(list.sourceCount, 3); assert.equal(list.omittedSourceCount, 5);
  assert.deepEqual(list.items.flatMap(item => item.sourceIds), ["s2", "s5", "s8"]);
  assert.deepEqual(recipes, original);
  assert.throws(() => S.buildForShopping(recipes, { ...plan, groups: plan.groups.slice(1) }, staples), /left out/);
  assert.throws(() => S.buildForShopping(recipes, { ...plan, groups: [{ ...plan.groups[0], sourceIds: ["s1"] }, ...plan.groups.slice(1)] }, staples), /changed/);
  assert.throws(() => S.buildForShopping(recipes, { ...plan, cleanedSources: [{ sourceId: "s3", text: "2 tbsp olive oil" }] }, staples), /changed/);
});

test("all-staples lists are explicitly empty without claiming AI matching or categories", () => {
  const recipes = [recipe("a", ["Salt and black pepper", "2 tbsp olive oil", "250ml water"])], before = structuredClone(recipes);
  const staples = ["salt","black pepper","olive oil"];
  const prepared = S.prepareForShopping(recipes,staples), list = S.buildForShopping(recipes,undefined,staples);
  assert.deepEqual(prepared.sources, []); assert.equal(prepared.omittedSourceCount, 4);
  assert.deepEqual(list.items, []); assert.deepEqual(list.warnings, []);
  assert.equal(list.sourceCount, 0); assert.equal(list.omittedSourceCount, 4);
  assert.equal(list.planApplied, false); assert.equal(list.aiCategoriesApplied, false); assert.equal(list.categoriesApplied, false);
  assert.equal(list.cleanedCount, 0); assert.equal(list.uncategorizedCount, 0);
  assert.deepEqual(list.recipeTitles, ["Recipe a"]);
  assert.equal(S.formatText(list), "");
  assert.deepEqual(recipes, before);
  assert.equal(S.prepare(recipes).sources.length, 4);
});

test("cleanup uses the current unticked list and keeps source quantities and manual staples", () => {
  const original = S.buildForShopping([
    recipe("soup", ["1 onion", "2 carrots", "salt"]),
    recipe("stew", ["2 onions", "100 g mushrooms"])
  ],undefined,["salt"]);
  const rows = original.items.filter(item => !item.text.toLowerCase().includes("mushroom"));
  rows.find(item => item.text.toLowerCase().includes("carrot")).have = true;
  rows.push({ text: "5 leeks", sources: [] }, { text: "salt", sources: [] }, { text: "a few bananas", sources: [] });
  const before = structuredClone(rows);
  const prepared = S.prepareListCleanup(rows);
  assert.deepEqual(prepared.sources.map(source => source.text), ["1 onion", "2 onions", "5 leeks", "salt", "a few bananas"]);
  const [onion, otherOnion, leek, salt, bananas] = prepared.sources;
  const list = S.buildShoppingItems(prepared, {
    groups: [[onion, otherOnion], [leek], [bananas], [salt]].map(group => ({
      name: group[0].name, sourceIds: group.map(source => source.id),
      category: group[0] === salt ? "cupboard" : "produce", categoryReason: ""
    })),
    cleanedSources: []
  });
  assert.deepEqual(list.items.map(item => item.quantity), ["3", "5", "", ""]);
  assert.deepEqual(list.items[0].sources.map(source => source.recipeId), ["soup", "stew"]);
  assert.equal(list.items[2].text, "a few bananas");
  assert.equal(list.items[3].text.toLowerCase(), "salt");
  assert.deepEqual(rows, before);
});

test("adds butter by its stated weight and recognises compound garlic & ginger paste", () => {
  const butter = single("113g butter (1 stick)", "80g butter");
  assert.equal(butter.quantity, "193 g");
  assert.equal(butter.sources[0].originalText, "113g butter (1 stick)");
  assert.equal(single("2 tbsp garlic & ginger paste", "2 tbsp garlic & ginger paste").quantity, "4 tbsp");
});

test("post-AI cleanup combines split garlic clove ranges and keeps fresh garlic with produce", () => {
  for (const lines of [
    ["7–10 cloves of garlic","2 cloves of garlic cloves"],
    ["Garlic 7 to 10 cloves","Garlic cloves 2 cloves"],
    ["Garlic 7–10 cloves","Garlic clothes 2 cloves"]
  ]) {
    const prepared = S.prepareListCleanup(["500 g rice",...lines,"2 carrots","1 tsp garlic powder","1 jar garlic paste","100 g frozen garlic"].map(text=>({text})));
    const categories = ["cupboard","cupboard","other","produce","cupboard","cupboard","frozen"];
    const groups = prepared.sources.map((s,i)=>({name:s.name,sourceIds:[s.id],category:categories[i]}));
    const result = S.buildShoppingItems(prepared,{groups,cleanedSources:[]});
    assert.deepEqual(result.items.map(item=>item.category),["produce","produce","cupboard","cupboard","cupboard","frozen"]);
    assert.equal(result.items[0].text,"Garlic 9–12 cloves");
    assert.deepEqual(result.items[0].sourceIds,["s2","s3"]);
    assert.deepEqual(result.items[0].sources.map(s=>s.text),lines);
    assert.equal(result.items[1].text,"Carrots x2");
    assert.equal(result.uncategorizedCount,0);
  }
});

test("celery sticks and stalks use a shopping count and distinguish heads, bunches and seeds", () => {
  for (const text of ["1-2 celery stalks","1–2 sticks of celery","1–2 celery sticks","Celery x1–2"]) {
    const prepared = S.prepareListCleanup([{text}]);
    const source = prepared.sources[0];
    const result = S.buildShoppingItems(prepared,{groups:[{name:source.name,sourceIds:[source.id],category:"cupboard"}],cleanedSources:[]});
    assert.equal(result.items[0].text,"Celery x1–2");
    assert.equal(result.items[0].category,"produce");
  }
  const list = S.buildForShopping([recipe("soup",["1 stick of celery","1–2 celery stalks","1 head of celery","1 bunch celery","1 tsp celery seeds"])]);
  assert.equal(list.items[0].text,"Celery x2–3 + 1 head + 1 bunch");
  assert.equal(list.items[1].text,"Celery seeds 1 tsp");
});

function productShopping(specs) {
  const lines = specs.flatMap(product => product.lines.map(([text]) => ({text})));
  const prepared = S.prepareListCleanup(lines);
  let i = 0;
  const products = specs.map(({name,category,lines}) => ({
    name,category,parts:lines.map(([,amount,unit=""]) => ({id:prepared.sources[i++].id,amount,unit}))
  }));
  return S.buildShoppingItems(prepared,{products});
}

test("semantic cleanup groups by the purchase, traces repeated sources and uses quoted quantities in either order", () => {
  const list = productShopping([
    {name:"Garlic paste",category:"cupboard",lines:[["Garlic paste 2 tsp","2","tsp"]]},
    {name:"Garlic",category:"produce",lines:[["7–10 cloves of garlic","7–10","cloves"],["Garlic clothes 2 cloves","2","cloves"]]},
    {name:"Celery",category:"produce",lines:[["1–2 celery sticks","1–2","sticks"]]},
    {name:"Fresh rocket",category:"produce",lines:[["2 cups rocket leaves","2","cups"],["baby arugula, 1 cup","1","cup"],["baby arugula, 1 cup","1","cup"]]},
    {name:"Greek yoghurt",category:"dairy",lines:[["half a tub of Greek yoghurt","half","tub"],["Greek yogurt 100g","100","g"]]},
    {name:"Frozen greens",category:"frozen",lines:[["500 g frozen mixed greens","500","g"]]}
  ]);
  assert.deepEqual(list.items.map(i => i.text),["Garlic · 9–12 cloves","Celery · 1–2 sticks","Fresh rocket · 4 cups","Greek yoghurt · ½ tub + 100 g","Garlic paste · 2 tsp","Frozen greens · 500 g"]);
  assert.equal(list.items[2].sources.length,3);
  assert.deepEqual(list.warnings,[]);
  assert.equal(S.formatText(list),list.items.map(r => r.text).join("\n"));
});

test("semantic cleanup never turns a partial, missing or invented amount into the total", () => {
  for (const [text,amount,unit] of [
    ["Garlic 7–10 cloves","7","cloves"],["12 apples","2",""],["200 g flour","200","kg"],
    ["100 g flour plus extra","100","g"],["1–2 bags (400 g each) of greens","1–2","bags"],
    ["a handful of peas",null,""],["some thyme","", ""],["papaya","a",""],["250 g spinach","250",""]
  ]) {
    assert.equal(productShopping([{name:"Shopping item",category:"produce",lines:[[text,amount,unit]]}]).items[0].text,text);
  }
  const list = productShopping([{name:"Greek yoghurt",category:"dairy",lines:[["250 g Greek yoghurt","250","g"],["Greek yoghurt","",""]]}]);
  assert.equal(list.items[0].text,"Greek yoghurt · 250 g + an unspecified amount");
});

test("semantic cleanup handles cookbook equivalents, printed pack sizes and unresolved alternatives", () => {
  const list = productShopping([
    {name:"Butter",category:"dairy",lines:[["113g butter (1 stick)",null],["80 g butter","80","g"]]},
    {name:"Tinned tomatoes",category:"cupboard",lines:[["2 × 400g tins chopped tomatoes",null],["1 tin (800 g) chopped tomatoes",null]]},
    {name:"Flatbreads or pittas",category:"bread_eggs",lines:[["4 flatbreads or pittas","4"]]}
  ]);
  assert.deepEqual(list.items.map(r => r.text),["Butter · 193 g","4 flatbreads or pittas","Tinned tomatoes · 2 tins (400 g each) + 1 tin (800 g each)"]);
});

test("final plan cleanup uses purchase amounts, keeps recipe provenance and exports shop labels", () => {
  const ingredient = text => ({ recipeTitle:"Soup", originalText:text });
  const onion = "2 onions, finely chop them for the sauce";
  const herb = "a handful of parsley, chop just before serving";
  const rows = [
    {text:"onions for both meals",purchaseInputs:[onion,"1 onion sliced"].map(text=>({text,sources:[ingredient(text)]}))},
    {text:"100 g flour",sources:[ingredient("350 g flour")]},
    {text:herb,sources:[ingredient(herb)]},
    {text:"2 tins of chopped tomatoes",have:true}
  ];
  const prepared = S.prepareListCleanup(rows,true);
  assert.deepEqual(prepared.sources.map(s=>s.text),[onion,"1 onion sliced","100 g flour",herb]);
  assert.equal(prepared.sources[2].recipeSources[0].text,"100 g flour");
  assert.equal(prepared.sources[2].recipeSources[1].originalText,"350 g flour");
  assert.deepEqual(S.prepareListCleanup(rows,true,3).sources.map(s=>s.text),["onions for both meals","100 g flour",herb]);
  const part = (id,amount,unit,shoppingLine) => ({id,amount,unit,shoppingLine});
  const cleaned = S.buildShoppingItems(prepared,{products:[
    {name:"Onions",category:"produce",parts:[part("s1","2","","2 onions"),part("s2","1","","1 onion")]},
    {name:"Flour",category:"cupboard",parts:[part("s3","100","g","100 g flour")]},
    {name:"Parsley",category:"produce",parts:[part("s4",null,"","a handful of parsley")]}
  ]});
  assert.equal(S.formatText(cleaned),"Onions · x3\na handful of parsley\nFlour · 100 g");
  assert.equal(cleaned.items[0].sources[0].recipeSources[0].originalText,onion);
});

test("an unsafe shop label exposes the original in details without exporting instructions or a guessed amount", () => {
  const text = "2 bags (400 g each) of frozen greens, finely chop before serving";
  const prepared = S.prepareListCleanup([{text}]);
  const cleaned = S.buildShoppingItems(prepared,{products:[{name:"Frozen greens", category:"frozen",
    parts:[{id:"s1",amount:"2",unit:"kg",shoppingLine:"2 kg frozen greens"}]}]});
  assert.equal(S.formatText(cleaned),"Frozen greens · check quantity");
  assert.deepEqual(cleaned.warnings,["Frozen greens: check the original ingredient in the item details."]);
  assert.equal(cleaned.items[0].sources[0].text,text);
});

test("a choice of cooking methods and a product-first count make one supermarket purchase across recipes", async () => {
  const {groupAssignments} = await import("../shared/shopping-products.mjs");
  const long = "1 medium onion, roughly chopped (or finely diced if you don't want to blend the sauce";
  const short = "Onion: 1";
  for (const line of [long,long + ")"]) {
    const prepared = S.prepareForShopping([recipe("sauce",[line]),recipe("soup",[short])]);
    const [first,second] = prepared.sources;
    assert.deepEqual(prepared.sources.map(s=>[s.quantity?.min,s.alternative]),[[1,false],[1,false]]);
    for (const [amount,unit] of [["1",""],[null,""],["",""],["1","medium"]]) {
      const plan = groupAssignments({
        a:{name:"Medium onions",category:"produce",amount,unit,shoppingLine:"1 medium onion"},
        b:{name:"Onion",category:"produce",amount:"1",unit:"",shoppingLine:"1 onion"}
      },["a","b"],[first,second],true);
      const result = S.buildShoppingItems(prepared,plan);
      assert.equal(S.formatText(result),"Onions · x2 (1 medium)");
      assert.deepEqual(result.warnings,[]);
      assert.deepEqual(result.items[0].sources.map(s=>s.originalText),[line,short]);
    }
  }
});

test("purchase counts keep ingredient alternatives, approximate measures and buying forms distinct", () => {
  for (const text of ["1 medium onion, chopped (or 2 shallots)", "1 onion, chopped (or diced tomatoes)",
    "1 onion, sliced or diced if you prefer, or a leek", "1 onion or leek, sliced or diced"]) {
    assert.equal(S.parseIngredient(text).alternative,true,text);
  }
  assert.equal(S.parseIngredient("1 pepper, sliced or diced if you prefer").alternative,false);
  assert.equal(S.parseIngredient("Red peppers: 1–2").quantity.max,2);
  assert.equal(S.parseIngredient("Greek yoghurt: 100 g").unit.key,"g");
  assert.equal(S.parseIngredient("For the sauce: 1 onion").quantity,null);
  assert.equal(S.parseIngredient("roughly 1 medium onion").quantity.approximate,true);
  const list = productShopping([
    {name:"Red onions",category:"produce",lines:[["1 medium red onion","1"]]},
    {name:"Onions",category:"produce",lines:[["Onion: 1","1"]]},
    {name:"Frozen onions",category:"frozen",lines:[["100 g frozen onions","100","g"]]}
  ]);
  assert.equal(list.items.length,3);
});
