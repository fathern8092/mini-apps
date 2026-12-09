import test from "node:test";
import assert from "node:assert/strict";
import { DatabaseSync } from "node:sqlite";
import { handleRecipesRequest, LIMITS } from "../lib/recipes-api.mjs";
import { getSection } from "../lib/recipe-model.mjs";
import browserModel from "../../model.js";

const SCHEMA = `
CREATE TABLE cookbook_meta (
  id INTEGER PRIMARY KEY CHECK (id = 1), revision INTEGER NOT NULL CHECK (revision >= 1), mutation_id TEXT NOT NULL
);
CREATE TABLE recipes (
  id TEXT PRIMARY KEY, details_json TEXT NOT NULL, ingredients_json TEXT NOT NULL,
  steps_json TEXT NOT NULL, notes_json TEXT NOT NULL, updated_at TEXT NOT NULL,
  byte_size INTEGER NOT NULL CHECK (byte_size > 0 AND byte_size <= 1500000)
);`;

// A small D1 adapter that executes the production SQL in real SQLite transactions.
// Hooks interleave requests before a write batch and inject failures mid-batch.
class SqliteD1 {
  constructor() {
    this.sqlite = new DatabaseSync(":memory:");
    this.sqlite.exec(SCHEMA);
    this.beforeMutation = null;
    this.failMutationAt = -1;
  }
  prepare(sql) {
    const db = this;
    const make = parameters => ({
      sql, parameters,
      bind(...values) { return make(values); },
      async first() { return db.sqlite.prepare(sql).get(...parameters) || null; },
    });
    return make([]);
  }
  async batch(statements) {
    const mutation = /^UPDATE cookbook_meta/i.test(statements[0].sql.trim());
    if (mutation && this.beforeMutation) {
      const hook = this.beforeMutation;
      this.beforeMutation = null;
      await hook();
    }
    this.sqlite.exec("BEGIN IMMEDIATE");
    try {
      const results = statements.map((statement, index) => {
        if (mutation && this.failMutationAt === index) {
          this.failMutationAt = -1;
          throw new Error("Injected database failure");
        }
        const prepared = this.sqlite.prepare(statement.sql);
        if (prepared.columns().length) {
          return { results: prepared.all(...statement.parameters), success: true, meta: { changes: 0 } };
        }
        const result = prepared.run(...statement.parameters);
        return { results: [], success: true, meta: { changes: Number(result.changes) } };
      });
      this.sqlite.exec("COMMIT");
      return results;
    } catch (error) {
      this.sqlite.exec("ROLLBACK");
      throw error;
    }
  }
  close() { this.sqlite.close(); }
}

class MemoryR2 {
  constructor() { this.objects = new Map(); this.failPut = false; }
  async put(key, value, options) {
    if (this.failPut) throw new Error("Injected photo storage failure");
    this.objects.set(key, { bytes: new Uint8Array(value), metadata: options.httpMetadata });
  }
  async get(key) {
    const stored = this.objects.get(key);
    if (!stored) return null;
    return { body: stored.bytes.slice(), size: stored.bytes.byteLength, httpEtag: '"' + key + '"' };
  }
}

function fixture(t) {
  const db = new SqliteD1();
  const bucket = new MemoryR2();
  t.after(() => db.close());
  const request = async (path = "/api/recipes", method = "GET", payload, extra = {}) => {
    const response = await handleRecipesRequest(new Request("https://recipes.example" + path, {
      method,
      headers: { ...(payload === undefined ? {} : { "Content-Type": "application/json" }), ...extra.headers },
      ...(payload === undefined ? {} : { body: JSON.stringify(payload) }),
    }), db, bucket);
    const body = response.status === 204 || method === "HEAD" ? null : await response.json();
    return { response, body };
  };
  return { db, bucket, request };
}

const sectionPath = (id, section) => `/api/recipes/${id}/sections/${section}`;
const minimal = id => ({ id, title: "A family favourite", servings: "2–3", tags: [], photo: null, ingredients: [{ title: "", items: ["1 aubergine"] }], steps: ["Roast it."], notes: "", updatedAt: "2026-12-06" });
const PNG = "data:image/png;base64,iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAQAAAC1HAwCAAAAC0lEQVR42mP8/x8AAwMCAO+/l9sAAAAASUVORK5CYII=";

