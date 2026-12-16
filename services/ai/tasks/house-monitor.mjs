import { ensureAccounts } from "./house-account-store.mjs";
import { discoverAlerts } from "./house-discover-alerts.mjs";
import { ApiError } from "../shared/http.mjs";
import { apifyReader, apifyToken, DAILY } from "./house-tinder.mjs";
import { normalizeMonitor } from "./house-monitor-map.mjs";
import { ensureCatalogue, catalogueCursor, readCatalogue, applyCatalogue } from "./house-catalogue.mjs";

// Only Apify's scheduler starts a paid run. The Worker has read-only access.
// Never take a task, storage ID, field projection or filter from the phone.
const actor = "n4naRluZssknRCX3u";
const fields = "id,url,channel,currency,price,previousPrice,changeType,changes,firstVisibleDate,addedOrReduced,listingUpdateDate,listingUpdateReason,removalVerified,status,title,address,latitude,longitude,postcode,outcode,bedrooms,bathrooms,propertyType,tenure,sizeSqft,sizeSqm,description,summary,keyFeatures,mainImage,images,floorplans,nearestStations,agentName";
const resource = value => typeof value === "string" && /^[A-Za-z0-9_-]{1,100}$/.test(value);
const count = n => Number.isSafeInteger(n) && n >= 0;
function check(ok) {
  if (!ok) throw new ApiError(502, "Incomplete property check.");
}

export function matchesMonitor(input) {
  const empty = v => v == null || v === "" || Array.isArray(v) && !v.length;
  return input?.locations?.length === 1 && input.locations[0] === "Woking" &&
    input.channel === "sale" && String(input.radius) === String(DAILY.radiusMiles) &&
    input.minPrice === DAILY.minPrice && input.maxPrice === DAILY.maxPrice &&
    input.includeUnderOffer === true && input.includeDetails === true &&
    input.trackChanges === true && typeof input.onlyChanges === "boolean" &&
    input.maxResults === 0 && input.failOnSearchErrors === true &&
    input.snapshotStoreName === "house-tinder-woking-monitor-v1" &&
    ["startUrls","urls","searchUrls","propertyTypes","maxDaysSinceAdded","minBedrooms","maxBedrooms",
      "minBeds","maxBeds","mustHave","dontShow","keywords","furnishTypes"].every(k => empty(input[k]));
}

// A completed Actor process need not mean a complete Rightmove search.
// Compare independent totals before accepting a single new status or price.
export function validateReport(report, full) {
  const s = report?.searches?.[0];
  check(report?.searchesRequested === 1 && report.searchesCompleted === 1 &&
    report.searchesPartial === 0 && report.searchesFailed === 0 &&
    Array.isArray(report.searchesSkipped) && !report.searchesSkipped.length &&
    report.searches?.length === 1 && s?.status === "ok" && s.complete === true &&
    !s.truncated && !s.reason && s.input === "Woking" && s.channel === "sale" &&
    s.locationIdentifier === "REGION^1474" && (full || s.baseline === false) &&
    count(s.resultCount) && s.resultCount > 0 && s.resultCount === s.listingsScanned &&
    s.listingsScanned === report.listingsScanned && count(s.rowsEmitted) &&
    s.rowsEmitted === report.rowsEmitted && count(s.pages) && s.pages > 0);
  const c = s.changeCounts;
  check(["new","unchanged","price_reduced","price_increased","removed","status_changed"]
    .every(k => count(c?.[k]) && c[k] === report.changeCounts?.[k]));
  check(c.unchanged <= s.listingsScanned &&
    s.rowsEmitted === s.listingsScanned - (full ? 0 : c.unchanged) + c.removed &&
    (c.removed === 0 || s.removalsVerified >= c.removed));
  return { total:s.listingsScanned, emitted:s.rowsEmitted, removed:c.removed };
}

