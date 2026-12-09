import test from "node:test";
import assert from "node:assert/strict";
import { promises as fs } from "node:fs";
import path from "node:path";
import os from "node:os";
import { createHash } from "node:crypto";
import { execFile } from "node:child_process";
import { promisify } from "node:util";
import { fileURLToPath } from "node:url";
import Model from "../model.js";
import { snapshot, restore, verifySnapshot, photoURL, DEFAULT_API, APP_URL } from "./backup.mjs";

const run = promisify(execFile);
const PNG = Buffer.from("iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAQAAAC1HAwCAAAAC0lEQVR42mP8/x8AAwMCAO+/l9sAAAAASUVORK5CYII=", "base64");
const hash = bytes => createHash("sha256").update(bytes).digest("hex");
const recipe = (id = "family-flatbreads", photo = null) => ({
  id, title: "Our family flatbreads", servings: "2–3", tags: ["Vegetarian"], photo,
  ingredients: [{ title: "To serve", items: ["1–1½ tbsp pomegranate molasses", "100–150g feta"] }],
  steps: ["Heat the oven to 210°C fan / 230°C conventional.", "Roast for 25–30 minutes."],
  notes: "A family tip worth keeping.", updatedAt: "2026-12-06T10:00:00.000Z",
});

async function fixture(t) {
  const root = await fs.mkdtemp(path.join(os.tmpdir(), "kins-cookbook-backup-test-"));
  t.after(() => fs.rm(root, { recursive: true, force: true }));
  const calls = [];
  const state = { source: { schemaVersion: 1, revision: 1, recipes: [recipe()] }, photos: new Map(), override: null };
  const fetchImpl = async (url, options) => {
    calls.push({ url, options });
    assert.equal(options.method, "GET", "backup must never mutate the online cookbook");
    assert.equal(options.redirect, "manual");
    assert.equal(options.headers.Authorization, undefined);
    if (state.override) {
      const result = await state.override(url, options);
      if (result) return result;
    }
    if (url === DEFAULT_API) return Response.json(state.source);
    if (state.photos.has(url)) return new Response(state.photos.get(url), { headers: { "Content-Type": "image/png" } });
    return new Response("Not found", { status: 404 });
  };
  return { root, state, calls, fetchImpl, output: path.join(root, "backups") };
}

async function files(directory) {
  const result = {};
  async function walk(current, relative = "") {
    for (const name of (await fs.readdir(current)).sort()) {
      const filename = path.join(current, name);
      const key = path.join(relative, name);
      if ((await fs.lstat(filename)).isDirectory()) await walk(filename, key);
      else result[key] = hash(await fs.readFile(filename));
    }
  }
  await walk(directory);
  return result;
}

test("captures real photo bytes with checksums, then restores self-contained app imports", async t => {
  const f = await fixture(t);
  const source = new URL("/api/photos/" + hash(PNG) + ".png", DEFAULT_API).href;
  f.state.source.recipes[0].photo = { src: source, alt: "Flatbreads ready to serve" };
  f.state.source.recipes[0].tags.push("⏱ Total time: 35–45 minutes");
  f.state.source.recipes[0].tags.push("📅 Added: 2026-11-01T15:30:00.000Z");
  f.state.source.recipes[0].tags.push("🎨 Card colour: plum");
  f.state.photos.set(source, PNG);
  const manifest = await snapshot({ outputDir: f.output, fetchImpl: f.fetchImpl, now: "2026-12-06T01:02:03.000Z", toolCommit: "a".repeat(40) });
  assert.equal(manifest.capturedAt, "2026-12-06T01:02:03.000Z");
  assert.equal(manifest.source.toolCommit, "a".repeat(40));
  assert.equal(manifest.photos[0].sha256, hash(PNG));
  const portable = JSON.parse(await fs.readFile(path.join(f.output, "cookbook.json")));
  assert.equal(portable.recipes[0].totalTime, "35–45 minutes");
  assert.equal(portable.recipes[0].cardColor, "purple");
  assert.equal(portable.recipes[0].createdAt, "2026-11-01T15:30:00.000Z");
  assert.deepEqual(portable.recipes[0].tags, ["Vegetarian"]);
  assert.equal(portable.recipes[0].photo.src, "photos/" + hash(PNG) + ".png");
  assert.deepEqual(await fs.readFile(path.join(f.output, portable.recipes[0].photo.src)), PNG);
  assert.deepEqual(manifest.photos[0].sources[0], { recipeId: "family-flatbreads", url: source, finalUrl: source });
  const destination = path.join(f.root, "restored");
  const restored = await restore({ inputDir: f.output, outputDir: destination });
  assert.deepEqual(restored.files, ["import-001.json"]);
  const imported = JSON.parse(await fs.readFile(path.join(destination, restored.files[0])));
  assert.equal(imported.recipes[0].totalTime, portable.recipes[0].totalTime);
  assert.equal(imported.recipes[0].cardColor, "purple");
  assert.equal(imported.recipes[0].createdAt, portable.recipes[0].createdAt);
  assert.deepEqual(Buffer.from(imported.recipes[0].photo.src.split(",")[1], "base64"), PNG);
  assert.equal(imported.recipes[0].photo.alt, "Flatbreads ready to serve");
  assert.deepEqual(imported.recipes[0].ingredients, f.state.source.recipes[0].ingredients);
  assert.equal(f.calls.length, 2, "restore does not make network requests");
});