test("anonymous GET seeds once and concurrent visits do not duplicate or reset online edits", async t => {
  const { db, request } = fixture(t);
  const initial = await Promise.all([request(), request(), request()]);
  for (const { response, body } of initial) {
    assert.equal(response.status, 200);
    assert.equal(response.headers.get("Access-Control-Allow-Origin"), "*");
    assert.equal(response.headers.get("Cache-Control"), "no-store");
    assert.equal(body.revision, 1);
    assert.equal(body.recipes.length, 1);
  }
  const recipe = initial[0].body.recipes[0];
  const saved = await request(sectionPath(recipe.id, "notes"), "PATCH", { base: recipe.notes, value: "Family-wide tip" });
  assert.equal(saved.response.status, 200);
  assert.equal(saved.body.revision, 2);
  for (let count = 0; count < 3; count++) assert.equal((await request()).body.recipes[0].notes, "Family-wide tip");
  assert.equal(db.sqlite.prepare("SELECT COUNT(*) AS total FROM recipes").get().total, 1);
});

test("total time survives v1 writes and retries, conflicts with a concurrent details edit, and can be cleared", async t => {
  const { request } = fixture(t);
  const { body: initial } = await request();
  const original = initial.recipes[0];
  const base = getSection(original, "details");
  const path = sectionPath(original.id, "details");
  const value = browserModel.forSharedApi({ ...base, totalTime: "1 hr 15 min" });
  const save = await request(path, "PATCH", { base, value });
  assert.equal(save.response.status, 200);
  const retry = await request(path, "PATCH", { base, value });
  assert.equal(retry.body.revision, save.body.revision);
  const stale = await request(path, "PATCH", { base, value: { ...base, servings: "6" } });
  assert.equal(stale.response.status, 409);
  const latest = browserModel.normalizeCatalogue(stale.body.catalogue, { shared: true }).recipes[0];
  assert.equal(latest.totalTime, "1 hr 15 min");
  assert.deepEqual(latest.tags, original.tags);
  const clear = await request(path, "PATCH", { base: value, value: base });
  assert.equal(clear.response.status, 200);
  assert.deepEqual(getSection((await request()).body.recipes[0], "details"), base);
});

test("different sections edited from the same original commit independently", async t => {
  const { request } = fixture(t);
  const original = (await request()).body.recipes[0];
  const ingredients = [{ title: "Roasting", items: ["3 aubergines", "1 tin chickpeas"] }];
  const results = await Promise.all([
    request(sectionPath(original.id, "notes"), "PATCH", { base: original.notes, value: "Use less molasses" }),
    request(sectionPath(original.id, "ingredients"), "PATCH", { base: original.ingredients, value: ingredients }),
  ]);
  assert.deepEqual(results.map(result => result.response.status), [200, 200]);
  const latest = (await request()).body;
  assert.equal(latest.revision, 3);
  assert.equal(latest.recipes[0].notes, "Use less molasses");
  assert.deepEqual(latest.recipes[0].ingredients, ingredients);
});

test("same-section concurrent edits reject the stale writer inside the SQL transaction", async t => {
  const { db, request } = fixture(t);
  const original = (await request()).body.recipes[0];
  db.beforeMutation = async () => {
    const other = await request(sectionPath(original.id, "notes"), "PATCH", { base: original.notes, value: "Other cook's note" });
    assert.equal(other.response.status, 200);
  };
  const stale = await request(sectionPath(original.id, "notes"), "PATCH", { base: original.notes, value: "Stale draft" });
  assert.equal(stale.response.status, 409);
  assert.equal(stale.body.code, "CONFLICT");
  assert.equal(stale.body.catalogue.recipes[0].notes, "Other cook's note");
  assert.equal(stale.body.catalogue.revision, 2);
  assert.equal((await request()).body.recipes[0].notes, "Other cook's note");
});

test("a lost save response can be retried idempotently without another revision", async t => {
  const { request } = fixture(t);
  const original = (await request()).body.recipes[0];
  const payload = { base: original.notes, value: "Confirmed once" };
  const committed = await request(sectionPath(original.id, "notes"), "PATCH", payload);
  const retried = await request(sectionPath(original.id, "notes"), "PATCH", payload);
  assert.equal(retried.response.status, 200);
  assert.equal(retried.body.revision, committed.body.revision);
  assert.equal(retried.body.recipes[0].notes, "Confirmed once");
});