async function dataset(get, id, emitted) {
  const prefix = "/datasets/" + id + "/items?clean=false&fields=" + encodeURIComponent(fields);
  // Ask for one extra row on the last page to detect an incorrect run report.
  // A day with no changes must still have an empty dataset.
  const pageSize = 200;
  const pages = Math.max(1, Math.ceil(emitted / pageSize));
  const rows = [];
  for (let start = 0; start < pages; start += 4) {
    const group = await Promise.all(Array.from({length:Math.min(pages-start,4)}, async (_, i) => {
      const offset = (start + i) * pageSize;
      const expected = Math.min(emitted - offset, pageSize);
      const limit = expected + Number(offset + expected === emitted);
      const page = await get(prefix + "&offset=" + offset + "&limit=" + limit, "monitor dataset");
      check(Array.isArray(page) && page.length === expected);
      return page;
    }));
    for (const page of group) rows.push(...page);
  }
  return rows;
}

const statusTable = "CREATE TABLE IF NOT EXISTS house_sync (singleton INTEGER PRIMARY KEY CHECK (singleton=1), checked_at TEXT NOT NULL, stage TEXT NOT NULL)";
const taskTable = "CREATE TABLE IF NOT EXISTS house_monitor (singleton INTEGER PRIMARY KEY CHECK (singleton=1), task TEXT NOT NULL)";
async function record(db, stage) {
  await db.prepare("INSERT INTO house_sync (singleton,checked_at,stage) VALUES (1,?,?) ON CONFLICT(singleton) DO UPDATE SET checked_at=excluded.checked_at, stage=excluded.stage")
    .bind(new Date().toISOString(), stage).run();
}

// A restart can replay successful runs from the last committed cursor. A
// failed run, an expired history or a baseline reset breaks the delta chain.
// Only a newer verified full search can start a fresh chain in that case.
export async function syncMonitor(env, fetcher = fetch) {
  const db = env.HOUSE_DB;
  if (!db) return false;
  let stage = "setup";
  try {
    await db.batch([db.prepare(taskTable), db.prepare(statusTable)]);
    const config = await db.prepare("SELECT task FROM house_monitor WHERE singleton=1").first();
    const alerts=!!(env.HOUSE_GOOGLE_CLIENT_ID || env.HOUSE_ALLOWED_EMAILS);
    // ensureAccounts also prepares the catalogue. Avoid repeating D1 schema work per import.
    if(alerts)await ensureAccounts(db);
    else await ensureCatalogue(db);
    if (!config) return false;
    check(resource(config.task));
    stage = "runs";
    const get = apifyReader(apifyToken(env), fetcher, {daily:true});
    const [meta, previous, health] = await Promise.all([
      get("/actor-tasks/" + config.task + "/runs?desc=1&limit=16", "monitor runs"),
      catalogueCursor(db), db.prepare("SELECT stage FROM house_sync WHERE singleton=1").first()
    ]);
    check(Array.isArray(meta?.data?.items));
    const runs = meta.data.items.filter(r => !["READY","RUNNING","ABORTING","TIMING-OUT"].includes(r?.status));
    check(runs.length && runs[0]?.status === "SUCCEEDED");
    let cursor = previous;
    const index = runs.findIndex(r => r.id === previous?.runId);
    if (index === 0) {
      if (health?.stage !== "ok") await record(db, "ok");
      return true;
    }

    // With a weekly full scan, even ten days offline can be recovered in
    // one invocation. Never jump from one change-only run across a gap.
    stage = "history";
    const pending = [];
    for (const run of runs.slice(0, index < 0 ? runs.length : index)) {
      check(resource(run.id) && resource(run.defaultKeyValueStoreId) && resource(run.defaultDatasetId) &&
        (!run.actId || run.actId === actor) && run.status === "SUCCEEDED" &&
        Number.isFinite(Date.parse(run.finishedAt)));
      const base = "/key-value-stores/" + run.defaultKeyValueStoreId + "/records/";
      stage = "input";
      const input = await get(base + "INPUT", "monitor input");
      check(matchesMonitor(input));
      pending.unshift({run, base, full:!input.onlyChanges});
      if (!input.onlyChanges) break;
      stage = "history";
    }
    check(pending.length && (pending[0].full || index > 0 && previous));
    for (const {run, base, full} of pending) {
      const updatedAt = new Date(run.finishedAt).toISOString();
      check(!cursor || cursor.updatedAt < updatedAt);
      stage = "coverage";
      const report = await get(base + "OUTPUT", "monitor report");
      const {total, emitted, removed} = validateReport(report, full);
      stage = "dataset";
      const rows = await dataset(get, run.defaultDatasetId, emitted);
      const removals = rows.filter(r => r?.changeType === "removed");
      check(removals.length === removed && removals.every(r => r.removalVerified === true));
      stage = "mapping";
      const {listings, unavailable} = normalizeMonitor(rows, updatedAt);
      stage = "catalogue";
      cursor = await applyCatalogue(db, {runId:run.id, updatedAt, full, listings, unavailable,
        prepareAlerts:alerts ? discoverAlerts : undefined,
        progress:step=>{stage=step;},
        rawCount:rows.length, total, previousRunId:cursor?.runId});
    }
    await record(db, "ok");
    return true;
  } catch (err) {
    // Store a fixed diagnostic only. No request URLs, listings, keys or raw errors.
    if (/too many (subrequests|requests|queries)/i.test(err.message)) stage="quota";
    if (err instanceof ApiError && /\((401|403|404)\)/.test(err.message)) stage += "_access";
    try { await record(db, stage); } catch { /* D1 itself may be unavailable. */ }
    return false;
  }
}

