const test = require("node:test");
const assert = require("node:assert/strict");
const M = require("./meal-model.js");
const recipe = (title, ...items) => ({ id:title,title,servings:"2",ingredients:[{items}] });
const book = M.catalogue([recipe("Pie","1 aubergine","100g feta"),recipe("Flatbreads","2 aubergines","200g feta")]);
const results = (meals, raw) => M.decisions(meals,M.localPantry(raw));
test("allocate stock once across nights, retain unknown quantities and recipe provenance", () => {
  for (const [raw,status,text] of [["2 aubergines","buy","1 aubergine"],["3 aubergines","covered","3 aubergine"],["aubergines","check","3 aubergine"]]) {
    const [row] = results(book,raw);
    assert.equal(row.status,status);assert.match(row.text,new RegExp(text));
    assert.deepEqual(row.sources.map(s=>s.recipeTitle),["Pie","Flatbreads"]);
  }
  const meals = results(book,"100g feta");
  assert.equal(meals[1].text,"200 g feta");
  const check = results(book,"half a block of feta")[1];
  assert.equal(check.status,"check"); assert.equal(check.required,"300 g feta");
  assert.equal(check.pantryNote,"half a block of feta");
  assert.notEqual(results(book.slice(0,1),"half a block of feta")[1].signature,check.signature);
});
test("ranges, equivalent units and explicit packs have evidence, vague volumes and alternatives need checking", () => {
  const rows = results(M.catalogue([recipe("Dinner","4–6 garlic cloves","120g Greek yoghurt","1 × 400g tin chickpeas","mint or parsley","salt","1 tsp olive oil")]),
    "3 cloves garlic, half a tub of Greek yoghurt, 2 x 200g tins chickpeas, mint");
  assert.equal(rows[0].text,"1–3 cloves of garlic");
  assert.deepEqual(rows.map(r=>r.status),["buy","check","covered","check","staple","staple"]);
  assert.equal(results(M.catalogue([recipe("Dinner","4–6 garlic cloves")]),"a bulb of garlic")[0].status,"check");
});
test("demand with unquantified extra, optional ingredients, and product forms stays visible", () => {
  const rows = results(M.catalogue([recipe("Dinner","100g butter","butter","10g fresh coriander","1 tsp ground coriander","10g feta, optional")]),"100g butter, 10g fresh coriander");
  assert.deepEqual(rows.map(r=>r.status),["check","covered","buy","buy"]);
  assert.match(rows.at(-1).name,/optional/);
});
test("reuse actual known stock, never multiply a vague match, schedule urgent produce first", () => {
  const meals = M.catalogue([recipe("Mushroom risotto","mushrooms, roughly chopped","rice"),recipe("Mushroom soup","500g mushrooms","milk"),recipe("Spinach bake","spinach","milk")]);
  const menu = M.recommend(meals,M.localPantry("spinach to use up, a bag of mushrooms"),2);
  assert.equal(menu[0].title,"Spinach bake");
  const three = M.recommend([...book,...meals],M.localPantry("3 aubergines"),2);
  assert.deepEqual(new Set(three.map(m=>m.title)),new Set(["Flatbreads","Pie"]));
});
test("fill nights, honor locks and swaps, and search a catalogue larger than shopping selection limits", () => {
  const recipes = Array.from({length:100},(_,i)=>recipe("Dinner "+i,i===99 ? "400g paneer" : "100g rice"));
  const meals=M.catalogue(recipes), pantry=M.localPantry("400g paneer");
  const week=M.recommend(meals,pantry,7,new Map([[2,"Dinner 4"]]),new Map([[0,"Dinner 3"]]));
  assert.equal(week.length,7);assert.equal(new Set(week.map(r=>r.id)).size,7);
  assert(week.some(m=>m.id==="Dinner 99"));assert.equal(week[2].id,"Dinner 4");assert.notEqual(week[0].id,"Dinner 3");
  assert.equal(M.recommend(meals.slice(0,1),[],4).length,4);
  assert.deepEqual(M.recommend([],[],3),[]);
});
test("a semantic-only match can rank a dinner but never silently covers a different product", () => {
  const hints = new Map([["2 onions",{name:"potatoes",role:"main",perishable:true}]]);
  const meals = M.catalogue([recipe("Stew","2 onions")],hints);
  assert.equal(results(meals,"2 potatoes")[0].status,"check");
});
test("alternatives keep their complete source wording on one shopping row", () => {
  const choices = ["4 flatbreads or pittas","fresh mint and/or parsley","parmesan or pecorino cheese"];
  const rows = results(M.catalogue([recipe("Dinner",...choices)]),"a tomato");
  assert.deepEqual(rows.map(r=>r.text),choices);
  assert(rows.every(r => r.status === "buy" && r.sources[0].originalText === r.text));
});
test("a package weight cannot guarantee the same drained weight", () => {
  const menu=M.catalogue([recipe("Dinner","400g tinned chickpeas, drained")]);
  const [row]=results(menu,"1 x 400g tin chickpeas");
  assert.equal(row.status,"check");
  assert.match(row.required,/drained weight/);
});