test("failed section write rolls back the revision and recipe, then retry recovers", async t => {
  const { db, request } = fixture(t);
  const before = (await request()).body;
  const original = before.recipes[0];
  const payload = { base: original.notes, value: "Retry after failure" };
  db.failMutationAt = 1;
  const failed = await request(sectionPath(original.id, "notes"), "PATCH", payload);
  assert.equal(failed.response.status, 503);
  assert.deepEqual((await request()).body, before);
  const recovered = await request(sectionPath(original.id, "notes"), "PATCH", payload);
  assert.equal(recovered.response.status, 200);
  assert.equal(recovered.body.revision, before.revision + 1);
  assert.equal(recovered.body.recipes[0].notes, payload.value);
});

test("import atomically upserts requested recipes and retains all unrelated recipes", async t => {
  const { request } = fixture(t);
  const before = (await request()).body;
  const incoming = minimal("lemon-pasta");
  const result = await request("/api/recipes/import", "POST", { baseRevision: before.revision, schemaVersion: 1, recipes: [incoming] });
  assert.equal(result.response.status, 200);
  assert.equal(result.body.recipes.length, 2);
  assert.deepEqual(result.body.recipes.find(recipe => recipe.id === before.recipes[0].id), before.recipes[0]);
  const replacement = { ...incoming, notes: "Updated shared recipe" };
  const again = await request("/api/recipes/import", "POST", { baseRevision: result.body.revision, schemaVersion: 1, recipes: [replacement] });
  assert.equal(again.response.status, 200);
  assert.equal(again.body.recipes.length, 2);
  assert.equal(again.body.recipes.find(recipe => recipe.id === incoming.id).notes, replacement.notes);
});

test("an import racing a save is wholly rejected without inserting any new recipes", async t => {
  const { db, request } = fixture(t);
  const before = (await request()).body;
  db.beforeMutation = async () => {
    await request(sectionPath(before.recipes[0].id, "notes"), "PATCH", { base: before.recipes[0].notes, value: "Newer shared tip" });
  };
  const result = await request("/api/recipes/import", "POST", {
    baseRevision: before.revision, schemaVersion: 1,
    recipes: [{ ...before.recipes[0], notes: "Old imported tip" }, minimal("new-recipe")],
  });
  assert.equal(result.response.status, 409);
  assert.equal(result.body.catalogue.recipes.length, 1);
  assert.equal(result.body.catalogue.recipes[0].notes, "Newer shared tip");
  assert.equal((await request()).body.recipes.length, 1);
});

test("a failure partway through an import rolls back every row and its revision", async t => {
  const { db, request } = fixture(t);
  const before = (await request()).body;
  db.failMutationAt = 2;
  const result = await request("/api/recipes/import", "POST", {
    baseRevision: before.revision, schemaVersion: 1,
    recipes: [{ ...before.recipes[0], notes: "Must roll back" }, minimal("new-recipe")],
  });
  assert.equal(result.response.status, 503);
  assert.deepEqual((await request()).body, before);
});

test("invalid sections, duplicate IDs and unsafe photo values never change saved data", async t => {
  const { request } = fixture(t);
  const before = (await request()).body;
  const original = before.recipes[0];
  for (const [section, payload] of [
    ["notes", { value: "Missing base" }],
    ["notes", { base: original.notes }],
    ["steps", { base: original.steps, value: [] }],
    ["details", { base: getSection(original, "details"), value: { ...getSection(original, "details"), photo: { src: "javascript:alert(1)", alt: "" } } }],
  ]) {
    assert.equal((await request(sectionPath(original.id, section), "PATCH", payload)).response.status, 400);
  }
  assert.equal((await request(sectionPath(original.id, "unknown"), "PATCH", { base: "", value: "" })).response.status, 404);
  assert.equal((await request("/api/recipes/import", "POST", { baseRevision: before.revision, schemaVersion: 1, recipes: [minimal("same"), minimal("same")] })).response.status, 400);
  assert.equal((await request("/api/recipes/import", "POST", { baseRevision: before.revision, schemaVersion: 2, recipes: [minimal("future")] })).response.status, 400);
  assert.deepEqual((await request()).body, before);
});

