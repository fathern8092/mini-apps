// Shared catalogue tables. Account and decision tables are managed separately.
// Payloads are stored individually so a price change never rewrites the deck.
import { ApiError } from "../shared/http.mjs";
import { londonDay, mergeListingDates } from "./house-listing-dates.mjs";

const active = "available";
const closed = new Set(["sold", "sold_stc", "under_offer", "withdrawn", "reserved",
  "let_agreed", "off_market", "removed", "missing"]);
const inSearch = new Set([active, "sold_stc", "under_offer", "reserved", "let_agreed"]);
const validId = id => typeof id === "string" && !!id.trim() && id.length <= 512 && !/[\x00-\x1f]/.test(id);
const amount = n => Number.isSafeInteger(n) && n > 0;
const timestamp = value => typeof value === "string" && Number.isFinite(Date.parse(value))
  ? new Date(value).toISOString() : null;
const invalid = () => new ApiError(502, "The property update is incomplete. The previous catalogue has been kept.");
const damaged = () => new ApiError(503, "Could not verify the stored property catalogue.");

// Shared compact summary for household sync and off-market archival.
// Keeps card/route metadata while omitting full descriptions and galleries.
export const summarySql = (column, idExpr = `json_extract(${column},'$.id')`, priceExpr = `json_extract(${column},'$.price')`) =>
  `json_object('id',${idExpr},'address',json_extract(${column},'$.address'),
  'price',${priceExpr},'type',json_extract(${column},'$.type'),
  'bedrooms',json_extract(${column},'$.bedrooms'),'bathrooms',json_extract(${column},'$.bathrooms'),
  'sizeSqFt',json_extract(${column},'$.sizeSqFt'),'firstListedDate',json_extract(${column},'$.firstListedDate'),
  'listingDateIsMinimum',CASE WHEN json_extract(${column},'$.listingDateIsMinimum')=1 THEN json('true') ELSE NULL END,
  'lastReducedDate',json_extract(${column},'$.lastReducedDate'),'tenure',json_extract(${column},'$.tenure'),
  'latitude',json_extract(${column},'$.latitude'),'longitude',json_extract(${column},'$.longitude'),
  'postcode',json_extract(${column},'$.postcode'),'outcode',json_extract(${column},'$.outcode'),
  'nearestRailStation',json(json_extract(${column},'$.nearestRailStation')),
  'url',json_extract(${column},'$.url'),'images',json_array(json_extract(${column},'$.images[0]')))`;

// Only runs with unresolved membership have a row. Keep this fact atomic
// with the cursor so a retry or a new day can't renew the verified timestamp.
export const reconciliationTable = `CREATE TABLE IF NOT EXISTS house_reconciliation (
  updated_at TEXT PRIMARY KEY, verified_at TEXT NOT NULL, reported INTEGER NOT NULL,
  entered INTEGER NOT NULL, exited INTEGER NOT NULL
)`;