export async function monitorCatalogue(env, since, allowPrevious=false) {
  const db = env.HOUSE_DB;
  if (!db) return null;
  // A just-bound database is empty until the first Cron Trigger fires.
  const ready = await db.prepare("SELECT name FROM sqlite_master WHERE type='table' AND name='house_runs'").first();
  if (!ready) return null;
  const [cursor, health] = await Promise.all([catalogueCursor(db),
    db.prepare("SELECT stage FROM house_sync WHERE singleton=1").first()]);
  if (!cursor) return null;
  const {recent,previousAgeLimit}=globalThis.HouseTinderCore;
  const previousFeed=health?.stage!=="ok"||!recent(cursor.updatedAt);
  if (previousFeed) {
    const usable=recent(cursor.updatedAt,Date.now(),previousAgeLimit);
    if (!allowPrevious||!usable) {
      const error=new ApiError(503,health?.stage==="totals"
        ? "The listing totals didn’t match. A full property check is needed. Your saved homes are safe."
        : health?.stage!=="ok"
        ? "The latest property check was incomplete. Your saved homes are safe."
        : "The property check is over 36 hours old.");
      if(usable)error.lastCompleteAt=cursor.updatedAt;
      throw error;
    }
  }
  if (!previousFeed && since === cursor.updatedAt)
    return {unchanged:true, updatedAt:since, source:"monitor"};
  const state = await readCatalogue(db);
  return {...state, ...(previousFeed?{previousFeed:true}:{}), search:DAILY, source:"monitor", complete:true, limit:null, capped:false};
}

// Public service health contains only a fixed processing stage and a rounded age.
// Never return task IDs, provider responses, listings, or account data here.
export async function monitorHealth({HOUSE_DB:db}) {
  const row=await db.prepare(`SELECT stage,(SELECT max(updated_at) FROM house_runs) updated
    FROM house_sync WHERE singleton=1`).first();
  const stage=/^(ok|setup|runs|history|input|coverage|dataset|mapping|catalogue|merge|totals|alerts|commit|quota)(_access)?$/.test(row?.stage)
    ? row.stage : "unknown";
  const age=Date.now()-Date.parse(row?.updated);
  return {stage,ageHours:Number.isFinite(age)?Math.floor(age/3600000):null};
}