test("recipe and streamed request size limits preserve the last good cookbook", async t => {
  const { db, bucket, request } = fixture(t);
  const before = (await request()).body;
  const tooLarge = { ...minimal("large"), steps: Array(10).fill("é".repeat(80000)) };
  assert.equal((await request("/api/recipes/import", "POST", { baseRevision: before.revision, schemaVersion: 1, recipes: [tooLarge] })).response.status, 400);
  const oversizedResponse = await handleRecipesRequest(new Request("https://recipes.example/api/recipes/import", {
    method: "POST", headers: { "Content-Type": "application/json" }, body: " ".repeat(LIMITS.requestBytes + 1),
  }), db, bucket);
  assert.equal(oversizedResponse.status, 413);
  assert.deepEqual((await request()).body, before);
});

test("the 1,000-recipe limit includes recipes already in the cookbook", async t => {
  const { request } = fixture(t);
  const before = (await request()).body;
  const result = await request("/api/recipes/import", "POST", {
    baseRevision: before.revision, schemaVersion: 1,
    recipes: Array.from({ length: 1000 }, (_, index) => minimal("new-" + index)),
  });
  assert.equal(result.response.status, 413);
  assert.deepEqual((await request()).body, before);
});

test("concurrent growth in different sections cannot bypass the per-recipe byte limit", async t => {
  const { db, request } = fixture(t);
  const original = (await request()).body.recipes[0];
  const longNote = "n".repeat(99000);
  db.beforeMutation = async () => {
    const other = await request(sectionPath(original.id, "notes"), "PATCH", { base: original.notes, value: longNote });
    assert.equal(other.response.status, 200);
  };
  const oversizedTogether = await request(sectionPath(original.id, "steps"), "PATCH", {
    base: original.steps, value: Array(15).fill("s".repeat(94000)),
  });
  assert.equal(oversizedTogether.response.status, 400);
  const latest = (await request()).body;
  assert.equal(latest.revision, 2);
  assert.equal(latest.recipes[0].notes, longNote);
  assert.deepEqual(latest.recipes[0].steps, original.steps);
});

test("photo upload stores immutable R2 bytes, returns a shared URL and retries idempotently", async t => {
  const { db, bucket, request } = fixture(t);
  const before = (await request()).body;
  const original = before.recipes[0];
  const base = getSection(original, "details");
  const payload = { base, value: { ...base, photo: { src: PNG, alt: "Our dinner" } } };
  const saved = await request(sectionPath(original.id, "details"), "PATCH", payload);
  assert.equal(saved.response.status, 200);
  const photo = saved.body.recipes[0].photo;
  assert.match(photo.src, /^https:\/\/recipes\.example\/api\/photos\/[a-f0-9]{64}\.png$/);
  assert.equal(photo.alt, "Our dinner");
  assert.equal(bucket.objects.size, 1);
  assert.equal(db.sqlite.prepare("SELECT details_json FROM recipes").get().details_json.includes("base64"), false);
  const image = await handleRecipesRequest(new Request(photo.src), db, bucket);
  assert.equal(image.status, 200);
  assert.equal(image.headers.get("Content-Type"), "image/png");
  assert.equal(image.headers.get("Access-Control-Allow-Origin"), "*");
  assert.match(image.headers.get("Cache-Control"), /immutable/);
  assert.equal(new Uint8Array(await image.arrayBuffer())[0], 0x89);
  const conditional = await handleRecipesRequest(new Request(photo.src, { headers: { "If-None-Match": image.headers.get("ETag") } }), db, bucket);
  assert.equal(conditional.status, 304);
  const retried = await request(sectionPath(original.id, "details"), "PATCH", payload);
  assert.equal(retried.response.status, 200);
  assert.equal(retried.body.revision, saved.body.revision);
  assert.equal(bucket.objects.size, 1);
  assert.deepEqual((await request()).body.recipes[0].photo, photo);
});

test("uploaded photo signatures and size limits are checked before any recipe write", async t => {
  const { bucket, request } = fixture(t);
  const before = (await request()).body;
  const original = before.recipes[0];
  const base = getSection(original, "details");
  for (const src of [
    "data:image/png;base64," + btoa("This is not an image"),
    PNG.replace("image/png", "image/jpeg"),
    "data:image/png;base64," + "A".repeat(1000000),
  ]) {
    const result = await request(sectionPath(original.id, "details"), "PATCH", { base, value: { ...base, photo: { src, alt: "" } } });
    assert.equal(result.response.status, 400);
  }
  assert.equal(bucket.objects.size, 0);
  assert.deepEqual((await request()).body, before);
});

