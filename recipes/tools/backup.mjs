#!/usr/bin/env node
// Read-only backups and offline recovery. This tool never sends a write request.
import { createHash, randomUUID } from "node:crypto";
import { createRequire } from "node:module";
import { promises as fs } from "node:fs";
import path from "node:path";
import { fileURLToPath } from "node:url";

const require = createRequire(import.meta.url);
const Model = require("../model.js");
export const DEFAULT_API = "https://family-table-recipes-dan.kindheartedscone1.chatgpt.site/api/recipes";
export const APP_URL = "https://fathern8092.github.io/mini-apps/recipes/";
const API_ORIGIN = new URL(DEFAULT_API).origin;
const APP = new URL(APP_URL);
const LIMITS = { catalogue: 21000000, recipeTotal: 20000000, photo: 10000000, import: 7900000 };
const PHOTO_PATH = /^photos\/([a-f0-9]{64})\.(jpg|png|webp)$/;
const sha256 = bytes => createHash("sha256").update(bytes).digest("hex");
const serialise = value => Buffer.from(JSON.stringify(value, null, 2) + "\n");
const size = value => Buffer.byteLength(JSON.stringify(value));
class BackupError extends Error {}

function check(condition, message) { if (!condition) throw new BackupError(message); }

function sourceURL(value) {
  let url;
  try { url = new URL(value); } catch { throw new BackupError("The source API address is invalid."); }
  check(url.href === DEFAULT_API, "Only the configured Kin's Cookbook API can be backed up by this tool.");
  return url;
}

export function photoURL(value) {
  check(typeof value === "string" && !/[\u0000-\u001f\u007f\\]/.test(value), "A photo address is unsafe.");
  let url;
  try { url = new URL(value, APP_URL); } catch { throw new BackupError("A photo address is invalid."); }
  check(url.protocol === "https:" && !url.username && !url.password && !url.hash && !url.search, "Photo addresses must use HTTPS without credentials, queries or fragments.");
  // Exact trusted origins avoid SSRF and DNS-rebinding risks from arbitrary URLs.
  // Every redirect is checked again before another request is sent.
  if (url.origin === API_ORIGIN) {
    check(/^\/api\/photos\/[a-f0-9]{64}\.(jpg|png|webp)$/.test(url.pathname), "A shared photo address is not recognised.");
  } else if (url.origin === APP.origin) {
    check(url.pathname.startsWith(APP.pathname), "A repository photo is outside the recipe app.");
    const suffix = url.pathname.slice(APP.pathname.length);
    for (const segment of suffix.split("/")) {
      let decoded;
      try { decoded = decodeURIComponent(segment); } catch { throw new BackupError("A repository photo path is invalid."); }
      check(decoded && decoded !== "." && decoded !== ".." && !/[\/\\\u0000-\u001f\u007f]/.test(decoded), "A repository photo path is unsafe.");
    }
    check(/\.(?:jpe?g|png|webp)$/i.test(suffix), "Repository photos must be JPEG, PNG or WebP files.");
  } else {
    throw new BackupError("A photo is hosted outside the supported Sites and recipe-repository locations. Upload it through Kin's Cookbook or store it with the app before backing up.");
  }
  return url;
}

async function boundedResponse(response, limit) {
  check(response.ok, "A backup download failed (HTTP " + response.status + ").");
  const declared = Number(response.headers.get("content-length"));
  check(!Number.isFinite(declared) || declared <= limit, "A backup download exceeds the size limit.");
  check(response.body, "A backup download returned no content.");
  const reader = response.body.getReader();
  const chunks = [];
  let count = 0;
  try {
    while (true) {
      const { done, value } = await reader.read();
      if (done) break;
      count += value.byteLength;
      if (count > limit) { await reader.cancel(); throw new BackupError("A backup download exceeds the size limit."); }
      chunks.push(Buffer.from(value));
    }
  } finally { reader.releaseLock(); }
  return Buffer.concat(chunks, count);
}

