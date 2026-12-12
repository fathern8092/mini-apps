import "../../../house-tinder/core.js";
import geodata from "../../../house-tinder/woking-geodata.json" with {type:"json"};
import {ensureAccounts} from "./house-account-store.mjs";

const {matches, DAILY, recent} = globalThis.HouseTinderCore;

// Prepare these statements against the previous deck. The catalogue transaction
// checks the run cursor, search version and each person's decisions at commit.
export async function discoverAlerts(db, additions, updatedAt) {
  if (!additions.length || !recent(updatedAt)) return [];
  await ensureAccounts(db);
  const search = await db.prepare("SELECT * FROM ht_search WHERE id=1").first();
  const eligible = home => matches(home, search, DAILY, geodata);
  const ids = additions.filter(eligible).map(home => home.id);
  if (!ids.length) return [];

  const {results} = await db.prepare(`SELECT id,price,
      json_extract(payload,'$.latitude') latitude,json_extract(payload,'$.longitude') longitude,
      json_extract(payload,'$.address') address,json_extract(payload,'$.postcode') postcode,
      json_extract(payload,'$.outcode') outcode,json_extract(payload,'$.wokingStationMiles') wokingStationMiles
    FROM house_listings WHERE status='available' AND price BETWEEN ? AND ?`)
    .bind(search.minPrice, search.maxPrice).all();
  const priorIds = results.filter(eligible).map(home => home.id);
  const now = Date.now();
  const batch = crypto.randomUUID();
  return [
    db.prepare(`INSERT INTO ht_alerts(id,owner,listing,kind,at)
      SELECT ? || s.owner,s.owner,?,'discover',?
      FROM ht_subscriptions s JOIN ht_sessions t ON t.token=s.session
      WHERE t.expires>? AND (SELECT version FROM ht_search WHERE id=1)=?
        AND NOT EXISTS (
          SELECT 1 FROM json_each(?) old
          WHERE NOT EXISTS (SELECT 1 FROM ht_choices c WHERE c.owner=s.owner AND c.listing=old.value)
        )
      GROUP BY s.owner`).bind(batch,JSON.stringify(ids),now,now,search.version,JSON.stringify(priorIds)),
    db.prepare(`INSERT INTO ht_delivery(alert,endpoint,due)
      SELECT a.id,s.endpoint,? FROM ht_subscriptions s JOIN ht_alerts a ON a.id=? || s.owner
      JOIN ht_sessions t ON t.token=s.session WHERE t.expires>?`).bind(now,batch,now)
  ];
}