export async function ensureCatalogue(db) {
  // D1 executes a batch as a transaction, including the initial schema.
  await db.batch([
    db.prepare(reconciliationTable),
    db.prepare(`CREATE TABLE IF NOT EXISTS house_runs (
      run_id TEXT PRIMARY KEY, parent_id TEXT NOT NULL, updated_at TEXT NOT NULL UNIQUE,
      baseline_at TEXT NOT NULL, full INTEGER NOT NULL, raw_count INTEGER NOT NULL,
      active_count INTEGER NOT NULL, records INTEGER NOT NULL, changes_count INTEGER NOT NULL
    )`),
    db.prepare(`CREATE TABLE IF NOT EXISTS house_listings (
      id TEXT PRIMARY KEY, status TEXT NOT NULL, payload TEXT,
      price INTEGER, previous_price INTEGER, changed_at TEXT, sort_day TEXT NOT NULL,
      in_search INTEGER NOT NULL,
      CHECK ((status = 'available') = (payload IS NOT NULL))
    )`),
    db.prepare("CREATE TABLE IF NOT EXISTS ht_homes (id TEXT PRIMARY KEY,payload TEXT NOT NULL)"),
    db.prepare("DROP TRIGGER IF EXISTS house_archive_unavailable"),
    db.prepare(`CREATE TRIGGER house_archive_unavailable BEFORE UPDATE OF payload ON house_listings
      WHEN OLD.payload IS NOT NULL AND NEW.payload IS NULL BEGIN
        INSERT INTO ht_homes(id,payload) VALUES(OLD.id,${summarySql("OLD.payload","OLD.id","coalesce(NEW.price,OLD.price,json_extract(OLD.payload,'$.price'))")})
        ON CONFLICT(id) DO UPDATE SET payload=excluded.payload;
      END`),
    db.prepare(`CREATE TABLE IF NOT EXISTS house_prices (
      id TEXT NOT NULL, observed_at TEXT NOT NULL, price INTEGER NOT NULL, previous_price INTEGER,
      PRIMARY KEY(id, observed_at)
    )`),
    db.prepare(`CREATE TABLE IF NOT EXISTS house_listing_dates (
      id TEXT PRIMARY KEY, listed_day TEXT NOT NULL, is_minimum INTEGER NOT NULL CHECK (is_minimum IN (0,1)),
      reduced_day TEXT
    )`)
  ]);
}

const latest = `SELECT run_id AS runId, updated_at AS updatedAt, baseline_at AS baselineAt, full,
  raw_count AS rawCount, active_count AS activeCount, records, changes_count AS lastRunChanges,
  verified_at AS verifiedAt, reported, entered, exited
  FROM house_runs LEFT JOIN house_reconciliation USING(updated_at) ORDER BY updated_at DESC LIMIT 1`;

function cursor(row) {
  if (!row) return null;
  if (!validId(row.runId) || !timestamp(row.updatedAt) || !timestamp(row.baselineAt) ||
      row.updatedAt < row.baselineAt || !amount(row.rawCount) || row.rawCount < row.activeCount ||
      !amount(row.records) || row.records < row.rawCount) throw damaged();
  const {verifiedAt,reported,entered,exited,...run}=row;
  if (verifiedAt != null) {
    if (row.full || !timestamp(verifiedAt) || verifiedAt < row.baselineAt || verifiedAt >= row.updatedAt ||
        !amount(reported) || reported > row.rawCount ||
        ![entered,exited].every(n=>Number.isSafeInteger(n)&&n>=0)) throw damaged();
    run.reconciliation={verifiedAt,reported,entered,exited};
  }
  return { ...run, full: !!row.full };
}

export async function catalogueCursor(db) {
  return cursor(await db.prepare(latest).first());
}

// Read the cursor and the corresponding rows together. A sync in between
// two separate reads could otherwise label yesterday's homes as current.
export async function readCatalogue(db) {
  const [head, homes] = await db.batch([
    db.prepare(latest),
    db.prepare("SELECT id, status, payload, in_search FROM house_listings ORDER BY sort_day DESC, id DESC")
  ]);
  const meta = cursor(head.results[0]);
  if (!meta && !homes.results.length) return null;
  if (!meta || homes.results.length !== meta.records) throw damaged();
  const listings = [], unavailable = [];
  let included = 0;
  for (const row of homes.results) {
    included += row.in_search;
    if (row.status === active) {
      let home;
      try { home = JSON.parse(row.payload); } catch { throw damaged(); }
      if (!row.in_search || !home || home.id !== row.id || !amount(home.price) || !home.address) throw damaged();
      listings.push(home);
    } else {
      if (!closed.has(row.status)) throw damaged();
      // Saved Likes can still need an explicit status months after the
      // listing left the search. Absence alone is unconfirmed by the client.
      if (row.status !== "missing") unavailable.push({ id: row.id, status: row.status });
    }
  }
  if (listings.length !== meta.activeCount || included !== meta.rawCount) throw damaged();
  const { updatedAt, baselineAt, rawCount, lastRunChanges } = meta;
  return { listings, unavailable, updatedAt, baselineAt, rawCount, lastRunChanges,
    ...(meta.reconciliation && {reconciliation:meta.reconciliation}) };
}