async function download(url, limit, fetchImpl, isPhoto) {
  let current = isPhoto ? photoURL(url) : sourceURL(url);
  for (let redirects = 0; redirects <= 4; redirects++) {
    const response = await fetchImpl(current.href, { method: "GET", redirect: "manual", signal: AbortSignal.timeout(20000), headers: { Accept: isPhoto ? "image/png,image/jpeg,image/webp" : "application/json" } });
    if ([301, 302, 303, 307, 308].includes(response.status)) {
      const location = response.headers.get("location");
      await response.body?.cancel();
      check(location && redirects < 4, "A backup download has an invalid redirect chain.");
      let target;
      try { target = new URL(location, current).href; } catch { throw new BackupError("A backup redirect address is invalid."); }
      current = isPhoto ? photoURL(target) : sourceURL(target);
      continue;
    }
    check(!response.redirected, "A download followed a redirect without validation.");
    return { bytes: await boundedResponse(response, limit), finalUrl: current.href };
  }
  throw new BackupError("A backup download has too many redirects.");
}

function imageType(bytes) {
  const starts = (offset, values) => values.every((value, index) => bytes[offset + index] === value);
  if (bytes.length >= 12 && starts(0, [0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a])) return { extension: "png", mimeType: "image/png" };
  if (bytes.length >= 12 && starts(0, [0xff, 0xd8, 0xff]) && starts(bytes.length - 2, [0xff, 0xd9])) return { extension: "jpg", mimeType: "image/jpeg" };
  if (bytes.length >= 12 && starts(0, [0x52, 0x49, 0x46, 0x46]) && starts(8, [0x57, 0x45, 0x42, 0x50])) return { extension: "webp", mimeType: "image/webp" };
  throw new BackupError("A photo download is not a supported JPEG, PNG or WebP image.");
}

async function regularFile(filename, maximum) {
  const stat = await fs.lstat(filename);
  check(stat.isFile() && !stat.isSymbolicLink() && stat.size <= maximum, "A backup file is unsafe or exceeds the size limit.");
  return fs.readFile(filename);
}

async function directoryExists(directory) {
  try {
    const stat = await fs.lstat(directory);
    check(stat.isDirectory() && !stat.isSymbolicLink(), "The backup directory must be a real directory, not a link.");
    return true;
  } catch (error) { if (error.code === "ENOENT") return false; throw error; }
}

function contentDigest(cookbook, photos) {
  return sha256(JSON.stringify({
    cookbook: { sha256: cookbook.sha256, bytes: cookbook.bytes },
    photos: [...photos].sort((a, b) => a.path.localeCompare(b.path)).map(photo => ({ path: photo.path, sha256: photo.sha256, bytes: photo.bytes, mimeType: photo.mimeType })),
  }));
}

export async function verifySnapshot(inputDir) {
  const root = path.resolve(inputDir);
  check(await directoryExists(root), "The backup directory does not exist.");
  const manifest = JSON.parse((await regularFile(path.join(root, "manifest.json"), 2000000)).toString("utf8"));
  check(manifest.backupVersion === 1 && manifest.cookbook?.path === "cookbook.json" && Array.isArray(manifest.photos), "The backup manifest format is not supported.");
  sourceURL(manifest.source?.apiUrl);
  check(Number.isSafeInteger(manifest.source.revision) && manifest.source.revision > 0, "The source revision is invalid.");
  check(typeof manifest.capturedAt === "string" && /^\d{4}-\d{2}-\d{2}T.+Z$/.test(manifest.capturedAt) && Number.isFinite(Date.parse(manifest.capturedAt)), "The capture timestamp is invalid.");
  if (manifest.source.toolCommit !== undefined) check(/^[a-f0-9]{40}$/.test(manifest.source.toolCommit), "The recovery-tool commit is invalid.");
  const cookbookBytes = await regularFile(path.join(root, "cookbook.json"), LIMITS.catalogue * 2);
  check(cookbookBytes.length === manifest.cookbook.bytes && sha256(cookbookBytes) === manifest.cookbook.sha256, "The cookbook checksum does not match the manifest.");
  const cookbook = Model.normalizeCatalogue(JSON.parse(cookbookBytes.toString("utf8")));
  check(cookbook.recipes.length === manifest.source.recipeCount && cookbook.recipes.length > 0, "The backup recipe count is invalid.");
  check(cookbook.recipes.reduce((total, recipe) => total + size(recipe), 0) <= LIMITS.recipeTotal, "The backup cookbook exceeds the size limit.");
  const photos = new Map();
  if (manifest.photos.length) check(await directoryExists(path.join(root, "photos")), "The photo directory is missing.");
  for (const entry of manifest.photos) {
    const match = typeof entry.path === "string" && PHOTO_PATH.exec(entry.path);
    check(match && match[1] === entry.sha256 && !photos.has(entry.path), "A photo path or checksum in the manifest is invalid.");
    check(Array.isArray(entry.sources) && entry.sources.length > 0, "A photo source mapping is missing.");
    for (const source of entry.sources) { photoURL(source.url); photoURL(source.finalUrl); }
    const bytes = await regularFile(path.join(root, entry.path), LIMITS.photo);
    const type = imageType(bytes);
    check(bytes.length === entry.bytes && sha256(bytes) === entry.sha256 && type.extension === match[2] && type.mimeType === entry.mimeType, "A photo checksum or image type does not match the manifest.");
    photos.set(entry.path, { ...entry, bytesData: bytes });
  }
  for (const recipe of cookbook.recipes) {
    if (!recipe.photo) continue;
    const photo = photos.get(recipe.photo.src);
    check(photo && photo.sources.some(source => source.recipeId === recipe.id), "A recipe photo is not fully included in this backup.");
  }
  check(contentDigest(manifest.cookbook, manifest.photos) === manifest.contentDigest, "The backup content digest does not match.");
  return { manifest, cookbook, photos };
}