test("whole lemons cover related forms jointly, while bottled juice cannot make wedges", () => {
  const meals = M.catalogue([recipe("Pie","Lemon wedges"),recipe("Sauce","1½ Lemon juice")]);
  const rows = results(meals,"1 lemon");
  assert.equal(rows.length,1);
  assert.equal(rows[0].status,"check");
  assert.equal(rows[0].pantryNote,"1 lemon");
  assert.deepEqual(rows[0].sources.map(s=>s.day),[0,1]);
  const separate = results(meals,"bottled lemon juice");
  assert.equal(separate.length,2);
  assert.equal(separate[0].status,"buy");
});

test("shared purchases count once on the night they first need buying", () => {
  const meals = M.catalogue([recipe("First","1 aubergine","100g chickpeas","1 onion","Salt and black pepper"),
    recipe("Second","2 aubergines","200g chickpeas","1 tbsp olive oil","2–4 tbsp Cold water","2 bell peppers")]);
  const pantry = M.localPantry("2 aubergines, a couple of onions");
  pantry[0].urgent = true;
  const rows = M.decisions(meals,pantry);
  assert.equal(rows.find(r => r.name === "onions").status,"covered");
  assert.equal(rows.find(r => r.name === "chickpeas").text,"300 g chickpeas");
  const overrides = new Map();
  assert.deepEqual(M.nightSummary(rows,0,pantry,overrides),{uses:"Uses aubergines (use soon), onions",purchases:1});
  assert.equal(M.nightSummary(rows,1,pantry,overrides).purchases,2);
  overrides.set(rows.find(r => r.name === "chickpeas").signature,"covered");
  assert.equal(M.nightSummary(rows,0,pantry,overrides).purchases,0);
  assert.equal(rows.filter(r => r.status === "staple").length,4);
  assert.equal(M.displayProduct("chive"),"chives");
  assert.equal(M.displayProduct("tinned chickpea"),"tinned chickpeas");
});

test("the measured juice across dinners can prove a shortfall even with extra unmeasured wedges", () => {
  const meals = M.catalogue([recipe("Flatbreads","Juice of ½ lemon","Lemon wedges"),recipe("Paneer","Juice of 1 lemon")],
    new Map([["Juice of ½ lemon",{name:"lemon juice"}],["Juice of 1 lemon",{name:"lemon juice"}]]));
  const [row] = results(meals,"1 lemon");
  assert.equal(row.status,"buy");
  assert.equal(row.text,"At least ½ lemon");
  assert.equal(row.exact,true);
  assert.equal(row.buyDay,1);
  assert.equal(row.sources.length,3);
  assert.equal(results(M.catalogue([recipe("Paneer","2 tbsp rapeseed (canola) oil")]),"garlic")[0].status,"staple");
});
