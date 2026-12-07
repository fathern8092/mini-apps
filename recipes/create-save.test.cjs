"use strict";
const test = require("node:test");
const assert = require("node:assert/strict");
const { createHash } = require("node:crypto");
const model = require("./model.js");
const { create } = require("./create-save.js");
const API_BASE = "https://recipes.example";
const PNG = "data:image/png;base64,iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAQAAAC1HAwCAAAAC0lEQVR42mP8/x8AAwMCAO+j9YQAAAAASUVORK5CYII=";
const copy = value => structuredClone(value);
const recipe = (id = "new-recipe", changes = {}) => ({
  id, title: "New soup", servings: "2–3", tags: ["Lunch"], photo: null,
  ingredients: [{ title: "", items: ["2 onions", "½ tsp cumin"] }],
  steps: ["Cook the onions.", "Add the cumin."], notes: "A family favourite.", ...changes
});
const existing = recipe("old-recipe", { title: "Existing family recipe", updatedAt: "2026-12-01T00:00:00Z" });
function catalogue(revision = 5, recipes = [existing]) { return { schemaVersion: 1, revision, recipes: copy(recipes) }; }

function setup(handler, initial = catalogue()) {
  let current = copy(initial);
  const calls = [], accepted = [];
  const onlineCatalogue = value => {
    if (!Number.isSafeInteger(value?.revision) || value.revision < 0) throw new Error("Invalid online revision");
    return { ...model.normalizeCatalogue(value, { shared: true }), revision: value.revision };
  };
  function commit(body) {
    if (body.baseRevision !== current.revision) throw Object.assign(new Error("Revision conflict"), { status: 409, catalogue: copy(current) });
    const merged = new Map(current.recipes.map(item => [item.id, copy(item)]));
    for (const value of body.recipes) {
      const normalized = model.normalizeRecipe({ ...value, updatedAt: "2026-12-06T12:00:00Z" });
      if (/^data:/i.test(normalized.photo?.src || "")) {
        const match = /^data:image\/(jpeg|png|webp);base64,(.+)$/i.exec(normalized.photo.src);
        const hash = createHash("sha256").update(Buffer.from(match[2], "base64")).digest("hex");
        const extension = match[1].toLowerCase() === "jpeg" ? "jpg" : match[1].toLowerCase();
        normalized.photo.src = API_BASE + "/api/photos/" + hash + "." + extension;
      }
      merged.set(normalized.id, normalized);
    }
    current = catalogue(current.revision + 1, [...merged.values()]);
    return copy(current);
  }
  const state = {
    calls, accepted, getSnapshot: () => copy(current), setSnapshot: value => { current = copy(value); }, commit,
    save: create({ model, apiBase: API_BASE, onlineCatalogue,
      acceptCatalogue: value => { accepted.push(copy(value)); },
      apiRequest: async (path, options = {}) => {
        const call = { path, method: options.method || "GET", body: options.body ? JSON.parse(options.body) : undefined };
        calls.push(call);
        if (handler) return handler(call, state);
        if (call.path === "/api/recipes" && call.method === "GET") return copy(current);
        assert.equal(call.path, "/api/recipes/import");
        assert.equal(call.method, "POST");
        return commit(call.body);
      }
    })
  };
  return state;
}
const posts = state => state.calls.filter(call => call.method === "POST");
const gets = state => state.calls.filter(call => call.method === "GET");

test("adds only the new recipe against a fresh revision and preserves the rest of the cookbook", async () => {
  const state = setup();
  const draft = recipe(undefined, { updatedAt: "2020-01-01" }), originalDraft = copy(draft);
  const saved = await state.save(draft);
  assert.equal(saved.id, draft.id);
  assert.equal(saved.updatedAt, "2026-12-06T12:00:00Z");
  assert.deepEqual(draft, originalDraft, "Saving must not mutate the editable draft");
  assert.equal(gets(state).length, 1);
  assert.equal(posts(state).length, 1);
  assert.equal(new Date(saved.createdAt).toISOString(), saved.createdAt);
  assert.deepEqual(posts(state)[0].body, { schemaVersion: 1, baseRevision: 5, recipes: [model.forSharedApi({ ...model.normalizeRecipe(draft), createdAt: saved.createdAt, updatedAt: "" })] });
  assert.deepEqual(state.getSnapshot().recipes.find(item => item.id === existing.id), existing);
  assert.equal(state.getSnapshot().recipes.length, 2);
  assert.equal(state.accepted.at(-1).revision, 6);
});

