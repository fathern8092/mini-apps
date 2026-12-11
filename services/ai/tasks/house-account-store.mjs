import { ApiError } from "../shared/http.mjs";

const schema = [
  "CREATE TABLE IF NOT EXISTS ht_users (id TEXT PRIMARY KEY, google_sub TEXT UNIQUE NOT NULL, next_star INTEGER NOT NULL DEFAULT 0)",
  "CREATE TABLE IF NOT EXISTS ht_sessions (token TEXT PRIMARY KEY, owner TEXT NOT NULL, expires INTEGER NOT NULL)",
  "CREATE TABLE IF NOT EXISTS ht_nonces (nonce TEXT PRIMARY KEY, expires INTEGER NOT NULL)",
  "CREATE TABLE IF NOT EXISTS ht_homes (id TEXT PRIMARY KEY, payload TEXT NOT NULL)",
  "CREATE TABLE IF NOT EXISTS ht_seen (owner TEXT, listing TEXT, PRIMARY KEY(owner,listing))",
  "CREATE TABLE IF NOT EXISTS ht_choices (owner TEXT, listing TEXT, choice TEXT NOT NULL, at INTEGER NOT NULL, star TEXT, PRIMARY KEY(owner,listing))",
  "CREATE TABLE IF NOT EXISTS ht_dismissed (owner TEXT, star TEXT, PRIMARY KEY(owner,star))",
  "CREATE TABLE IF NOT EXISTS ht_commands (owner TEXT, id TEXT, listing TEXT NOT NULL, action TEXT NOT NULL, at INTEGER NOT NULL, PRIMARY KEY(owner,id))",
  "CREATE TABLE IF NOT EXISTS ht_subscriptions (endpoint TEXT PRIMARY KEY, session TEXT NOT NULL UNIQUE REFERENCES ht_sessions(token) ON DELETE CASCADE, owner TEXT NOT NULL)",
  "CREATE TABLE IF NOT EXISTS ht_alerts (id TEXT PRIMARY KEY, owner TEXT NOT NULL, listing TEXT, kind TEXT NOT NULL, at INTEGER NOT NULL)",
  "CREATE TABLE IF NOT EXISTS ht_delivery (alert TEXT REFERENCES ht_alerts(id) ON DELETE CASCADE, endpoint TEXT REFERENCES ht_subscriptions(endpoint) ON DELETE CASCADE, due INTEGER NOT NULL, attempts INTEGER NOT NULL DEFAULT 0, PRIMARY KEY(alert,endpoint))",
  "CREATE INDEX IF NOT EXISTS ht_delivery_due ON ht_delivery(due)"
];
const initialized = new WeakMap();
export function ensureAccounts(db) {
  if (!db) throw new ApiError(503,"House Tinder storage is unavailable.");
  if (!initialized.has(db)) initialized.set(db, db.batch(schema.map(s=>db.prepare(s))).catch(e=>{initialized.delete(db);throw e;}));
  return initialized.get(db);
}

export async function state(db, {owner,partner}) {
  const [mine, shared, seen, user] = await db.batch([
    db.prepare(`SELECT c.listing id,c.choice,c.at,c.star,h.payload FROM ht_choices c LEFT JOIN ht_homes h
      ON c.choice='like' AND h.id=c.listing WHERE c.owner=? ORDER BY c.at,c.rowid`).bind(owner),
    db.prepare(`SELECT p.listing id,h.payload,CASE WHEN m.choice='like' THEN 'match' ELSE 'star' END kind,
      max(p.at,coalesce(m.at,0)) at,p.star FROM ht_choices p JOIN ht_homes h ON h.id=p.listing
      LEFT JOIN ht_choices m ON m.owner=? AND m.listing=p.listing
      WHERE p.owner=? AND p.choice='like' AND (m.choice='like' OR (p.star IS NOT NULL AND NOT EXISTS
        (SELECT 1 FROM ht_dismissed WHERE owner=? AND star=p.star))) ORDER BY at DESC`).bind(owner,partner,owner),
    db.prepare("SELECT listing FROM ht_seen WHERE owner=?").bind(owner),
    db.prepare("SELECT next_star FROM ht_users WHERE id=?").bind(owner)
  ]);
  return {decisions:mine.results.map(r=>({id:r.id,choice:r.choice,at:new Date(r.at).toISOString(),
      ...(r.payload?{property:JSON.parse(r.payload)}:{}),...(r.star?{starred:true,starId:r.star}:{})})),
    shared:shared.results.map(r=>({kind:r.kind,starId:r.star,property:JSON.parse(r.payload)})),
    seen:seen.results.map(r=>r.listing),nextSuperLikeAt:user.results[0]?.next_star||0};
}

