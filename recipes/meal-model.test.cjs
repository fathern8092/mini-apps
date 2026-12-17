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
  assert.deepEqual(rows.map(r=>r.status),["buy","check","covered","check","buy","buy"]);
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
    recipe("Second","2 aubergines","200g chickpeas","1 tbsp olive oil","2–4 tbsp Cold water","2 bell peppers")],undefined,["salt","black pepper","olive oil"]);
  const pantry = M.localPantry("2 aubergines, a couple of onions");
  pantry[0].urgent = true;
  const rows = M.decisions(meals,pantry);
  assert.equal(rows.find(r => r.name === "onions").status,"covered");
  assert.equal(rows.find(r => r.name === "chickpeas").text,"300 g chickpeas");
  const overrides = new Map();
  assert.deepEqual(M.nightSummary(rows,0,pantry,overrides),{uses:"Uses aubergines (use soon), onions, salt, black pepper",purchases:1});
  assert.equal(M.nightSummary(rows,1,pantry,overrides).purchases,2);
  overrides.set(rows.find(r => r.name === "chickpeas").signature,"covered");
  assert.equal(M.nightSummary(rows,0,pantry,overrides).purchases,0);
  assert.deepEqual(rows.filter(r => r.status === "staple").map(r => r.text),["salt","black pepper","olive oil"]);
  assert.equal(M.displayProduct("chive"),"chives");
  assert.equal(M.displayProduct("tinned chickpea"),"tinned chickpeas");
});

test("conversational pantry entries retain their wording, quantities and use-soon flags", () => {
  const pantry = M.localPantry("Got 2 carrots that are starting to go a bit soft. Also have a big punnet of mushrooms, chives on their last legs. In the cupboard I’ve got 3 or 4 tins of chickpeas, a pack of paneer (about 225g), a bit of butter left, plus a couple of onions and a jar of garlic and ginger paste");
  assert.deepEqual(pantry.map(s => s.key),["carrot","mushroom","chive","canned chickpea","paneer","butter","onion","garlic and ginger paste"]);
  assert.deepEqual(pantry.filter(s => s.urgent).map(s => s.key),["carrot","chive"]);
  assert.equal(pantry[0].amount.min,2);
  assert.equal(pantry[4].amount,null);
  assert.equal(pantry[6].amount.min,2);
  assert.equal(pantry[7].raw,"a jar of garlic and ginger paste");
  const meals = M.catalogue([recipe("Soup","2 carrots","100 g mushrooms","1 clove garlic","chives")]);
  assert.deepEqual([...M.matchedPantry(meals,pantry)].map(s=>s.key),["carrot","mushroom","chive"]);
  assert.equal(M.decisions(meals,pantry)[0].status,"covered");
});

test("household product names can match a recipe variety without promising an exact supply", () => {
  const meals = M.catalogue([recipe("Pasta","20 g salty crackers","20 g salted crunchy peanut butter","20 g unsalted butter","3 tbsp chilli crisp oil*, plus extra to serve")]);
  const rows = results(meals,"20 g peanut butter, 20 g butter, a jar of chilli crisp");
  assert.deepEqual(rows.map(row=>row.status),["buy","check","check","check"]);
  assert.equal(rows[3].text,"3 tbsp chilli crisp oil, plus extra to serve");
  assert.equal(rows[3].sources[0].originalText,"3 tbsp chilli crisp oil*, plus extra to serve");
});

test("shopping rows combine equivalent tins and report both spring onion measures", () => {
  const meals=M.catalogue([recipe("First","1 × 400g tin chickpeas, drained and dried","1 bunch green onions (any onion is fine)"),
    recipe("Second","1 14 oz (400g) can chickpeas","½ cup finely sliced spring onions (scallions)")]);
  const rows=results(meals,"2 tins of chickpeas");
  assert.deepEqual(rows.map(r=>r.text),["800 g tinned chickpeas","spring onions · 1 bunch + ½ cup"]);
  assert.equal(rows[0].pantryNote,"2 tins of chickpeas");
  assert(rows.every(row=>row.sources.length===2));
  assert.equal(rows[0].status,"check");
});