test("a pre-existing recipe ID is never overwritten, even by an identical new draft", async () => {
  for (const draft of [existing, { ...existing, title: "Attempted replacement" }]) {
    const state = setup();
    await assert.rejects(state.save(draft), error => error.code === "RECIPE_ALREADY_EXISTS" && error.recipeId === existing.id);
    assert.equal(posts(state).length, 0);
    assert.deepEqual(state.getSnapshot(), catalogue());
  }
});

test("a cookbook revision race preserves the draft and waits for an explicit retry with a new read", async () => {
  let race = true;
  const anotherRecipe = recipe("other-family-recipe");
  const state = setup((call, state) => {
    if (call.method === "GET") return state.getSnapshot();
    if (race) {
      race = false;
      state.setSnapshot(catalogue(6, [existing, anotherRecipe]));
      throw Object.assign(new Error("Changed"), { status: 409, catalogue: state.getSnapshot() });
    }
    return state.commit(call.body);
  });
  const draft = recipe(), before = copy(draft);
  await assert.rejects(state.save(draft), /cookbook changed/i);
  assert.equal(posts(state).length, 1, "No automatic write retry");
  assert.deepEqual(draft, before);
  assert.equal((await state.save(draft)).id, draft.id);
  assert.equal(gets(state).length, 2);
  assert.deepEqual(posts(state).map(call => call.body.baseRevision), [5, 6]);
  assert.deepEqual(state.getSnapshot().recipes.find(item => item.id === anotherRecipe.id), anotherRecipe);
  assert.equal(state.getSnapshot().recipes.length, 3);
});

test("a lost POST response is confirmed by one read without repeating the write or losing an uploaded photo", async () => {
  const state = setup((call, state) => {
    if (call.method === "GET") return state.getSnapshot();
    state.commit(call.body);
    throw new Error("Couldn’t confirm the save; try again");
  });
  const draft = recipe(undefined, { photo: { src: PNG, alt: "Our soup" }, totalTime: "1 hr 10 min" });
  const saved = await state.save(draft);
  assert.equal(saved.totalTime, draft.totalTime);
  assert.deepEqual(saved.tags, draft.tags);
  const expectedHash = createHash("sha256").update(Buffer.from(PNG.split(",")[1], "base64")).digest("hex");
  assert.deepEqual(saved.photo, { src: API_BASE + "/api/photos/" + expectedHash + ".png", alt: "Our soup" });
  assert.deepEqual(draft.photo, { src: PNG, alt: "Our soup" });
  assert.equal(posts(state).length, 1);
  assert.equal(gets(state).length, 2);
  // Retrying the exact same draft is also just confirmation, not a second import.
  assert.deepEqual(await state.save(draft), saved);
  assert.equal(posts(state).length, 1);
  assert.equal(gets(state).length, 3);
});

test("uploaded image MIME names and data URL schemes reconcile case-insensitively like the API", async () => {
  const state = setup((call, state) => {
    if (call.method === "GET") return state.getSnapshot();
    state.commit(call.body);
    throw new Error("Unconfirmed photo save");
  });
  const draft = recipe(undefined, { photo: { src: PNG.replace("data:image/png", "DATA:image/PNG"), alt: "Soup" } });
  assert.match((await state.save(draft)).photo.src, /^https:\/\/recipes\.example\/api\/photos\/[a-f0-9]{64}\.png$/);
  assert.equal(posts(state).length, 1);
});