function priceDetails(home, old, at) {
  const { previousPrice, priceChange, priceChangedAt, ...listing } = home;
  const provided = amount(previousPrice) && previousPrice !== home.price &&
    (priceChange == null || priceChange === home.price - previousPrice);
  // The last locally observed amount survives a weekly "unchanged" row
  // (which can carry the same price twice) and status-only updates.
  const same = old?.price === home.price;
  const previous = same ? old.previous_price : old?.price ?? (provided ? previousPrice : null);
  if (previous) {
    listing.previousPrice = previous;
    listing.priceChange = home.price - previous;
    const observed = timestamp(priceChangedAt);
    listing.priceChangedAt = same ? old.changed_at :
      (observed && observed <= at && (!old?.changed_at || observed > old.changed_at) ? observed : at);
  }
  return listing;
}

// Bind each large JSON payload directly. A separate, small JSON array
// carries the scalar fields, avoiding a second encoding of photos and text.
// This fits 95 listings + 1 metadata binding under D1's 100-parameter limit.
// Only positional indexes (never provider values) enter the SQL string.
function appendWrites(statements, db, writes, prices, dates) {
  for (let i = 0; i < writes.length; i += 95) {
    const group = writes.slice(i, i + 95);
    const slots = group.map((_, index) => "(" + index + ",?)").join(",");
    const fields = group.map(([id, status, , ...rest]) => [id, status, ...rest]);
    statements.push(db.prepare(`WITH bodies(idx, payload) AS (VALUES ${slots})
      INSERT INTO house_listings
        (id,status,payload,price,previous_price,changed_at,sort_day,in_search)
      SELECT json_extract(m.value,'$[0]'), json_extract(m.value,'$[1]'), bodies.payload,
        json_extract(m.value,'$[2]'), json_extract(m.value,'$[3]'), json_extract(m.value,'$[4]'),
        json_extract(m.value,'$[5]'), json_extract(m.value,'$[6]')
      FROM json_each(?) AS m JOIN bodies ON bodies.idx = m.key WHERE 1
      ON CONFLICT(id) DO UPDATE SET status=excluded.status,payload=excluded.payload,price=excluded.price,
        previous_price=excluded.previous_price,changed_at=excluded.changed_at,sort_day=excluded.sort_day,
        in_search=excluded.in_search
        WHERE house_listings.status IS NOT excluded.status OR house_listings.payload IS NOT excluded.payload
        OR house_listings.in_search IS NOT excluded.in_search OR house_listings.sort_day IS NOT excluded.sort_day`)
      .bind(...group.map(row => row[2]), JSON.stringify(fields)));
  }
  // Date and price rows carry only an ID and a few scalars per listing.
  for (let i = 0; i < prices.length; i += 512) {
    statements.push(db.prepare(`INSERT INTO house_prices (id,observed_at,price,previous_price)
      SELECT json_extract(value,'$[0]'), json_extract(value,'$[1]'),
        json_extract(value,'$[2]'), json_extract(value,'$[3]') FROM json_each(?)`)
      .bind(JSON.stringify(prices.slice(i, i + 512))));
  }
  for (let i = 0; i < dates.length; i += 512) {
    statements.push(db.prepare(`INSERT INTO house_listing_dates (id,listed_day,is_minimum,reduced_day)
      SELECT json_extract(value,'$[0]'), json_extract(value,'$[1]'),
        json_extract(value,'$[2]'), json_extract(value,'$[3]') FROM json_each(?) WHERE 1
      ON CONFLICT(id) DO UPDATE SET listed_day=excluded.listed_day,
        is_minimum=excluded.is_minimum,reduced_day=excluded.reduced_day`)
      .bind(JSON.stringify(dates.slice(i, i + 512))));
  }
}

