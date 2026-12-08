import seedDocument from "./seed-recipes.json" with { type: "json" };
import {
  SECTIONS, MAX_RECIPE_BYTES, normalizeCatalogue, normalizeRecipe,
  normalizeSection, getSection, recipeId,
} from "./recipe-model.mjs";

export const LIMITS = Object.freeze({ requestBytes: 8000000, cookbookBytes: 20000000, recipes: 1000 });
const encoder = new TextEncoder();
const columns = Object.freeze({ details: "details_json", ingredients: "ingredients_json", steps: "steps_json", notes: "notes_json" });
const imageTypes = Object.freeze({ jpeg: { extension: "jpg", mime: "image/jpeg" }, png: { extension: "png", mime: "image/png" }, webp: { extension: "webp", mime: "image/webp" } });
const seed = normalizeCatalogue(seedDocument);
const byteSize = value => encoder.encode(typeof value === "string" ? value : JSON.stringify(value)).byteLength;
const same = (left, right) => JSON.stringify(left) === JSON.stringify(right);
const own = (object, key) => Object.prototype.hasOwnProperty.call(object, key);

class ApiError extends Error {
  constructor(status, code, message, catalogue) {
    super(message);
    this.status = status;
    this.code = code;
    this.catalogue = catalogue;
  }
}

function headers(extra = {}) {
  return {
    "Access-Control-Allow-Origin": "*",
    "Access-Control-Allow-Methods": "GET, HEAD, PATCH, POST, OPTIONS",
    "Access-Control-Allow-Headers": "Content-Type, If-None-Match",
    "Access-Control-Expose-Headers": "ETag, Retry-After",
    "Access-Control-Max-Age": "86400",
    "Cache-Control": "no-store",
    "X-Content-Type-Options": "nosniff",
    ...extra,
  };
}

function json(data, status = 200, extra = {}) {
  return new Response(JSON.stringify(data), {
    status,
    headers: headers({ "Content-Type": "application/json; charset=utf-8", ...extra }),
  });
}

function validate(action) {
  try { return action(); }
  catch (error) {
    if (error instanceof ApiError) throw error;
    throw new ApiError(400, "VALIDATION_ERROR", error.message || "The recipe data is not valid.");
  }
}

async function readPayload(request) {
  if (request.headers.get("Content-Type")?.split(";", 1)[0].trim().toLowerCase() !== "application/json") {
    throw new ApiError(415, "UNSUPPORTED_MEDIA_TYPE", "Send recipe changes as application/json.");
  }
  const declaredLength = Number(request.headers.get("Content-Length"));
  if (declaredLength > LIMITS.requestBytes) throw new ApiError(413, "PAYLOAD_TOO_LARGE", "Choose a recipe file smaller than 8 MB.");
  if (!request.body) throw new ApiError(400, "VALIDATION_ERROR", "The request body is empty.");
  const reader = request.body.getReader();
  let length = 0;
  const chunks = [];
  try {
    while (true) {
      const { value, done } = await reader.read();
      if (done) break;
      length += value.byteLength;
      if (length > LIMITS.requestBytes) {
        await reader.cancel();
        throw new ApiError(413, "PAYLOAD_TOO_LARGE", "Choose a recipe file smaller than 8 MB.");
      }
      chunks.push(value);
    }
  } finally { reader.releaseLock(); }
  const bytes = new Uint8Array(length);
  let offset = 0;
  for (const chunk of chunks) { bytes.set(chunk, offset); offset += chunk.byteLength; }
  try {
    const value = JSON.parse(new TextDecoder("utf-8", { fatal: true }).decode(bytes));
    if (!value || typeof value !== "object" || Array.isArray(value)) throw new Error("Expected an object");
    return value;
  } catch { throw new ApiError(400, "VALIDATION_ERROR", "The request must contain a valid JSON object."); }
}