test("a rejected or missing save never becomes false success when the follow-up read lacks the recipe", async () => {
  for (const failure of ["lost-response", "missing-recipe", "server-error"]) {
    const state = setup((call, state) => {
      if (call.method === "GET") return state.getSnapshot();
      if (failure === "missing-recipe") return state.getSnapshot();
      if (failure === "server-error") throw Object.assign(new Error("Storage unavailable"), { status: 503 });
      throw new Error("Connection lost");
    });
    await assert.rejects(state.save(recipe()), /confirm|unavailable|lost/i);
    assert.equal(posts(state).length, 1);
    assert.equal(gets(state).length, 2);
    assert.deepEqual(state.getSnapshot(), catalogue());
  }
});

test("failed initial reads do not write and failed confirmation reads keep an uncertain save unresolved", async () => {
  const initialFailure = setup(() => { throw new Error("Offline"); });
  await assert.rejects(initialFailure.save(recipe()), /Offline/);
  assert.equal(posts(initialFailure).length, 0);
  let readCount = 0;
  const confirmationFailure = setup((call, state) => {
    if (call.method === "GET") {
      if (++readCount > 1) throw new Error("Offline");
      return state.getSnapshot();
    }
    state.commit(call.body);
    throw new Error("Couldn’t confirm the save; try again");
  });
  await assert.rejects(confirmationFailure.save(recipe()), /Couldn’t confirm/);
  assert.equal(posts(confirmationFailure).length, 1);
  assert.equal(gets(confirmationFailure).length, 2);
});

test("editing a draft after an uncertain successful save cannot overwrite the saved first version", async () => {
  let failConfirmation = false;
  const state = setup((call, state) => {
    if (call.method === "GET") {
      if (failConfirmation) { failConfirmation = false; throw new Error("Offline"); }
      return state.getSnapshot();
    }
    state.commit(call.body);
    failConfirmation = true;
    throw new Error("Unconfirmed save");
  });
  const draft = recipe();
  await assert.rejects(state.save(draft), /Unconfirmed/);
  draft.title = "Changed while the response was lost";
  await assert.rejects(state.save(draft), error => error.code === "RECIPE_ALREADY_EXISTS");
  assert.equal(posts(state).length, 1);
  assert.equal(state.getSnapshot().recipes.find(item => item.id === draft.id).title, "New soup");
  assert.equal(draft.title, "Changed while the response was lost");
});

test("an existing same-ID recipe with different photo or content is not confirmation of a lost write", async () => {
  for (const change of [value => { value.notes = "Another person’s edit"; }, value => { value.photo.alt = "Another description"; }, value => { value.photo.src = "https://images.example/other.png"; }]) {
    const state = setup((call, state) => {
      if (call.method === "GET") return state.getSnapshot();
      const after = state.commit(call.body);
      change(after.recipes.find(item => item.id === call.body.recipes[0].id));
      state.setSnapshot(after);
      throw new Error("Unconfirmed save");
    });
    await assert.rejects(state.save(recipe(undefined, { photo: { src: PNG, alt: "Our soup" } })), error => error.code === "RECIPE_ALREADY_EXISTS");
    assert.equal(posts(state).length, 1);
  }
});

test("simultaneous submits make one POST and release the guard after completion", async () => {
  let finishRead;
  const initialRead = new Promise(resolve => { finishRead = resolve; });
  let reads = 0;
  const state = setup(async (call, state) => {
    if (call.method === "GET") {
      if (++reads === 1) await initialRead;
      return state.getSnapshot();
    }
    return state.commit(call.body);
  });
  const first = state.save(recipe());
  await assert.rejects(state.save(recipe()), /already being saved/);
  finishRead();
  assert.equal((await first).id, "new-recipe");
  assert.equal(posts(state).length, 1);
  await state.save(recipe("second-new-recipe"));
  assert.equal(posts(state).length, 2);
});

test("invalid recipe data fails before any network call and the save guard recovers", async () => {
  const state = setup();
  await assert.rejects(state.save(recipe(undefined, { title: "" })), /title cannot be empty/i);
  assert.equal(state.calls.length, 0);
  assert.equal((await state.save(recipe())).id, "new-recipe");
});