async function previousSnapshot(directory) {
  if (!directory || !await directoryExists(directory)) return null;
  if ((await fs.readdir(directory)).length === 0) return null;
  return verifySnapshot(directory);
}

async function retainPhotos(previousDir, stage) {
  const directory = path.join(previousDir, "photos");
  if (!await directoryExists(directory)) return;
  for (const filename of await fs.readdir(directory)) {
    const match = PHOTO_PATH.exec("photos/" + filename);
    check(match, "An historical photo filename is unsafe.");
    const bytes = await regularFile(path.join(directory, filename), LIMITS.photo);
    check(sha256(bytes) === match[1] && imageType(bytes).extension === match[2], "An historical photo has a broken checksum.");
    await fs.writeFile(path.join(stage, "photos", filename), bytes);
  }
}

async function replaceDirectory(stage, output) {
  // Only a fully verified stage is installed. A failed rename restores the
  // previous directory; a process interruption also leaves its recovery copy.
  let previous;
  if (await directoryExists(output)) {
    previous = path.join(path.dirname(output), ".kins-cookbook-previous-" + randomUUID());
    await fs.rename(output, previous);
  }
  try { await fs.rename(stage, output); }
  catch (error) { if (previous) await fs.rename(previous, output); throw error; }
  if (previous) await fs.rm(previous, { recursive: true, force: true }).catch(() => {});
}