function recipeValues(recipe) {
  return [
    recipe.id,
    JSON.stringify(getSection(recipe, "details")),
    JSON.stringify(recipe.ingredients),
    JSON.stringify(recipe.steps),
    JSON.stringify(recipe.notes),
    recipe.updatedAt,
    byteSize(recipe),
  ];
}

function upsertStatement(db, recipe, token, seedOnly = false) {
  return db.prepare(`
    INSERT INTO recipes (id, details_json, ingredients_json, steps_json, notes_json, updated_at, byte_size)
    SELECT ?, ?, ?, ?, ?, ?, ?
    WHERE EXISTS (SELECT 1 FROM cookbook_meta WHERE id = 1 AND mutation_id = ?)
    ON CONFLICT (id) DO ${seedOnly ? "NOTHING" : `UPDATE SET
      details_json = excluded.details_json,
      ingredients_json = excluded.ingredients_json,
      steps_json = excluded.steps_json,
      notes_json = excluded.notes_json,
      updated_at = excluded.updated_at,
      byte_size = excluded.byte_size`}
  `).bind(...recipeValues(recipe), token);
}

async function ensureSeeded(db) {
  if (await db.prepare("SELECT revision FROM cookbook_meta WHERE id = 1").first()) return;
  const token = crypto.randomUUID();
  // This data operation runs once, atomically. Migrations contain schema only.
  // Concurrent first visits cannot insert duplicates or replace online edits.
  await db.batch([
    db.prepare("INSERT OR IGNORE INTO cookbook_meta (id, revision, mutation_id) VALUES (1, 1, ?)").bind(token),
    ...seed.recipes.map(recipe => upsertStatement(db, recipe, token, true)),
  ]);
}

async function readSnapshot(db) {
  // D1 batches are transactions: revision and recipes come from one snapshot.
  const results = await db.batch([
    db.prepare("SELECT revision FROM cookbook_meta WHERE id = 1"),
    db.prepare("SELECT id, details_json, ingredients_json, steps_json, notes_json, updated_at FROM recipes ORDER BY id"),
  ]);
  const revision = results[0].results[0]?.revision;
  if (!Number.isSafeInteger(revision) || revision < 1) throw new Error("Missing cookbook revision");
  const recipes = results[1].results.map(row => normalizeRecipe({
    id: row.id,
    ...JSON.parse(row.details_json),
    ingredients: JSON.parse(row.ingredients_json),
    steps: JSON.parse(row.steps_json),
    notes: JSON.parse(row.notes_json),
    updatedAt: row.updated_at,
  }));
  return { schemaVersion: 1, revision, recipes };
}

function imageBytes(photo) {
  const match = /^data:image\/(jpeg|png|webp);base64,([a-z0-9+/]+={0,2})$/i.exec(photo.src);
  if (!match) throw new ApiError(400, "VALIDATION_ERROR", "Photos must be JPEG, PNG or WebP images.");
  let bytes;
  try { bytes = Uint8Array.from(atob(match[2]), character => character.charCodeAt(0)); }
  catch { throw new ApiError(400, "VALIDATION_ERROR", "The uploaded photo could not be decoded."); }
  const type = match[1].toLowerCase();
  const has = (offset, sequence) => sequence.every((value, index) => bytes[offset + index] === value);
  const valid = bytes.length >= 12 && (
    type === "jpeg" && has(0, [0xff, 0xd8, 0xff]) && has(bytes.length - 2, [0xff, 0xd9]) ||
    type === "png" && has(0, [0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a]) ||
    type === "webp" && has(0, [0x52, 0x49, 0x46, 0x46]) && has(8, [0x57, 0x45, 0x42, 0x50])
  );
  if (!valid) throw new ApiError(400, "VALIDATION_ERROR", "The photo contents do not match a supported image type.");
  return { bytes, type };
}