test("R2 failure leaves recipes unchanged and a later import retries successfully", async t => {
  const { bucket, request } = fixture(t);
  const before = (await request()).body;
  const incoming = { ...minimal("with-photo"), photo: { src: PNG, alt: "Food" } };
  const payload = { baseRevision: before.revision, schemaVersion: 1, recipes: [incoming] };
  bucket.failPut = true;
  assert.equal((await request("/api/recipes/import", "POST", payload)).response.status, 503);
  assert.deepEqual((await request()).body, before);
  bucket.failPut = false;
  const recovered = await request("/api/recipes/import", "POST", payload);
  assert.equal(recovered.response.status, 200);
  assert.match(recovered.body.recipes.find(recipe => recipe.id === incoming.id).photo.src, /^https:\/\//);
});

test("UTF-8 byte counters remain exact after independent edits and imported recipe updates", async t => {
  const { db, request } = fixture(t);
  const initial = (await request()).body;
  const recipe = initial.recipes[0];
  await request(sectionPath(recipe.id, "notes"), "PATCH", { base: recipe.notes, value: "Très bon — อร่อย 🍆" });
  const details = getSection((await request()).body.recipes[0], "details");
  await request(sectionPath(recipe.id, "details"), "PATCH", { base: details, value: { ...details, title: "Aubergine & feta — family favourite" } });
  const latest = (await request()).body;
  const stored = db.sqlite.prepare("SELECT byte_size FROM recipes WHERE id = ?").get(recipe.id).byte_size;
  assert.equal(stored, new TextEncoder().encode(JSON.stringify(latest.recipes[0])).byteLength);
});

test("CORS preflight works without bindings, and unavailable data never falls back to an editable local copy", async () => {
  const preflight = await handleRecipesRequest(new Request("https://recipes.example/api/recipes", { method: "OPTIONS" }));
  assert.equal(preflight.status, 204);
  assert.equal(preflight.headers.get("Access-Control-Allow-Origin"), "*");
  assert.match(preflight.headers.get("Access-Control-Allow-Methods"), /PATCH/);
  const unavailable = await handleRecipesRequest(new Request("https://recipes.example/api/recipes"));
  assert.equal(unavailable.status, 503);
  assert.equal((await unavailable.json()).code, "DATABASE_UNAVAILABLE");
  assert.equal(unavailable.headers.get("Access-Control-Allow-Origin"), "*");
});

test("name-only recipes round-trip through the v1 API and can gain or clear sections", async t => {
  const { request } = fixture(t);
  const { body: initial } = await request();
  const recipe = { ...minimal("name-only"), ingredients: [], steps: [] };
  const created = await request("/api/recipes/import", "POST", {
    baseRevision: initial.revision, schemaVersion: 1, recipes: [browserModel.forSharedApi(recipe)]
  });
  assert.equal(created.response.status, 200);
  const read = body => browserModel.normalizeCatalogue(body, { shared: true }).recipes.find(r => r.id === recipe.id);
  for (const section of ["ingredients", "steps"]) {
    assert.deepEqual(read(created.body)[section], []);
    const literal = "\u2063No steps added yet.";
    const content = section === "steps" ? [literal] : [{ title: "Sauce", items: ["No ingredients added yet."] }];
    const original = created.body.recipes.find(r => r.id === recipe.id)[section];
    const path = sectionPath(recipe.id, section);
    const saved = await request(path, "PATCH", { base: original, value: browserModel.sharedSection(section, content) });
    assert.equal(saved.response.status, 200);
    assert.deepEqual(read(saved.body)[section], content);
    const cleared = await request(path, "PATCH", { base: browserModel.sharedSection(section, content), value: browserModel.sharedSection(section, []) });
    assert.equal(cleared.response.status, 200);
    assert.deepEqual(read(cleared.body)[section], []);
  }
});

test("deletion removes the confirmed IDs atomically, including the last recipe", async t => {
  const { db, request } = fixture(t);
  const endpoint = "/api/recipes/import";
  const seed = (await request()).body;
  const before = (await request(endpoint, "POST", { ...seed, baseRevision: seed.revision, recipes: [minimal("one"), minimal("two")] })).body;
  const deletion = { schemaVersion: 1, operation: "delete", baseRevision: before.revision, recipes: ["one", "two"].map(browserModel.deletionRecord) };
  db.failMutationAt = 1;
  assert.equal((await request(endpoint, "POST", deletion)).response.status, 503);
  assert.deepEqual((await request()).body, before);
  db.beforeMutation = () => request(sectionPath("one", "notes"), "PATCH", { base: "", value: "Just edited" });
  assert.equal((await request(endpoint, "POST", deletion)).response.status, 409);
  const fresh = (await request()).body;
  assert.deepEqual(fresh.recipes.map(r => r.id), before.recipes.map(r => r.id));
  const deleted = await request(endpoint, "POST", { ...deletion, baseRevision: fresh.revision });
  assert.equal(deleted.response.status, 200);
  assert.deepEqual(deleted.body.recipes, seed.recipes);
  assert.equal((await request(endpoint, "POST", { ...deletion, baseRevision: deleted.body.revision, recipes: seed.recipes })).response.status, 400);
  await request(endpoint, "POST", { ...deletion, baseRevision: deleted.body.revision, recipes: seed.recipes.map(r => browserModel.deletionRecord(r.id)) });
  assert.deepEqual((await request()).body.recipes, []);
});

test("v1 replacement rows clear recipe contents and disappear from the shared cookbook", async t => {
  const { request } = fixture(t);
  const before = (await request()).body;
  const record = browserModel.deletionRecord(before.recipes[0].id);
  // Old deployments ignore the operation flag and apply the normal import.
  const legacy = await request("/api/recipes/import", "POST", { schemaVersion: 1, baseRevision: before.revision, recipes: [record] });
  assert.equal(legacy.response.status, 200);
  assert.deepEqual(legacy.body.recipes[0], { ...record, updatedAt: legacy.body.recipes[0].updatedAt });
  assert.deepEqual(browserModel.normalizeCatalogue(legacy.body, { shared: true }).recipes, []);
  const literal = browserModel.forSharedApi({ ...minimal("literal"), title: record.title, tags: record.tags });
  assert.deepEqual(browserModel.normalizeCatalogue({ schemaVersion: 1, recipes: [literal] }, { shared: true }).recipes[0].tags, record.tags);
});

test("confirmed cooks persist in D1 without replacing concurrent edits or earlier cooking days", async t => {
  const { request } = fixture(t);
  const initial = (await request()).body;
  const original = initial.recipes[0];
  const record = (snapshot, day) => request("/api/recipes/import", "POST", {
    schemaVersion: 1, baseRevision: snapshot.revision,
    recipes: [browserModel.recordCookDay(snapshot.recipes[0], day)]
  });
  const first = await record(initial, "2026-12-07");
  assert.equal(first.response.status, 200);
  const readRecipe = raw => browserModel.normalizeCatalogue(raw, { shared: true }).recipes[0];
  assert.equal(readRecipe(first.body).updatedAt, original.updatedAt);
  const changed = await request(sectionPath(original.id, "notes"), "PATCH", { base: original.notes, value: "Added lime" });
  const stale = await record(first.body, "2026-12-09");
  assert.equal(stale.response.status, 409);
  const retried = await record(stale.body.catalogue, "2026-12-09");
  assert.equal(retried.response.status, 200);
  const fresh = readRecipe((await request()).body);
  assert.deepEqual(fresh.cookedDates, ["2026-12-07", "2026-12-09"]);
  assert.equal(fresh.notes, "Added lime");
  assert.equal(fresh.updatedAt, changed.body.recipes[0].updatedAt);
  let snapshot = retried.body;
  for (const day of fresh.cookedDates) {
    const result = await request("/api/recipes/import", "POST", {
      baseRevision: snapshot.revision, schemaVersion: 1,
      recipes: [browserModel.removeCookDay(snapshot.recipes[0], day)]
    });
    assert.equal(result.response.status, 200);
    snapshot = result.body;
  }
  const cleared = readRecipe((await request()).body);
  assert.deepEqual(cleared.cookedDates ?? [], []);
  assert.equal(cleared.updatedAt, fresh.updatedAt);
  assert.equal(cleared.notes, fresh.notes);
});