export async function snapshot({ outputDir, previousDir, api = DEFAULT_API, fetchImpl = globalThis.fetch, now = new Date(), toolCommit = process.env.BACKUP_SOURCE_COMMIT } = {}) {
  check(typeof outputDir === "string" && outputDir, "Supply an output directory.");
  const output = path.resolve(outputDir);
  check(output !== path.parse(output).root, "The filesystem root cannot be a backup directory.");
  const previousPath = previousDir ? path.resolve(previousDir) : output;
  check(previousPath === output || (!previousPath.startsWith(output + path.sep) && !output.startsWith(previousPath + path.sep)), "The previous snapshot and staging directory must not contain each other.");
  const previous = await previousSnapshot(previousPath);
  if (previousDir) check(previous, "The explicitly supplied previous backup is missing or empty. Restore that baseline before running the scheduled backup.");
  if (previousPath !== output && await directoryExists(output)) {
    check((await fs.readdir(output)).length === 0, "The staging output directory must be empty.");
  }
  sourceURL(api);
  if (toolCommit !== undefined && toolCommit !== "") check(/^[a-fA-F0-9]{40}$/.test(toolCommit), "BACKUP_SOURCE_COMMIT must be a full Git commit SHA.");
  const capturedAt = new Date(now).toISOString();
  const { bytes: received } = await download(api, LIMITS.catalogue, fetchImpl, false);
  const incoming = JSON.parse(received.toString("utf8"));
  const cookbook = Model.normalizeCatalogue(incoming, { shared: true });
  check(Number.isSafeInteger(incoming.revision) && incoming.revision > 0, "The source API did not return a valid revision.");
  check(cookbook.recipes.length > 0, "An empty source cookbook will not replace the last good backup.");
  check(cookbook.recipes.reduce((total, recipe) => total + size(recipe), 0) <= LIMITS.recipeTotal, "The source cookbook exceeds the size limit.");
  const sourceDigest = sha256(JSON.stringify(cookbook));
  if (previous) {
    check(incoming.revision >= previous.manifest.source.revision, "The source revision moved backwards; the last good backup has been kept.");
    // The validated v1 source retains explicit deletion records. They explain
    // missing live recipes, while an unexplained disappearance still fails.
    const ids = new Set(incoming.recipes.map(recipe => recipe.id));
    check(previous.cookbook.recipes.every(recipe => ids.has(recipe.id)), "Recipes disappeared from the source; the last good backup has been kept.");
    if (incoming.revision === previous.manifest.source.revision && previous.manifest.source.catalogueSha256) {
      check(sourceDigest === previous.manifest.source.catalogueSha256, "The source changed without a revision change; the last good backup has been kept.");
    }
  }
  await fs.mkdir(path.dirname(output), { recursive: true });
  const stage = await fs.mkdtemp(path.join(path.dirname(output), ".kins-cookbook-stage-"));
  try {
    await fs.mkdir(path.join(stage, "photos"));
    if (previous) await retainPhotos(previousPath, stage);
    const photoEntries = new Map();
    const downloaded = new Map();
    for (const recipe of cookbook.recipes) {
      if (!recipe.photo) continue;
      const original = photoURL(recipe.photo.src).href;
      let image = downloaded.get(original);
      if (!image) {
        image = await download(original, LIMITS.photo, fetchImpl, true);
        image.type = imageType(image.bytes);
        image.sha256 = sha256(image.bytes);
        for (const address of [original, image.finalUrl]) {
          const url = new URL(address);
          if (url.origin === API_ORIGIN) check(url.pathname.split("/").at(-1).split(".")[0] === image.sha256, "A shared photo checksum does not match its source address.");
        }
        downloaded.set(original, image);
      }
      const relative = "photos/" + image.sha256 + "." + image.type.extension;
      let entry = photoEntries.get(relative);
      if (!entry) {
        await fs.writeFile(path.join(stage, relative), image.bytes);
        entry = { path: relative, sha256: image.sha256, bytes: image.bytes.length, mimeType: image.type.mimeType, sources: [] };
        photoEntries.set(relative, entry);
      }
      entry.sources.push({ recipeId: recipe.id, url: original, finalUrl: image.finalUrl });
      recipe.photo.src = relative;
    }
    cookbook.recipes.sort((a, b) => a.id.localeCompare(b.id));
    const cookbookBytes = Buffer.from(JSON.stringify(cookbook) + "\n");
    const cookbookEntry = { path: "cookbook.json", sha256: sha256(cookbookBytes), bytes: cookbookBytes.length };
    const photos = [...photoEntries.values()].sort((a, b) => a.path.localeCompare(b.path));
    const manifest = {
      backupVersion: 1,
      capturedAt,
      source: { apiUrl: DEFAULT_API, revision: incoming.revision, recipeCount: cookbook.recipes.length, catalogueSha256: sourceDigest, ...(toolCommit ? { toolCommit: toolCommit.toLowerCase() } : {}) },
      cookbook: cookbookEntry,
      photos,
      contentDigest: contentDigest(cookbookEntry, photos),
    };
    await fs.writeFile(path.join(stage, "cookbook.json"), cookbookBytes);
    await fs.writeFile(path.join(stage, "manifest.json"), serialise(manifest));
    await verifySnapshot(stage);
    await replaceDirectory(stage, output);
    return manifest;
  } catch (error) {
    await fs.rm(stage, { recursive: true, force: true }).catch(() => {});
    throw error;
  }
}