const actions = new Set(["seen","like","pass","remove","super-like","unstar","dismiss","restore-star"]);
export async function applyCommand(db, {owner,partner}, cmd, now=Date.now()) {
  const {id,listing,action,starId=""}=cmd;
  if(typeof id!=="string" || !/^[a-z\d-]{36}$/i.test(id) || typeof listing!=="string" || !listing.trim() || listing.length>512 ||
      typeof starId!=="string" || starId.length>64 || !actions.has(action)) throw new ApiError(400,"Invalid property decision.");
  // Each conditional write tests the same receipt inside one D1 transaction.
  const fresh="NOT EXISTS (SELECT 1 FROM ht_commands WHERE owner=?1 AND id=?2)";
  const eligible="(SELECT next_star FROM ht_users WHERE id=?1)<=?5";
  const priorStar="EXISTS (SELECT 1 FROM ht_choices WHERE owner=?1 AND listing=?3 AND star IS NOT NULL)";
  const allowedStar=action==="super-like" ? ` AND ${eligible} AND NOT ${priorStar}` : "";
  const statements=[];
  function write(sql,...args){ statements.push(db.prepare(sql).bind(...args)); }
  const first=[owner,id,listing], params=[...first,partner,now];
  // Only server catalogue rows or previously saved snapshots can create a public-to-partner card.
  if(["like","super-like","restore-star"].includes(action)){
    write(`INSERT INTO ht_homes SELECT id,json_object('id',id,'address',json_extract(payload,'$.address'),
      'price',json_extract(payload,'$.price'),'type',json_extract(payload,'$.type'),
      'bedrooms',json_extract(payload,'$.bedrooms'),'bathrooms',json_extract(payload,'$.bathrooms'),
      'sizeSqFt',json_extract(payload,'$.sizeSqFt'),'firstListedDate',json_extract(payload,'$.firstListedDate'),
      'url',json_extract(payload,'$.url'),'images',json_array(json_extract(payload,'$.images[0]')))
      FROM house_listings WHERE id=?3 AND payload IS NOT NULL AND ${fresh}
      ON CONFLICT(id) DO UPDATE SET payload=excluded.payload`,...first);
  }
  const known="(EXISTS (SELECT 1 FROM ht_homes WHERE id=?3) OR EXISTS (SELECT 1 FROM house_listings WHERE id=?3))";
  const guard=`${fresh} AND ${known}${allowedStar}`;
  if(["like","super-like","restore-star"].includes(action)){
    const wasLike="EXISTS (SELECT 1 FROM ht_choices WHERE owner=?1 AND listing=?3 AND choice='like')";
    const partnerLikes="EXISTS (SELECT 1 FROM ht_choices WHERE owner=?4 AND listing=?3 AND choice='like')";
    write(`INSERT INTO ht_alerts SELECT ?2,?4,?3,CASE WHEN ${partnerLikes} THEN 'match' ELSE 'star' END,?5
      WHERE ${guard} AND ((${partnerLikes} AND NOT ${wasLike}) OR (?6='super-like' AND NOT ${partnerLikes}))`,...params,action);
    write(`INSERT OR IGNORE INTO ht_delivery(alert,endpoint,due) SELECT a.id,s.endpoint,?5 FROM ht_alerts a
      JOIN ht_subscriptions s ON s.owner=a.owner WHERE a.id=?2 AND ${fresh}`,...params);
  }
  if(["like","super-like","pass","restore-star"].includes(action)){
    const star=action==="super-like"?"?2":action==="restore-star"?
      "(SELECT id FROM ht_commands WHERE owner=?1 AND id=?7 AND listing=?3 AND action='super-like')":"NULL";
    write(`INSERT INTO ht_choices SELECT ?1,?3,?6,?5,${star} WHERE ${guard}
      ON CONFLICT(owner,listing) DO UPDATE SET choice=excluded.choice,
      at=CASE WHEN ht_choices.choice=excluded.choice THEN ht_choices.at ELSE excluded.at END,
      star=CASE WHEN excluded.choice='pass' THEN NULL ELSE coalesce(excluded.star,ht_choices.star) END`,
      ...params,action==="pass"?"pass":"like",...(action==="restore-star"?[starId]:[]));
  }
  if(action==="super-like") write(`UPDATE ht_users SET next_star=?5+86400000 WHERE id=?1 AND ${fresh} AND
    EXISTS(SELECT 1 FROM ht_choices WHERE owner=?1 AND listing=?3 AND star=?2)`,...params);
  if(action==="seen") write(`INSERT OR IGNORE INTO ht_seen SELECT ?1,?3 WHERE ${guard}`,...first);
  if(action==="remove") write(`DELETE FROM ht_choices WHERE owner=?1 AND listing=?3 AND ${fresh}`,...first);
  if(action==="unstar") write(`UPDATE ht_choices SET star=NULL WHERE owner=?1 AND listing=?3 AND ${fresh}`,...first);
  if(action==="dismiss") write(`INSERT OR IGNORE INTO ht_dismissed SELECT ?1,star FROM ht_choices WHERE owner=?4 AND listing=?3 AND star=?5 AND ${fresh}`,...first,partner,starId);
  if(action!=="seen"){
    // Retracted matches, withdrawn stars and dismissed recommendations must
    // disappear from the delivery queue as well as from the in-app inbox.
    write(`DELETE FROM ht_alerts WHERE listing=?3 AND owner IN (?1,?4) AND ${fresh} AND (
      (kind='match' AND 2<>(SELECT count(*) FROM ht_choices c WHERE c.listing=?3 AND c.owner IN (?1,?4) AND choice='like'))
      OR (kind='star' AND (NOT EXISTS(SELECT 1 FROM ht_choices c WHERE c.star=ht_alerts.id)
        OR EXISTS(SELECT 1 FROM ht_choices c WHERE c.owner=ht_alerts.owner AND c.listing=?3 AND c.choice='like')
        OR EXISTS(SELECT 1 FROM ht_dismissed d WHERE d.owner=ht_alerts.owner AND d.star=ht_alerts.id))))`,...first,partner);
  }
  const success=action==="super-like"?" AND EXISTS(SELECT 1 FROM ht_choices WHERE owner=?1 AND listing=?3 AND star=?2)":"";
  write(`INSERT INTO ht_commands SELECT ?1,?2,?3,?4,?5 WHERE ${fresh} AND ${known}${success}`,...first,action,now);
  write("SELECT action,listing FROM ht_commands WHERE owner=? AND id=?",owner,id);
  write("SELECT kind FROM ht_alerts WHERE id=? AND owner=?",id,partner);
  write("SELECT next_star FROM ht_users WHERE id=?",owner);
  const result=await db.batch(statements),receipt=result.at(-3).results[0];
  if(!receipt || receipt.action!==action || receipt.listing!==listing) throw new ApiError(409, action==="super-like"?"Super Like unavailable. Check your allowance and refresh.":"This property decision could not be applied.");
  return {matched:result.at(-2).results[0]?.kind==="match",nextSuperLikeAt:result.at(-1).results[0]?.next_star||0};
}