export async function applyCatalogue(db, snapshot) {
  const { runId, full, listings, unavailable, rawCount, total } = snapshot;
  const updatedAt = timestamp(snapshot.updatedAt);
  if (!validId(runId) || !updatedAt || typeof full !== "boolean" ||
      !Array.isArray(listings) || !Array.isArray(unavailable) ||
      rawCount !== listings.length + unavailable.length || (full && !rawCount) ||
      (total != null && (!amount(total) || (full && rawCount < total))) ||
      snapshot.complete === false || snapshot.capped || snapshot.truncated) throw invalid();

  // Load only the small comparison fields. Full descriptions and photos
  // are never read back into the sync Worker to process a daily delta.
  const [head, rows] = await db.batch([
    db.prepare(latest),
    // Only listings without stored evidence need the first price observation.
    // The (id,observed_at) primary key supports this single-row lookup.
    db.prepare(`SELECT id, status, price, previous_price, changed_at, sort_day, in_search,
      listed_day, is_minimum, reduced_day,
      CASE WHEN listed_day IS NULL THEN (SELECT observed_at FROM house_prices
        WHERE house_prices.id=house_listings.id ORDER BY observed_at LIMIT 1) END AS first_observation
      FROM house_listings LEFT JOIN house_listing_dates USING(id)`)
  ]);
  const prior = cursor(head.results[0]);
  if (prior && (prior.runId === runId || prior.updatedAt >= updatedAt)) return prior;
  if (!prior && !full) throw new ApiError(503, "A complete first search is required before applying property changes.");
  if (!full && snapshot.previousRunId !== undefined && snapshot.previousRunId !== prior.runId) throw invalid();
  const old = new Map();
  let includedBefore = 0, activeBefore = 0;
  for (const row of rows.results) {
    old.set(row.id,row);
    includedBefore += row.in_search;
    if (row.status === active) activeBefore++;
  }
  if (old.size !== (prior?.records ?? 0) || includedBefore !== (prior?.rawCount ?? 0) ||
      activeBefore !== (prior?.activeCount ?? 0)) throw damaged();

  snapshot.progress?.("merge");
  const seen = new Set(), writes = [], prices = [], dates = [];
  const today = londonDay(new Date(updatedAt));
  let records = old.size, activeCount = prior?.activeCount ?? 0, changes = 0;
  let sourceCount = full ? 0 : includedBefore;
  let entered = 0, exited = 0;
  function merge(id, status, home, included = inSearch.has(status), evidence = home) {
    if (!validId(id) || seen.has(id) || typeof included !== "boolean" ||
        (home ? status !== active : !closed.has(status))) throw invalid();
    seen.add(id);
    const before = old.get(id);
    if (!before) records++;
    if (!full && before?.in_search) sourceCount--;
    if (included) sourceCount++;
    if (included && !before?.in_search) entered++;
    if (!included && before?.in_search) exited++;
    if (before?.status === active) activeCount--;
    if (status === active) activeCount++;
    const repriced = home && before?.price !== home.price;
    if (before?.status !== status || repriced) changes++;

    const combined = mergeListingDates(before,evidence,today);
    const day = combined.firstListedDate ?? "";
    const minimum = Number(!!combined.listingDateIsMinimum);
    const reduced = combined.lastReducedDate ?? null;
    if (day && (day !== before?.listed_day || minimum !== before.is_minimum || reduced !== before.reduced_day)) {
      dates.push([id,day,minimum,reduced]);
    }
    if (!home && before?.status === status && before.in_search === Number(included) && before.sort_day === day) return;

    if (home) {
      if (!amount(home.price) || typeof home.address !== "string" || !home.address.trim()) throw invalid();
      const listing = priceDetails(home, before, updatedAt);
      delete listing.listingDateIsMinimum;
      delete listing.lastReducedDate;
      Object.assign(listing,combined);
      const payload = JSON.stringify(listing);
      if (payload.length > 400000) throw invalid();
      writes.push([id, status, payload, listing.price, listing.previousPrice ?? null,
        listing.priceChangedAt ?? null, day, Number(included)]);
      if (repriced) prices.push([id, updatedAt, listing.price, listing.previousPrice ?? null]);
    } else {
      writes.push([id, status, null, before?.price ?? null, before?.previous_price ?? null,
        before?.changed_at ?? null, day, Number(included)]);
    }
  }
  for (const home of listings) merge(home?.id, active, home);
  for (const row of unavailable) merge(row?.id, row?.status, null, row?.inSearch, row);

  // A complete snapshot is authoritative for Discover. Only a confirmed
  // closure should be labelled sold or withdrawn in a saved shortlist.
  if (full) {
    for (const row of old.values()) {
      if (!seen.has(row.id) && row.in_search) {
        merge(row.id, row.status === active ? "missing" : row.status, null, false);
      }
    }
  }
  // Compare the independently merged membership to the Actor's whole-search
  // count. Removals can be emitted as extra rows and are outside that total.
  // A change-only search can lose results without identifying them. The
  // actor emits removals only after checking the property page. Retain every
  // unidentified home. A shortfall, broken chain or bad full scan still fails.
  snapshot.progress?.("totals");
  if (!amount(sourceCount) || sourceCount < activeCount || sourceCount > records) throw invalid();
  let reconciliation;
  if ((total != null && sourceCount !== total) || (!full && prior.reconciliation)) {
    if (full || !amount(total) || snapshot.previousRunId !== prior.runId ||
        snapshot.validatedDelta !== true) throw invalid();
    if (sourceCount < total) {
      snapshot.progress?.("shortfall");
      throw invalid();
    }
    // Matching counts on a later delta alone cannot establish ID equality.
    reconciliation={verifiedAt:prior.reconciliation?.verifiedAt ?? prior.updatedAt,reported:total,entered,exited};
  }
  const count = sourceCount;
  const baselineAt = full ? updatedAt : prior.baselineAt;
  const parent = prior?.runId ?? "";

  // Optimistic compare-and-swap. If a concurrent sync advanced the cursor,
  // the NOT NULL constraint rejects the whole transaction before any writes.
  const statements = [db.prepare(`INSERT INTO house_runs
    (run_id, parent_id, updated_at, baseline_at, full, raw_count, active_count, records, changes_count)
    VALUES (?, CASE WHEN COALESCE((SELECT run_id FROM house_runs ORDER BY updated_at DESC LIMIT 1), '') = ?
      THEN ? ELSE NULL END, ?, ?, ?, ?, ?, ?, ?)`).bind(
    runId, parent, parent, updatedAt, baselineAt, Number(full), count, activeCount, records, changes)];
  if (reconciliation) statements.push(db.prepare(`INSERT INTO house_reconciliation
    (updated_at,verified_at,reported,entered,exited) VALUES (?,?,?,?,?)`)
    .bind(updatedAt,reconciliation.verifiedAt,total,entered,exited));
  appendWrites(statements, db, writes, prices, dates);
  if (prior && snapshot.prepareAlerts) {
    snapshot.progress?.("alerts");
    const additions = listings.filter(home => !old.has(home.id));
    statements.push(...await snapshot.prepareAlerts(db, additions, updatedAt));
  }
  snapshot.progress?.("commit");
  try {
    await db.batch(statements);
  } catch (e) {
    const current = await catalogueCursor(db);
    if (current && (current.runId === runId || current.updatedAt >= updatedAt)) return current;
    throw e;
  }
  return {runId, updatedAt, baselineAt, full, rawCount:count, activeCount, records, lastRunChanges:changes,
    ...(reconciliation && {reconciliation})};
}
