"use strict";
const test = require("node:test");
const assert = require("node:assert/strict");
const vm = require("node:vm");
const fs = require("node:fs");
const S = require("./shopping.js");

const recipe = (id, items) => ({ id, title: "Recipe " + id, ingredients: [{ title: "Main", items }] });
const make = (...lines) => S.build(lines.map((items, i) => recipe("r" + i, typeof items === "string" ? [items] : items)));
const single = (...lines) => { const result = make(...lines); assert.equal(result.items.length, 1); return result.items[0]; };
const mergedPlan = (recipes, name) => ({ groups: [{ name, sourceIds: S.prepare(recipes).sources.map(source => source.id) }] });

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

test("extra and unknown amounts are retained alongside measured amounts", () => {
  assert.equal(single("1–1½ tbsp pomegranate molasses", "Extra pomegranate molasses").quantity, "1–1½ tbsp + extra");
  assert.equal(single("2 tbsp oil", "Oil").quantity, "2 tbsp + an unspecified amount");
  assert.equal(single("1 tbsp milk, plus more", "2 tbsp milk").quantity, "3 tbsp + more");
});

test("unquantified salt-and-pepper splits safely while shared handfuls do not", () => {
  const list = make(["Salt and black pepper", "Pinch of salt", "1 handful mint and parsley"]);
  assert.equal(list.sourceCount, 4);
  assert.equal(list.items.length, 3);
  assert.equal(list.items[0].quantity, "1 pinch + an unspecified amount");
  assert.equal(list.items[1].name, "Black pepper");
  assert.equal(list.items[0].sources[0].originalText, "Salt and black pepper");
  assert.match(list.items[2].text, /mint and parsley/i);
});

test("lemon juice and zest retain usage instead of assuming an extra whole fruit", () => {
  const list = make(["Juice of ½ lemon", "Zest of 1 lemon", "Lemon wedges"]);
  assert.equal(list.items.length, 3);
  assert.match(list.items[0].text, /½ \(juice\)/);
  assert.match(list.items[1].text, /1 \(zest\)/);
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
  assert.deepEqual(list.items.map(item => item.text), ["Onions — 5", "Tomatoes — 3", "Carrot — 1"]);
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
  assert(list.items.some(item => item.text === "Feta — 100–150 g"));
  assert(list.items.some(item => item.text === "Pomegranate molasses — 1–1½ tbsp + extra"));
});

test("exports one editable item line each and can omit checked rows", () => {
  const list = make(["2 onions", "1 lemon"]);
  assert.equal(S.formatText(list), "Onions — 2\nLemon — 1");
  assert.equal(S.formatText(list, { title: "Shopping list", omitIds: [list.items[0].id] }), "Shopping list\n\nLemon — 1");
});

test("exports categorized items in shopping order and omits checked IDs after sorting", () => {
  const recipes = [recipe("a", ["300g frozen peas", "1 bottle wine", "100g rice", "6 eggs", "250g feta", "500g chicken", "2 onions"])];
  const categories = ["frozen", "alcohol", "cupboard", "bread_eggs", "dairy", "meat", "produce"];
  const list = S.build(recipes, { groups: S.prepare(recipes).sources.map((source, index) => ({ name: source.name, sourceIds: [source.id], category: categories[index] })) });
  assert.deepEqual(list.items.map(item => item.id), ["item-7", "item-6", "item-5", "item-4", "item-3", "item-2", "item-1"]);
  assert.equal(S.formatText(list), "Onions — 2\nChicken — 500 g\nFeta — 250 g\nEggs — 6\nRice — 100 g\nWine — 1 bottle\nFrozen peas — 300 g");
  assert.equal(S.formatText(list, { title: "Shopping list", omitIds: ["item-6", "item-2"] }), "Shopping list\n\nOnions — 2\nFeta — 250 g\nEggs — 6\nRice — 100 g\nFrozen peas — 300 g");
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
  assert.match(result.items.find(item => /celery seeds/i.test(item.text)).text, /Celery seeds — 1 tsp \(optional\)/);
  assert.match(S.formatText(result), /Frozen peas — 200 g$/);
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