export async function restore({ inputDir, outputDir } = {}) {
  check(typeof inputDir === "string" && typeof outputDir === "string", "Supply input and output directories.");
  const input = path.resolve(inputDir);
  const output = path.resolve(outputDir);
  check(output !== input && !input.startsWith(output + path.sep) && !output.startsWith(input + path.sep), "Restore output must be separate from the backup directory.");
  if (await directoryExists(output)) check((await fs.readdir(output)).length === 0, "The restore output directory must be empty.");
  const { cookbook, photos, manifest } = await verifySnapshot(input);
  const complete = [];
  for (const recipe of cookbook.recipes) {
    if (recipe.photo) {
      const image = photos.get(recipe.photo.src);
      const embedded = "data:" + image.mimeType + ";base64," + image.bytesData.toString("base64");
      check(embedded.length <= 1000000, "A backed-up photo exceeds the current app upload limit. The original is preserved in photos/. Upload it to a replacement image host or resize a copy before importing.");
      recipe.photo.src = embedded;
    }
    try { complete.push(Model.normalizeRecipe(recipe)); }
    catch { throw new BackupError("A recipe exceeds the current app import limit after embedding its photo. The full original is preserved in the backup. Host that photo separately and use its HTTPS address, or import the text first and add the saved photo in the app."); }
  }
  const parts = [];
  let current = [];
  for (const recipe of complete) {
    const candidate = { schemaVersion: 1, recipes: [...current, recipe] };
    if (serialise(candidate).length > LIMITS.import && current.length) { parts.push(current); current = []; }
    current.push(recipe);
    check(serialise({ schemaVersion: 1, recipes: current }).length <= LIMITS.import, "A recipe exceeds the current app import request limit.");
  }
  if (current.length) parts.push(current);
  await fs.mkdir(path.dirname(output), { recursive: true });
  const stage = await fs.mkdtemp(path.join(path.dirname(output), ".kins-cookbook-restore-"));
  try {
    const filenames = [];
    for (let index = 0; index < parts.length; index++) {
      const filename = "import-" + String(index + 1).padStart(3, "0") + ".json";
      await fs.writeFile(path.join(stage, filename), serialise({ schemaVersion: 1, recipes: parts[index] }));
      filenames.push(filename);
    }
    await fs.writeFile(path.join(stage, "RESTORE.txt"), [
      "Kin's Cookbook recovery files", "", "Backup captured: " + manifest.capturedAt,
      "Source revision: " + manifest.source.revision, "",
      "Import the numbered JSON files in order using Import recipes in Kin's Cookbook.",
      "Each file contains the actual photo bytes and needs no access to the former image host.",
      "Imports add or replace matching recipe IDs; they do not delete unrelated recipes.",
      "This tool has not contacted or changed any online cookbook.", "",
    ].join("\n"));
    await replaceDirectory(stage, output);
    return { files: filenames, recipeCount: complete.length, sourceRevision: manifest.source.revision };
  } catch (error) { await fs.rm(stage, { recursive: true, force: true }).catch(() => {}); throw error; }
}

async function cli(argv) {
  const mode = argv[0] && !argv[0].startsWith("--") ? argv.shift() : "snapshot";
  check(["snapshot", "restore", "verify"].includes(mode), "Use snapshot, restore or verify.");
  const options = {};
  while (argv.length) {
    const key = argv.shift();
    check(["--output", "--previous", "--api", "--input"].includes(key) && argv[0] && !argv[0].startsWith("--"), "Expected --output, --previous, --api or --input followed by a path or address.");
    check(!ownOption(options, key), "An option was repeated.");
    options[key] = argv.shift();
  }
  if (mode === "snapshot") {
    const result = await snapshot({ outputDir: options["--output"], previousDir: options["--previous"], api: options["--api"] || DEFAULT_API });
    console.log("Backup verified: " + result.source.recipeCount + " recipes; revision " + result.source.revision + "; captured " + result.capturedAt + ".");
  } else if (mode === "restore") {
    const result = await restore({ inputDir: options["--input"], outputDir: options["--output"] });
    console.log("Recovery prepared: " + result.recipeCount + " recipes in " + result.files.length + " import file(s). No online changes were made.");
  } else {
    const result = await verifySnapshot(options["--input"]);
    console.log("Backup checksums verified: " + result.cookbook.recipes.length + " recipes.");
  }
}

function ownOption(object, key) { return Object.prototype.hasOwnProperty.call(object, key); }
if (process.argv[1] && path.resolve(process.argv[1]) === fileURLToPath(import.meta.url)) {
  cli(process.argv.slice(2)).catch(error => {
    // Do not print request bodies, recipe text, credentials or arbitrary URLs.
    console.error(error instanceof BackupError ? "Backup/recovery failed: " + error.message : "Backup/recovery failed. The source could not be read or validated, or a file operation failed. No successful snapshot was published.");
    process.exitCode = 1;
  });
}