test("drop plain water while preserving products and choices that mention water", () => {
  const rows=results(M.catalogue([recipe("Stew","Water, to taste","½ cup cold tap water","Boiling water for the pasta","200 ml coconut water","Stock or water","Sparkling water","1 tsp white pepper","Salt and black pepper")]),"");
  assert.deepEqual(rows.map(row=>row.text),["200 ml coconut water","Stock or water","Sparkling water","1 tsp white pepper","Salt","Black pepper"]);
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
  assert.equal(results(M.catalogue([recipe("Paneer","2 tbsp rapeseed (canola) oil")],undefined,["rapeseed (canola) oil"]),"garlic")[0].status,"staple");
});

test("pantry match counts grouped ingredients for one dinner, including uncertain amounts and staples and excluding shortfalls from matches", () => {
  const menu = M.catalogue([recipe("Soup","1 carrot","1 carrot","100 g feta","2 onions","1 lemon","Salt"),
    recipe("Sauce","1 carrot","Salt"),recipe("Seasoning","Salt","Black pepper")],undefined,["salt","black pepper"]);
  const pantry = M.localPantry("2 carrots, half a block of feta, 1 onion");
  const [soup,sauce,staples] = menu.map(meal => M.recipeMatch(meal,pantry));
  assert.deepEqual([soup.matched,soup.total,soup.percent],[3,5,60]);
  assert.deepEqual(soup.rows.map(row => row.status),["covered","check","buy","buy","staple"]);
  assert.equal(sauce.percent,100);
  assert.deepEqual([staples.matched,staples.total,staples.percent],[2,2,100]);
  assert.equal(M.recipeMatch(menu[0],[]).percent,20);
  assert.equal(M.decisions(menu,pantry).find(row => row.name === "carrots").text,"1 carrot");
});

test("automatic dinners use the card scores, even when a zero-match recipe could use some urgent eggs", t => {
  const menu = M.catalogue([recipe("Shakshuka","6 eggs","2 peppers"),recipe("Pie","1 aubergine","100 g feta"),
    recipe("Risotto","100 g rice","2 carrots"),recipe("Fritters","2 carrots","chives","1 onion")]);
  const pantry = M.localPantry("1 egg to use soon, 1 aubergine, 100 g rice, 2 carrots, chives");
  const score = meal => M.recipeMatch(meal,pantry);
  const ranked = M.rankRecipes(menu,score);
  assert.deepEqual(ranked.map(item => score(item.recipe).percent),[100,67,50,0]);
  t.mock.method(Math,"random",() => assert.fail("Positive matches must not be randomly selected"));
  const chosen = M.recommend(menu,pantry,3);
  assert.deepEqual(chosen,ranked.slice(0,3).map(item => item.recipe));
  assert.deepEqual(M.recommend(menu,pantry,3,new Map(),new Map([[2,"Pie"]])),chosen);
  assert.deepEqual(M.recommend(menu,pantry,3,new Map([[0,"Shakshuka"]])).map(r => r.id),["Shakshuka","Risotto","Fritters"]);
});

test("sample distinct zero-match fillers only after the positive matches run out", t => {
  const menu = M.catalogue([recipe("Salad","1 carrot"),recipe("Bake","100 g feta"),recipe("Soup","2 onions"),recipe("Dip","1 lemon")]);
  const pantry = M.localPantry("1 carrot");
  const draw = t.mock.method(Math,"random",() => 0);
  const first = M.recommend(menu,pantry,3);
  draw.mock.mockImplementation(() => .9999);
  const second = M.recommend(menu,pantry,3);
  for (const meals of [first,second]) {
    assert.equal(meals[0].id,"Salad");
    assert.equal(new Set(meals.map(r=>r.id)).size,3);
  }
  assert.notEqual(first[1].id,second[1].id);
  assert.deepEqual(M.recommend(menu.slice(0,2),pantry,3).map(r=>r.id),["Salad","Salad","Bake"]);
});

