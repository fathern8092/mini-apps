// Rightmove uses UK civil days. The monitor's "new" changeType only means
// the ID entered this search, so never infer its listing date from a run.
const uk = new Intl.DateTimeFormat("en-CA", {
  timeZone:"Europe/London", year:"numeric", month:"2-digit", day:"2-digit"
});
export function londonDay(date) {
  const parts = Object.fromEntries(uk.formatToParts(date).map(p => [p.type,p.value]));
  return parts.year + "-" + parts.month + "-" + parts.day;
}

function validDay(value, today) {
  if (typeof value !== "string" || !/^\d{4}-\d{2}-\d{2}$/.test(value) ||
      value < "1900-01-01" || value > today) return null;
  const time = Date.parse(value + "T00:00:00Z");
  return Number.isFinite(time) && new Date(time).toISOString().slice(0,10) === value ? value : null;
}

function sourceDay(value, today) {
  if (typeof value !== "string" || value.length > 64) return null;
  const text = value.trim().replace(/^(\d{4}-\d{2}-\d{2}) (\d{2}:\d{2}:\d{2}) UTC$/, "$1T$2Z");
  if (text.length === 10) return validDay(text,today);
  // Require a zone on timestamps. Check the calendar before Date.parse,
  // which otherwise accepts e.g. 30 February by rolling it into March.
  if (!/^\d{4}-\d{2}-\d{2}T(?:[01]\d|2[0-3]):[0-5]\d(?::[0-5]\d(?:\.\d+)?)?(?:Z|[+-]\d{2}:?\d{2})$/i.test(text) ||
      !validDay(text.slice(0,10),"9999-12-31")) return null;
  const time = Date.parse(text);
  return Number.isFinite(time) ? validDay(londonDay(time),today) : null;
}

function earliest(...days) {
  return days.filter(Boolean).sort()[0] ?? null;
}

function dates(firstListedDate, minimum, lastReducedDate) {
  const result = {firstListedDate};
  if (minimum) result.listingDateIsMinimum = true;
  if (lastReducedDate) result.lastReducedDate = lastReducedDate;
  return result;
}

export function listingDates(row, today) {
  const visible = sourceDay(row.firstVisibleDate,today);
  const label = typeof row.addedOrReduced === "string" &&
    /^(Added|Reduced) on\s+(\d{1,2})\/(\d{1,2})\/(\d{4})$/i.exec(row.addedOrReduced.trim());
  const labelled = label && validDay(label[4]+"-"+label[3].padStart(2,"0")+"-"+label[2].padStart(2,"0"),today);
  const reason = typeof row.listingUpdateReason === "string" ? row.listingUpdateReason.trim().toLowerCase() : "";
  const update = sourceDay(row.listingUpdateDate,today);
  // Prefer a date printed by Rightmove over a timestamp for the same event.
  const added = labelled && /^added$/i.test(label[1]) ? labelled : null;
  const reduced = labelled && /^reduced$/i.test(label[1]) ? labelled : reason === "price_reduced" ? update : null;
  const exact = earliest(visible,added ?? (reason === "new" ? update : null));
  const bound = earliest(reduced,reason === "size_change" || reason === "price_increased" ? update : null);
  // A visibility reset can be on the very day of a reduction. Only an
  // explicit Added label can establish the original date in that tie.
  const minimum = bound && (!exact || bound < exact || (bound === exact && bound !== added));
  return dates(minimum ? bound : exact,minimum,reduced);
}

// A missing status payload must not reset the age on subsequent relisting.
// sort_day preserves pre-migration evidence until the first sidecar write.
export function mergeListingDates(before, incoming, today) {
  const prior = validDay(before?.listed_day ?? before?.sort_day,today);
  const current = validDay(incoming?.firstListedDate,today);
  const reductions = [validDay(before?.reduced_day,today),validDay(incoming?.lastReducedDate,today)]
    .filter(Boolean).sort();
  const first = earliest(prior,current,reductions[0]);
  // An earlier recorded asking price disproves a later "first" date. Never
  // turn the initial scrape of an undated home into a new-listing badge.
  const observed = first && sourceDay(before?.first_observation,today);
  if (observed && observed < first) return dates(observed,true,reductions.at(-1));
  const minimum = first && ((first === prior && before.is_minimum === 1) ||
    (first === current && incoming.listingDateIsMinimum === true) || (first !== prior && first !== current));
  return dates(first,minimum,reductions.at(-1));
}