test("weekly successes update the heartbeat without changing unchanged content", async t => {
  const f = await fixture(t);
  const first = await snapshot({ outputDir: f.output, fetchImpl: f.fetchImpl, now: "2026-12-06T00:00:00Z" });
  const second = await snapshot({ outputDir: f.output, fetchImpl: f.fetchImpl, now: "2026-12-13T00:00:00Z" });
  assert.notEqual(second.capturedAt, first.capturedAt);
  assert.equal(second.contentDigest, first.contentDigest);
  assert.equal(second.cookbook.sha256, first.cookbook.sha256);
});

test("an explicit missing or empty previous backup fails before fetching or changing output", async t => {
  const f = await fixture(t);
  const missing = path.join(f.root, "missing-previous");
  const empty = path.join(f.root, "empty-previous");
  await fs.mkdir(empty);
  for (const previousDir of [missing, empty]) {
    await assert.rejects(snapshot({ outputDir: f.output, previousDir, fetchImpl: f.fetchImpl }), /previous backup is missing or empty/);
  }
  assert.equal(f.calls.length, 0);
  await assert.rejects(fs.stat(f.output), { code: "ENOENT" });
});

test("malformed, empty, missing-photo and unsafe-redirect failures preserve the whole last good snapshot", async t => {
  const f = await fixture(t);
  await snapshot({ outputDir: f.output, fetchImpl: f.fetchImpl });
  const previous = await files(f.output);
  const badCases = [
    () => { f.state.override = () => new Response("not JSON"); },
    () => { f.state.source = { schemaVersion: 2, revision: 2, recipes: [recipe()] }; },
    () => { f.state.source = { schemaVersion: 1, revision: 2, recipes: [] }; },
    () => { f.state.source = { schemaVersion: 1, revision: 2, recipes: [recipe("family-flatbreads", { src: "./photos/missing.png", alt: "" })] }; },
    () => {
      f.state.source = { schemaVersion: 1, revision: 2, recipes: [recipe("family-flatbreads", { src: "./photos/redirect.png", alt: "" })] };
      f.state.override = url => url.endsWith("redirect.png") ? new Response(null, { status: 302, headers: { Location: "https://127.0.0.1/private.png" } }) : null;
    },
  ];
  for (const configure of badCases) {
    f.state.override = null;
    f.state.source = { schemaVersion: 1, revision: 2, recipes: [recipe()] };
    configure();
    await assert.rejects(snapshot({ outputDir: f.output, fetchImpl: f.fetchImpl }));
    assert.deepEqual(await files(f.output), previous);
  }
  assert.equal(f.calls.some(call => call.url.includes("127.0.0.1")), false, "unsafe redirect is rejected before requesting it");
});