async function storePhoto(photo, request, bucket, write = true) {
  if (!photo || !/^data:/i.test(photo.src)) return photo;
  const { bytes, type } = imageBytes(photo);
  const hash = [...new Uint8Array(await crypto.subtle.digest("SHA-256", bytes))].map(value => value.toString(16).padStart(2, "0")).join("");
  const { extension, mime } = imageTypes[type];
  const filename = hash + "." + extension;
  if (write) {
    if (!bucket) throw new ApiError(503, "PHOTO_STORAGE_UNAVAILABLE", "Photo storage is temporarily unavailable. Please try again.");
    await bucket.put("photos/" + filename, bytes, {
      httpMetadata: { contentType: mime, cacheControl: "public, max-age=31536000, immutable" },
    });
  }
  return { src: new URL("/api/photos/" + filename, request.url).href, alt: photo.alt };
}

async function materializeSection(section, value, request, bucket, write = true) {
  const result = validate(() => normalizeSection(section, value));
  if (section === "details") result.photo = await storePhoto(result.photo, request, bucket, write);
  return result;
}

function changedRecipe(recipe, section, value, updatedAt) {
  return validate(() => normalizeRecipe({
    ...recipe,
    ...(section === "details" ? value : { [section]: value }),
    updatedAt,
  }));
}

function assertCookbookSize(recipes) {
  if (recipes.length > LIMITS.recipes) throw new ApiError(413, "COOKBOOK_TOO_LARGE", "The cookbook can hold up to 1,000 recipes.");
  if (recipes.reduce((total, recipe) => total + byteSize(recipe), 0) > LIMITS.cookbookBytes) {
    throw new ApiError(413, "COOKBOOK_TOO_LARGE", "The cookbook has reached its 20 MB text limit. Shorten a recipe before adding more.");
  }
}

async function patchSection(request, db, bucket, id, section) {
  validate(() => recipeId(id));
  if (!SECTIONS.includes(section)) throw new ApiError(404, "NOT_FOUND", "That recipe section does not exist.");
  const payload = await readPayload(request);
  if (!own(payload, "base") || !own(payload, "value")) {
    throw new ApiError(400, "VALIDATION_ERROR", "Include the original section as base and the edited section as value.");
  }
  const snapshot = await readSnapshot(db);
  const recipe = snapshot.recipes.find(item => item.id === id);
  if (!recipe) throw new ApiError(404, "NOT_FOUND", "That recipe does not exist.");
  const base = await materializeSection(section, payload.base, request, bucket, false);
  const value = await materializeSection(section, payload.value, request, bucket);
  const current = getSection(recipe, section);
  // A response may have been lost after a previous successful commit.
  if (same(current, value)) return json(await readSnapshot(db));
  if (!same(current, base)) throw new ApiError(409, "CONFLICT", "Someone changed this section while you were editing. Your draft has not replaced their version.", snapshot);
  const now = new Date().toISOString();
  const updated = changedRecipe(recipe, section, value, now);
  assertCookbookSize(snapshot.recipes.map(item => item.id === id ? updated : item));
  const column = columns[section]; // Fixed allowlist above, never an arbitrary SQL identifier.
  const serialized = JSON.stringify(value);
  const valueBytes = byteSize(serialized);
  const dateBytes = byteSize(now);
  const token = crypto.randomUUID();
  // The compare-and-swap and update share one transaction. Independent section
  // edits can commit without replacing each other. Byte limits are guarded too,
  // including a race where two sections grow at the same time.
  const results = await db.batch([
    db.prepare(`
      UPDATE cookbook_meta SET revision = revision + 1, mutation_id = ?
      WHERE id = 1 AND EXISTS (
        SELECT 1 FROM recipes AS r WHERE r.id = ? AND r.${column} = ?
        AND r.byte_size - length(CAST(r.${column} AS BLOB)) + ?
          - length(CAST(r.updated_at AS BLOB)) + ? <= ?
        AND (SELECT COALESCE(SUM(byte_size), 0) FROM recipes)
          - length(CAST(r.${column} AS BLOB)) + ?
          - length(CAST(r.updated_at AS BLOB)) + ? <= ?
      )
    `).bind(token, id, JSON.stringify(base), valueBytes, dateBytes, MAX_RECIPE_BYTES, valueBytes, dateBytes, LIMITS.cookbookBytes),
    db.prepare(`
      UPDATE recipes SET
        byte_size = byte_size - length(CAST(${column} AS BLOB)) + ? - length(CAST(updated_at AS BLOB)) + ?,
        ${column} = ?, updated_at = ?
      WHERE id = ? AND EXISTS (SELECT 1 FROM cookbook_meta WHERE id = 1 AND mutation_id = ?)
    `).bind(valueBytes, dateBytes, serialized, now, id, token),
  ]);
  const latest = await readSnapshot(db);
  if (results[0].meta.changes === 0) {
    const latestRecipe = latest.recipes.find(item => item.id === id);
    if (latestRecipe && same(getSection(latestRecipe, section), value)) return json(latest);
    if (latestRecipe && same(getSection(latestRecipe, section), base)) {
      const latestEdited = changedRecipe(latestRecipe, section, value, now);
      assertCookbookSize(latest.recipes.map(item => item.id === id ? latestEdited : item));
    }
    throw new ApiError(409, "CONFLICT", "Someone changed this section while you were editing. Your draft has not replaced their version.", latest);
  }
  return json(latest);
}