test("a product unit repeated in a semantic name keeps the same garlic or celery identity", () => {
  const hints = new Map([["2 garlic cloves",{name:"garlic cloves"}],["1–2 celery stalks",{name:"celery sticks"}]]);
  const menu = M.catalogue([recipe("Soup","2 garlic cloves","1–2 celery stalks"),recipe("Pie","7–10 cloves garlic")],hints);
  const rows = M.decisions(menu,[]);
  assert.equal(rows.length,2);
  assert.equal(rows.find(row=>row.name==="garlic").text,"9–12 cloves of garlic");
  assert.equal(M.recipeMatch(menu[0],M.localPantry("1–2 celery sticks, 3 cloves garlic")).matched,1);
});

test("personal staples govern both dinner ranking and checks without changing recipe sources", () => {
  const dinner = recipe("Beans","1 egg","Salt and black pepper","200g tinned chickpeas","olive oil","1 cup water");
  const pantry = M.localPantry("2 eggs");
  const match = staples => M.recipeMatch(M.catalogue([dinner],undefined,staples)[0],pantry);
  assert.equal(match([]).percent,20);
  const configured = match(["salt","tinned chickpeas"]);
  assert.equal(configured.percent,60);
  assert.deepEqual(configured.rows.filter(r => r.status === "staple").map(r => r.text),["salt","tinned chickpeas"]);
  const pepper = configured.rows.find(r => /pepper/i.test(r.text));
  assert.equal(pepper.status,"buy");
  assert.equal(pepper.sources[0].originalText,"Salt and black pepper");
});

test("dried spaghetti counts toward the pantry match and remains available in Kitchen staples", () => {
  const pasta = recipe("Spaghetti supper","350 g dried spaghetti","2 tomatoes");
  const [meal] = M.catalogue([pasta],undefined,["spaghetti"]);
  const match = M.recipeMatch(meal,[]);
  assert.deepEqual([match.matched,match.total,match.percent],[1,2,50]);
  const staple = M.decisions([meal],[]).find(row => row.status === "staple");
  assert.equal(staple.text,"spaghetti");
  assert.equal(staple.sources[0].originalText,"350 g dried spaghetti");
});

test("a saved staple counts once across the pantry note and recipe and can change the suggested dinner", () => {
  const dinners = [recipe("Carrot soup","1 carrot","1 onion"),recipe("Rice bowl","100g rice","1 egg","1 tbsp olive oil","1 tsp olive oil","1 tomato")];
  const pantry = M.localPantry("1 carrot, 1 egg, olive oil");
  const score = meal => M.recipeMatch(meal,pantry);
  const base = M.catalogue(dinners);
  assert.equal(M.recommend(base,pantry,1)[0].title,"Carrot soup");
  const menu = M.catalogue(dinners,undefined,["rice","olive oil","salt"]);
  const bowl = score(menu[1]);
  assert.deepEqual([bowl.matched,bowl.total,bowl.percent],[3,4,75]);
  assert.equal(M.nightSummary(bowl.rows,0,pantry,new Map()).uses,"Uses eggs, olive oil, rice");
  assert.deepEqual(M.rankRecipes(menu,score).map(r=>r.recipe.title),["Rice bowl","Carrot soup"]);
  assert.equal(M.recommend(menu,pantry,1)[0].title,"Rice bowl");
  assert.deepEqual(bowl.rows.filter(r=>r.status==="staple").map(r=>r.text),["rice","olive oil"]);
});

test("menu coverage treats preparation choices as one measured ingredient", () => {
  const meals = M.catalogue([recipe("Sauce","1 medium onion, roughly chopped (or finely diced if you don't want to blend the sauce"),
    recipe("Soup","Onion: 1", "1 onion or 2 shallots")]);
  assert.deepEqual(meals.flatMap(meal => meal.lines.map(line => [line.alternative,line.amount?.min])),[
    [false,1],[false,1],[true,undefined]
  ]);
});