test("dropped IDs, backwards revisions and inconsistent same-revision content cannot replace a backup", async t => {
  const f = await fixture(t);
  f.state.source = { schemaVersion: 1, revision: 4, recipes: [recipe(), recipe("another-favourite")] };
  await snapshot({ outputDir: f.output, fetchImpl: f.fetchImpl });
  const good = await files(f.output);
  for (const source of [
    { schemaVersion: 1, revision: 5, recipes: [recipe()] },
    { schemaVersion: 1, revision: 3, recipes: [recipe(), recipe("another-favourite")] },
    { schemaVersion: 1, revision: 4, recipes: [{ ...recipe(), notes: "Unexpected change" }, recipe("another-favourite")] },
  ]) {
    f.state.source = source;
    await assert.rejects(snapshot({ outputDir: f.output, fetchImpl: f.fetchImpl }));
    assert.deepEqual(await files(f.output), good);
  }
});

test("relative images resolve against the app, and historical photo files remain available", async t => {
  const f = await fixture(t);
  const url = new URL("./photos/family-dinner.png", APP_URL).href;
  f.state.source.recipes[0].photo = { src: "./photos/family-dinner.png", alt: "Dinner" };
  f.state.photos.set(url, PNG);
  const first = await snapshot({ outputDir: f.output, fetchImpl: f.fetchImpl });
  assert.equal(first.photos[0].sources[0].url, url);
  f.state.source.revision = 2;
  f.state.source.recipes[0].photo = null;
  const staged = path.join(f.root, "staged");
  const second = await snapshot({ outputDir: staged, previousDir: f.output, fetchImpl: f.fetchImpl });
  assert.equal(second.photos.length, 0, "manifest describes current references");
  assert.deepEqual(await fs.readFile(path.join(staged, first.photos[0].path)), PNG, "older asset remains in the snapshot tree");
  assert.equal((await verifySnapshot(f.output)).manifest.source.revision, 1, "staging does not mutate the prior branch copy");
});

test("unsafe URLs, paths and changed photo bytes are rejected without recovery output", async t => {
  const f = await fixture(t);
  for (const url of [
    "http://fathern8092.github.io/mini-apps/recipes/photos/food.png",
    "https://name:password@fathern8092.github.io/mini-apps/recipes/photos/food.png",
    "https://localhost/private.png", "https://example.com/image.png",
    "../sleevenote/icon-192.png", "photos/%2f..%2fprivate.png",
    "https://fathern8092.github.io/mini-apps/recipes/photos/food.png?token=secret",
  ]) assert.throws(() => photoURL(url));
  const url = new URL("photos/food.png", APP_URL).href;
  f.state.source.recipes[0].photo = { src: url, alt: "" };
  f.state.photos.set(url, PNG);
  const manifest = await snapshot({ outputDir: f.output, fetchImpl: f.fetchImpl });
  await fs.writeFile(path.join(f.output, manifest.photos[0].path), Buffer.concat([PNG, Buffer.from([1])]));
  await assert.rejects(restore({ inputDir: f.output, outputDir: path.join(f.root, "bad-restore") }), /checksum/);
  await assert.rejects(fs.stat(path.join(f.root, "bad-restore")), { code: "ENOENT" });
  await fs.writeFile(path.join(f.output, manifest.photos[0].path), PNG);
  manifest.photos[0].path = "../outside.png";
  await fs.writeFile(path.join(f.output, "manifest.json"), JSON.stringify(manifest));
  await assert.rejects(verifySnapshot(f.output), /path|checksum/);
});

test("portable branch files restore without the source checkout or any network access", async t => {
  const f = await fixture(t);
  await snapshot({ outputDir: f.output, fetchImpl: f.fetchImpl });
  const portable = path.join(f.root, "downloaded-zip");
  await fs.mkdir(path.join(portable, "recipes", "tools"), { recursive: true });
  await fs.copyFile(fileURLToPath(new URL("./backup.mjs", import.meta.url)), path.join(portable, "recipes/tools/backup.mjs"));
  await fs.copyFile(fileURLToPath(new URL("../model.js", import.meta.url)), path.join(portable, "recipes/model.js"));
  await fs.cp(f.output, path.join(portable, "backups"), { recursive: true });
  await fs.writeFile(path.join(portable, "offline.mjs"), "globalThis.fetch = () => { throw new Error('Network must not be used'); };\n");
  const result = await run(process.execPath, ["--import", "./offline.mjs", "recipes/tools/backup.mjs", "restore", "--input", "backups", "--output", "recovered"], { cwd: portable });
  assert.match(result.stdout, /Recovery prepared: 1 recipes/);
  assert.equal(result.stdout.includes("Our family flatbreads"), false);
  const restored = JSON.parse(await fs.readFile(path.join(portable, "recovered/import-001.json")));
  assert.equal(restored.recipes[0].id, "family-flatbreads");
});