async function importRecipes(request, db, bucket) {
  const payload = await readPayload(request);
  if (!Number.isSafeInteger(payload.baseRevision) || payload.baseRevision < 1) {
    throw new ApiError(400, "VALIDATION_ERROR", "Include the current cookbook revision as baseRevision.");
  }
  const incoming = validate(() => normalizeCatalogue(payload));
  if (!incoming.recipes.length) throw new ApiError(400, "VALIDATION_ERROR", "This file has no recipes to import.");
  const snapshot = await readSnapshot(db);
  if (payload.baseRevision !== snapshot.revision) {
    throw new ApiError(409, "CONFLICT", "The cookbook changed while you were importing. Review the latest recipes and try again.", snapshot);
  }
  if (payload.operation === "delete") {
    if (incoming.recipes.some(recipe => recipe.title !== "Deleted recipe" || !recipe.tags.includes("\u2063kins-cookbook/deleted/v1"))) {
      throw new ApiError(400, "VALIDATION_ERROR", "Send only deletion records in a delete operation.");
    }
    const ids = incoming.recipes.map(recipe => recipe.id);
    const existingIds = new Set(snapshot.recipes.map(recipe => recipe.id));
    if (ids.some(id => !existingIds.has(id))) {
      throw new ApiError(409, "CONFLICT", "The selection has changed. Review the remaining recipes.", snapshot);
    }
    const token = crypto.randomUUID();
    const [guard] = await db.batch([
      db.prepare("UPDATE cookbook_meta SET revision = revision + 1, mutation_id = ? WHERE id = 1 AND revision = ?").bind(token, payload.baseRevision),
      db.prepare(`DELETE FROM recipes WHERE id IN (SELECT value FROM json_each(?))
        AND EXISTS (SELECT 1 FROM cookbook_meta WHERE id = 1 AND mutation_id = ?)`).bind(JSON.stringify(ids), token),
    ]);
    const latest = await readSnapshot(db);
    if (!guard.meta.changes) throw new ApiError(409, "CONFLICT", "The cookbook changed. Review your selection again.", latest);
    return json(latest);
  }
  const now = new Date().toISOString();
  const replacements = [];
  for (const recipe of incoming.recipes) {
    replacements.push(validate(() => normalizeRecipe({ ...recipe, updatedAt: now })));
    const current = replacements[replacements.length - 1];
    current.photo = await storePhoto(current.photo, request, bucket);
  }
  const merged = new Map(snapshot.recipes.map(recipe => [recipe.id, recipe]));
  for (const recipe of replacements) merged.set(recipe.id, recipe);
  assertCookbookSize([...merged.values()]);
  const token = crypto.randomUUID();
  const results = await db.batch([
    db.prepare("UPDATE cookbook_meta SET revision = revision + 1, mutation_id = ? WHERE id = 1 AND revision = ?").bind(token, payload.baseRevision),
    ...replacements.map(recipe => upsertStatement(db, recipe, token)),
  ]);
  const latest = await readSnapshot(db);
  if (results[0].meta.changes === 0) {
    throw new ApiError(409, "CONFLICT", "The cookbook changed while you were importing. Nothing from this import was replaced. Review the latest recipes and try again.", latest);
  }
  return json(latest);
}

