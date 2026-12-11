import { ApiError } from "../shared/http.mjs";
import { DAILY, listingStatus, normalize } from "./house-tinder.mjs";
import { listingDates, londonDay } from "./house-listing-dates.mjs";

function invalid(reason) {
  // Provider values, addresses and links must never appear in diagnostics.
  throw new ApiError(502, "The property monitor returned " + reason + ". The previous catalogue is unchanged.");
}

function pounds(value) {
  if (typeof value === "string" && /^\d+(?:\.0+)?$/.test(value.trim())) value = Number(value);
  return Number.isSafeInteger(value) && value > 0 ? value : null;
}

function listingId(row) {
  const id = row?.id;
  if (!(typeof id === "string" || Number.isSafeInteger(id)) || !/^[1-9]\d{0,15}$/.test(String(id))) {
    invalid("an invalid listing ID");
  }
  // The original app keyed decisions by canonical Rightmove hostname and ID.
  // Removal records may keep only the ID. Never persist provider query strings.
  if (row.url != null && row.url !== "") {
    if (typeof row.url !== "string") invalid("an invalid listing link");
    let url;
    try { url = new URL(row.url); } catch { invalid("an invalid listing link"); }
    if (url.protocol !== "https:" || !["www.rightmove.co.uk", "rightmove.co.uk"].includes(url.host)
        || url.username || url.password || url.pathname.replace(/\/$/, "") !== "/properties/" + id) {
      invalid("a mismatched listing link");
    }
  }
  return String(id);
}

function station(raw) {
  if (!raw || typeof raw !== "object") return null;
  const type = raw.types ?? raw.type;
  const unit = raw.unit ?? raw.units ?? raw.distanceUnit;
  const miles = raw.distanceMiles ?? raw.distanceInMiles ?? (/^(?:mi|miles?)$/i.test(unit) ? raw.distance : null);
  return {
    name: raw.name ?? raw.stationName,
    // The monitor usually supplies only name and distanceMiles. A candidate
    // is still checked against the local NaPTAN rail index and listing pin.
    types: typeof type === "string" ? [type] : type ?? ["NATIONAL_TRAIN"],
    distanceMiles: miles,
  };
}

// One normalized record or one availability marker per unique input row. A
// malformed page must not quietly replace a healthy snapshot or advance its cursor.
export function normalizeMonitor(rows, updatedAt) {
  if (!Array.isArray(rows) || typeof updatedAt !== "string" || !Number.isFinite(Date.parse(updatedAt))) {
    invalid("an invalid dataset or check time");
  }
  const seen = new Set(), active = [], unavailable = [], changes = new Map();
  const today = londonDay(new Date(updatedAt));
  function markInactive(row,id,status,inSearch) {
    const dates = listingDates(row,today);
    const marker = {id,status,inSearch};
    if (dates.firstListedDate) Object.assign(marker,dates);
    unavailable.push(marker);
  }
  for (const row of rows) {
    const number = listingId(row);
    const id = "www.rightmove.co.uk:" + number;
    if (seen.has(id)) invalid("duplicate listing IDs");
    seen.add(id);

    // The Actor reports all rows it found, including listings whose page
    // now says sold or shows a changed price. Only separately emitted
    // removals are outside the search count. Keep that distinct from status.
    const inSearch = row.changeType !== "removed";
    const status = listingStatus(row);
    if (row.changeType === "removed" || status === "off_market") {
      // A listing can simply move out of the search. Only the monitor's
      // confirmation against its property page proves it was delisted.
      markInactive(row,id,row.removalVerified === true ? "off_market" : "missing",inSearch);
      continue;
    }
    if (status) {
      markInactive(row,id,status,inSearch);
      continue;
    }
    if (typeof row.status !== "string" || !/^(?:available|active|for[ _-]?sale)$/i.test(row.status.trim())) {
      invalid("an unknown listing status");
    }
    const price = pounds(row.price);
    if (!price || (row.currency != null && row.currency !== "GBP")
        || (row.channel != null && !/^(?:sale|commercial-sale|buy|newHomes)$/i.test(row.channel))) {
      invalid("an invalid sale listing");
    }
    if (price < DAILY.minPrice || price > DAILY.maxPrice) {
      markInactive(row,id,"missing",inSearch);
      continue;
    }
    active.push({
      ...row, id:number, url:"https://www.rightmove.co.uk/properties/" + number, price,
      sizeSqFt:row.sizeSqft ?? row.sizeSqFt, sizeSqM:row.sizeSqm ?? row.sizeSqM,
      nearestStations:Array.isArray(row.nearestStations) ? row.nearestStations.map(station) : [],
    });
    const previousPrice = pounds(row.previousPrice);
    if (previousPrice && previousPrice !== price && row.changeType !== "new" && row.changeType !== "unchanged") {
      // Use the two prices to keep the sign unambiguous. The timestamp is
      // when this change was observed, not the original listing date.
      changes.set(id, {previousPrice, priceChange:price - previousPrice, priceChangedAt:updatedAt});
    }
  }
  const listings = normalize(active, {allMedia:true,today,includeMinimum:true});
  if (listings.length !== active.length) invalid("an incomplete sale listing");
  for (const listing of listings) {
    if (changes.has(listing.id)) Object.assign(listing, changes.get(listing.id));
  }
  return {listings, unavailable};
}
