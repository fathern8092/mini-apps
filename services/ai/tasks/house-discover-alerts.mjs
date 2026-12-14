import "../../../house-tinder/core.js";
import geodata from "../../../house-tinder/woking-geodata.json" with {type:"json"};
import {ensureAccounts} from "./house-account-store.mjs";

const {matches, DAILY, recent} = globalThis.HouseTinderCore;

// Prepare these statements against the previous deck. The catalogue transaction
// checks the run cursor, each household's search version and each person's decisions at commit.
export async function discoverAlerts(db, additions, updatedAt) {
  if (!additions.length || !recent(updatedAt)) return [];
  await ensureAccounts(db);
  const now = Date.now();
  const {results: subscribers} = await db.prepare(`SELECT DISTINCT s.owner, p.household,
      coalesce(hs.version, ls.version, 0) version,
      coalesce(hs.radiusMiles, ls.radiusMiles, 5) radiusMiles,
      coalesce(hs.minPrice, ls.minPrice, 850000) minPrice,
      coalesce(hs.maxPrice, ls.maxPrice, 1300000) maxPrice,
      CASE WHEN hs.household IS NOT NULL THEN 1 ELSE 0 END hasHouseholdSearch
    FROM ht_subscriptions s
    JOIN ht_sessions t ON t.token=s.session
    LEFT JOIN ht_profiles p ON p.owner=s.owner
    LEFT JOIN ht_household_search hs ON hs.household=p.household
    LEFT JOIN ht_search ls ON ls.id=1
    WHERE t.expires>?`).bind(now).all();
  if (!subscribers.length) return [];

  const groups = new Map();
  for (const sub of subscribers) {
    const key = sub.hasHouseholdSearch ? "h:" + sub.household : "legacy";
    if (!groups.has(key)) {
      groups.set(key, {
        household: sub.hasHouseholdSearch ? sub.household : null,
        search: {version: sub.version, radiusMiles: sub.radiusMiles, minPrice: sub.minPrice, maxPrice: sub.maxPrice},
        owners: []
      });
    }
    groups.get(key).owners.push(sub.owner);
  }

  const {results: available} = await db.prepare(`SELECT id,price,
      json_extract(payload,'$.latitude') latitude,json_extract(payload,'$.longitude') longitude,
      json_extract(payload,'$.address') address,json_extract(payload,'$.postcode') postcode,
      json_extract(payload,'$.outcode') outcode,json_extract(payload,'$.wokingStationMiles') wokingStationMiles
    FROM house_listings WHERE status='available'`).all();

  const statements = [];
  for (const group of groups.values()) {
    const eligible = home => matches(home, group.search, DAILY, geodata);
    const ids = additions.filter(eligible).map(home => home.id);
    if (!ids.length) continue;
    const priorIds = available.filter(eligible).map(home => home.id);
    const batch = crypto.randomUUID();
    const versionCheck = group.household
      ? "coalesce((SELECT version FROM ht_household_search WHERE household=?),0)=?"
      : "coalesce((SELECT version FROM ht_search WHERE id=1),0)=?";
    const versionArgs = group.household ? [group.household, group.search.version] : [group.search.version];
    statements.push(
      db.prepare(`INSERT INTO ht_alerts(id,owner,listing,kind,at)
        SELECT ? || s.owner,s.owner,?,'discover',?
        FROM ht_subscriptions s JOIN ht_sessions t ON t.token=s.session
        WHERE t.expires>? AND s.owner IN (SELECT value FROM json_each(?)) AND ${versionCheck}
          AND NOT EXISTS (
            SELECT 1 FROM json_each(?) old
            WHERE NOT EXISTS (SELECT 1 FROM ht_choices c WHERE c.owner=s.owner AND c.listing=old.value)
          )
        GROUP BY s.owner`).bind(batch, JSON.stringify(ids), now, now, JSON.stringify(group.owners), ...versionArgs, JSON.stringify(priorIds)),
      db.prepare(`INSERT INTO ht_delivery(alert,endpoint,due)
        SELECT a.id,s.endpoint,? FROM ht_subscriptions s JOIN ht_alerts a ON a.id=? || s.owner
        JOIN ht_sessions t ON t.token=s.session WHERE t.expires>?`).bind(now, batch, now)
    );
  }
  return statements;
}