async function photoResponse(request, bucket, filename) {
  if (!/^[a-f0-9]{64}\.(jpg|png|webp)$/.test(filename)) throw new ApiError(404, "NOT_FOUND", "That photo does not exist.");
  if (!bucket) throw new ApiError(503, "PHOTO_STORAGE_UNAVAILABLE", "Photo storage is temporarily unavailable. Please try again.");
  const object = await bucket.get("photos/" + filename);
  if (!object) throw new ApiError(404, "NOT_FOUND", "That photo does not exist.");
  const extension = filename.split(".").at(-1);
  const mime = extension === "jpg" ? "image/jpeg" : "image/" + extension;
  const etag = object.httpEtag || (object.etag ? `"${object.etag}"` : undefined);
  const responseHeaders = headers({ "Content-Type": mime, "Cache-Control": "public, max-age=31536000, immutable" });
  if (etag) responseHeaders.ETag = etag;
  if (Number.isSafeInteger(object.size)) responseHeaders["Content-Length"] = String(object.size);
  if (etag && request.headers.get("If-None-Match") === etag) return new Response(null, { status: 304, headers: responseHeaders });
  return new Response(request.method === "HEAD" ? null : object.body, { status: 200, headers: responseHeaders });
}

export async function handleRecipesRequest(request, db, bucket) {
  try {
    if (request.method === "OPTIONS") return new Response(null, { status: 204, headers: headers() });
    const path = new URL(request.url).pathname.replace(/\/+$/, "");
    const photoMatch = /^\/api\/photos\/([^/]+)$/.exec(path);
    if (photoMatch && ["GET", "HEAD"].includes(request.method)) return await photoResponse(request, bucket, photoMatch[1]);
    const patchMatch = /^\/api\/recipes\/([^/]+)\/sections\/([^/]+)$/.exec(path);
    const isCollection = path === "/api/recipes";
    const isImport = path === "/api/recipes/import";
    if (!isCollection && !isImport && !patchMatch && !photoMatch) throw new ApiError(404, "NOT_FOUND", "That endpoint does not exist.");
    const allowed = isCollection ? ["GET", "HEAD"] : isImport ? ["POST"] : patchMatch ? ["PATCH"] : ["GET", "HEAD"];
    if (!allowed.includes(request.method)) return json({ error: "That method is not supported.", code: "METHOD_NOT_ALLOWED" }, 405, { Allow: [...allowed, "OPTIONS"].join(", ") });
    if (!db) throw new ApiError(503, "DATABASE_UNAVAILABLE", "The shared cookbook is temporarily unavailable. Please try again.");
    await ensureSeeded(db);
    if (isCollection) {
      const response = json(await readSnapshot(db));
      return request.method === "HEAD" ? new Response(null, { status: response.status, headers: response.headers }) : response;
    }
    if (isImport) return await importRecipes(request, db, bucket);
    let id, section;
    try { id = decodeURIComponent(patchMatch[1]); section = decodeURIComponent(patchMatch[2]); }
    catch { throw new ApiError(400, "VALIDATION_ERROR", "The recipe address is not valid."); }
    return await patchSection(request, db, bucket, id, section);
  } catch (error) {
    if (error instanceof ApiError) {
      return json({ error: error.message, code: error.code, ...(error.catalogue ? { catalogue: error.catalogue } : {}) }, error.status);
    }
    // Avoid exposing database internals, object keys or request data publicly.
    return json({ error: "The shared cookbook is temporarily unavailable. Please try again.", code: "SERVER_ERROR" }, 503);
  }
}