test("restore splits large cookbooks into bounded imports and refuses oversized photo embedding clearly", async t => {
  const f = await fixture(t);
  f.state.source.recipes = Array.from({ length: 14 }, (_, index) => ({ ...recipe("recipe-" + index), steps: Array(6).fill("s".repeat(99000)) }));
  await snapshot({ outputDir: f.output, fetchImpl: f.fetchImpl });
  const destination = path.join(f.root, "parts");
  const result = await restore({ inputDir: f.output, outputDir: destination });
  assert.equal(result.files.length, 2);
  let count = 0;
  for (const filename of result.files) {
    const bytes = await fs.readFile(path.join(destination, filename));
    assert.ok(bytes.length <= 7900000);
    count += JSON.parse(bytes).recipes.length;
  }
  assert.equal(count, 14);

  const largeOutput = path.join(f.root, "large-photo-backup");
  f.state.source = { schemaVersion: 1, revision: 1, recipes: [recipe("large-photo", { src: "./photos/large.png", alt: "Large photo" })] };
  f.state.photos.set(new URL("photos/large.png", APP_URL).href, Buffer.concat([PNG, Buffer.alloc(800000)]));
  await snapshot({ outputDir: largeOutput, fetchImpl: f.fetchImpl });
  await assert.rejects(restore({ inputDir: largeOutput, outputDir: path.join(f.root, "too-large") }), /upload limit.*original is preserved/);
  await assert.rejects(fs.stat(path.join(f.root, "too-large")), { code: "ENOENT" });
  await verifySnapshot(largeOutput);

  // A photo can individually fit the upload limit while text + embedded photo
  // exceeds the API's pre-import per-recipe limit. Keep that backup portable.
  const servicePhoto = Buffer.concat([PNG, Buffer.alloc(650000)]);
  const serviceURL = new URL("/api/photos/" + hash(servicePhoto) + ".png", DEFAULT_API).href;
  f.state.photos.set(serviceURL, servicePhoto);
  f.state.source = { schemaVersion: 1, revision: 1, recipes: [{
    ...recipe("long-recipe", { src: serviceURL, alt: "Service photo" }),
    steps: Array(12).fill("s".repeat(99000)),
  }] };
  const combinedOutput = path.join(f.root, "combined-limit-backup");
  await snapshot({ outputDir: combinedOutput, fetchImpl: f.fetchImpl });
  await assert.rejects(restore({ inputDir: combinedOutput, outputDir: path.join(f.root, "combined-too-large") }), /recipe exceeds.*embedding its photo/);
  await assert.rejects(fs.stat(path.join(f.root, "combined-too-large")), { code: "ENOENT" });
  await verifySnapshot(combinedOutput);
});

test("an explicit deletion allows a fresh backup of the remaining cooking history", async t => {
  const f = await fixture(t);
  const old = recipe("archived");
  f.state.source.recipes.push(old);
  await snapshot({ outputDir: f.output, fetchImpl: f.fetchImpl });
  f.state.source.revision++;
  const current = f.state.source.recipes[0];
  f.state.source.recipes = [Model.recordCookDay(current, "2026-12-09"), Model.deletionRecord(old.id)];
  await snapshot({ outputDir: f.output, fetchImpl: f.fetchImpl });
  const { cookbook } = await verifySnapshot(f.output);
  assert.deepEqual(cookbook.recipes.map(item => item.id), [current.id]);
  assert.deepEqual(cookbook.recipes[0].cookedDates, ["2026-12-09"]);
});
