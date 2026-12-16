import {ensureCatalogue,summarySql} from "./house-catalogue.mjs";
import { ApiError } from "../shared/http.mjs";

import {householdKey,householdSchema,versionQuery,guarded} from "./house-household.mjs";

const schema = [
  ...householdSchema,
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
  if (!db) throw new ApiError(503,"timber storage is unavailable.");
  if (!initialized.has(db)) initialized.set(db, ensureCatalogue(db).then(()=>db.batch(schema.map(s=>db.prepare(s)))).catch(e=>{initialized.delete(db);throw e;}));
  return initialized.get(db);
}

// Polling accounts should not resend the catalogue's photo galleries and descriptions.
const currentSummary=`CASE WHEN l.payload IS NULL THEN h.payload ELSE ${summarySql("l.payload")} END`;

export async function state(db, who, now=Date.now()) {
  const {owner,partner=null,admin=false,members=[],name="",email="",partnerName=null}=who;
  const key=householdKey(who);
  const partnerId=partner||"";
  const [mine, shared, seen, user, version, hhSearch, legacySearch, run, destinations, invite] = await db.batch([
    db.prepare(`SELECT c.listing id,c.choice,c.at,c.star,award.at starredAt,${currentSummary} payload,l.status,l.price FROM ht_choices c LEFT JOIN ht_commands award ON award.owner=c.owner AND award.id=c.star LEFT JOIN ht_homes h
      ON c.choice='like' AND h.id=c.listing LEFT JOIN house_listings l ON c.choice='like' AND l.id=c.listing WHERE c.owner=? ORDER BY c.at,c.rowid`).bind(owner),
    partner
      ? db.prepare(`SELECT p.listing id,${currentSummary} payload,l.price,l.status,CASE WHEN m.choice='like' THEN 'match' ELSE 'star' END kind,
          max(p.at,coalesce(m.at,0)) at,p.star FROM ht_choices p LEFT JOIN ht_homes h ON h.id=p.listing LEFT JOIN house_listings l ON l.id=p.listing
          LEFT JOIN ht_choices m ON m.owner=? AND m.listing=p.listing
          WHERE p.owner=? AND p.choice='like' AND (m.choice='like' OR (p.star IS NOT NULL AND NOT EXISTS
            (SELECT 1 FROM ht_dismissed WHERE owner=? AND star=p.star))) ORDER BY at DESC`).bind(owner,partnerId,owner)
      : db.prepare("SELECT NULL WHERE 0"),
    db.prepare("SELECT listing FROM ht_seen WHERE owner=?").bind(owner),
    db.prepare("SELECT next_star FROM ht_users WHERE id=?").bind(owner),
    db.prepare(versionQuery).bind(owner),
    db.prepare("SELECT version,radiusMiles,minPrice,maxPrice,editor FROM ht_household_search WHERE household=?").bind(key),
    db.prepare("SELECT version,radiusMiles,minPrice,maxPrice,editor FROM ht_search WHERE id=1"),
    // Phones compare this version with their cached deck. Even during
    // reconciliation a newer confirmed status or price must win.
    db.prepare("SELECT max(updated_at) checked FROM house_runs"),
    db.prepare("SELECT version,places,editor FROM ht_destinations WHERE household=?").bind(key),
    partner
      ? db.prepare("SELECT NULL WHERE 0")
      : db.prepare("SELECT code,expires FROM ht_invites WHERE household=? AND creator=? AND expires>? ORDER BY expires DESC LIMIT 1").bind(key,owner,now)
  ]);
  function property(row){
    const home=JSON.parse(row.payload||"null")||{};
    return {...home,id:row.id,address:home.address||"Listing "+row.id,price:row.price??home.price,
      catalogueStatus:row.status||"missing",checkedAt:run.results[0]?.checked};
  }
  const saved=destinations.results[0];
  const places={version:saved?.version??0,editor:saved?.editor??null,places:JSON.parse(saved?.places??"[]")};
  const search=hhSearch.results[0]||(who.household?{version:0,radiusMiles:5,minPrice:850000,maxPrice:1300000,editor:null}:legacySearch.results[0]);
  const activeInvite=invite.results[0]||null;
  return {
    admin,members,destinations:places,version:version.results[0].version,search,
    profile:{name,email,household:key,role:admin?"owner":"member",paired:!!partner,partnerName},
    invite:activeInvite,
    decisions:mine.results.map(r=>({id:r.id,choice:r.choice,at:new Date(r.at).toISOString(),
      ...(r.choice==="like"?{property:property(r)}:{}),...(r.star?{starred:true,starId:r.star,starredAt:r.starredAt}:{})})),
    shared:shared.results.map(r=>({kind:r.kind,starId:r.star,property:property(r),
      // Only mutual likes expose a match time. A pass must stay private.
      ...(r.kind==="match"?{matchedAt:r.at}:{})})),
    seen:seen.results.map(r=>r.listing),nextSuperLikeAt:user.results[0]?.next_star||0
  };
}

const actions = new Set(["seen","like","pass","remove","super-like","unstar","dismiss","undismiss","restore-star"]);
export async function applyCommand(db, {owner,partner=null}, cmd, now=Date.now()) {
  const {id,listing,action,starId=""}=cmd;
  if(typeof id!=="string" || !/^[a-z\d-]{36}$/i.test(id) || typeof listing!=="string" || !listing.trim() || listing.length>512 ||
      typeof starId!=="string" || starId.length>64 || !actions.has(action)) throw new ApiError(400,"Invalid property decision.");
  const partnerId=partner||"";
  // Each conditional write tests the same receipt inside one D1 transaction.
  const fresh="NOT EXISTS (SELECT 1 FROM ht_commands WHERE owner=?1 AND id=?2)";
  const eligible="(SELECT next_star FROM ht_users WHERE id=?1)<=?5";
  const priorStar="EXISTS (SELECT 1 FROM ht_choices WHERE owner=?1 AND listing=?3 AND star IS NOT NULL)";
  const active="EXISTS(SELECT 1 FROM house_listings WHERE id=?3 AND status='available' AND payload IS NOT NULL)";
  const allowedStar=action==="super-like" ? ` AND ${eligible} AND NOT ${priorStar} AND ${active}` : "";
  const statements=[];
  function write(sql,...args){ statements.push(db.prepare(sql).bind(...args)); }
  const first=[owner,id,listing], params=[...first,partnerId,now];
  // Only server catalogue rows or previously saved snapshots can create a public-to-partner card.
  if(["like","super-like","restore-star"].includes(action)){
    write(`INSERT INTO ht_homes SELECT id,${summarySql("payload")}
      FROM house_listings WHERE id=?3 AND payload IS NOT NULL AND ${fresh}
      ON CONFLICT(id) DO UPDATE SET payload=excluded.payload`,...first);
  }
  const known="(EXISTS (SELECT 1 FROM ht_homes WHERE id=?3) OR EXISTS (SELECT 1 FROM house_listings WHERE id=?3))";
  const guard=`${fresh} AND ${known}${allowedStar}`;
  if(partner && ["like","super-like","restore-star"].includes(action)){
    const wasLike="EXISTS (SELECT 1 FROM ht_choices WHERE owner=?1 AND listing=?3 AND choice='like')";
    const partnerLikes="EXISTS (SELECT 1 FROM ht_choices WHERE owner=?4 AND listing=?3 AND choice='like')";
    write(`INSERT INTO ht_alerts SELECT ?2,?4,?3,CASE WHEN ${partnerLikes} THEN 'match' ELSE 'star' END,?5
      WHERE ${guard} AND ${active} AND ((${partnerLikes} AND NOT ${wasLike}) OR (?6='super-like' AND NOT ${partnerLikes}))`,...params,action);
    write(`INSERT OR IGNORE INTO ht_delivery(alert,endpoint,due) SELECT a.id,s.endpoint,?5 FROM ht_alerts a
      JOIN ht_subscriptions s ON s.owner=a.owner WHERE a.id=?2 AND ${fresh}`,...params);
  }
  // Only the receipt that started this owner's current window can release it.
  // Test before deleting the choice, in the same transaction as the command.
  if(["unstar","remove","pass"].includes(action)){
    write(`UPDATE ht_users SET next_star=0 WHERE id=?1 AND ${fresh} AND EXISTS (
      SELECT 1 FROM ht_choices c JOIN ht_commands a ON a.owner=c.owner AND a.id=c.star
      WHERE c.owner=?1 AND c.listing=?3 AND a.action='super-like' AND a.at+86400000=ht_users.next_star
        AND (?4='' OR c.star=?4))`,...first,starId);
  }
  if(["like","super-like","pass","restore-star"].includes(action)){
    const star=action==="super-like"?"?2":action==="restore-star"?
      `(SELECT id FROM ht_commands WHERE owner=?1 AND id=?7 AND listing=?3 AND action='super-like'
        AND (at+86400000<=?5 OR ((SELECT next_star FROM ht_users WHERE id=?1)=0
          AND NOT EXISTS (SELECT 1 FROM ht_commands newer WHERE newer.owner=?1 AND newer.action='super-like'
            AND newer.rowid>ht_commands.rowid))))`:"NULL";
    write(`INSERT INTO ht_choices SELECT ?1,?3,?6,?5,${star} WHERE ${guard}
      ON CONFLICT(owner,listing) DO UPDATE SET choice=excluded.choice,
      at=CASE WHEN ht_choices.choice=excluded.choice THEN ht_choices.at ELSE excluded.at END,
      star=CASE WHEN excluded.choice='pass' THEN NULL ELSE coalesce(excluded.star,ht_choices.star) END`,
      ...params,action==="pass"?"pass":"like",...(action==="restore-star"?[starId]:[]));
  }
  if(action==="super-like") write(`UPDATE ht_users SET next_star=?5+86400000 WHERE id=?1 AND ${fresh} AND
    EXISTS(SELECT 1 FROM ht_choices WHERE owner=?1 AND listing=?3 AND star=?2)`,...params);
  // Undo removal reinstates the original expiry, never a fresh 24 hours.
  if(action==="restore-star") write(`UPDATE ht_users SET next_star=(
    SELECT at+86400000 FROM ht_commands WHERE owner=?1 AND id=?6)
    WHERE id=?1 AND next_star=0 AND ${fresh} AND EXISTS (
      SELECT 1 FROM ht_choices c JOIN ht_commands a ON a.owner=c.owner AND a.id=c.star
      WHERE c.owner=?1 AND c.listing=?3 AND c.star=?6 AND a.at+86400000>?5)`,...params,starId);
  if(action==="seen") write(`INSERT OR IGNORE INTO ht_seen SELECT ?1,?3 WHERE ${guard}`,...first);
  if(action==="remove") write(`DELETE FROM ht_choices WHERE owner=?1 AND listing=?3 AND ${fresh} AND (?4='' OR star=?4)`,...first,starId);
  if(action==="unstar") write(`UPDATE ht_choices SET star=NULL WHERE owner=?1 AND listing=?3 AND ${fresh} AND (?4='' OR star=?4)`,...first,starId);
  if(partner && action==="undismiss") write(`DELETE FROM ht_dismissed WHERE owner=?1 AND star=?5 AND ${fresh}
    AND EXISTS (SELECT 1 FROM ht_choices WHERE owner=?4 AND listing=?3 AND star=?5)`,...first,partnerId,starId);
  if(partner && action==="dismiss") write(`INSERT OR IGNORE INTO ht_dismissed SELECT ?1,star FROM ht_choices WHERE owner=?4 AND listing=?3 AND star=?5 AND ${fresh}`,...first,partnerId,starId);
  if(partner && action!=="seen"){
    // Retracted matches, withdrawn stars and dismissed recommendations must
    // disappear from the delivery queue as well as from the in-app inbox.
    write(`DELETE FROM ht_alerts WHERE listing=?3 AND owner IN (?1,?4) AND ${fresh} AND (
      (kind='match' AND 2<>(SELECT count(*) FROM ht_choices c WHERE c.listing=?3 AND c.owner IN (?1,?4) AND choice='like'))
      OR (kind='star' AND (NOT EXISTS(SELECT 1 FROM ht_choices c WHERE c.star=ht_alerts.id)
        OR EXISTS(SELECT 1 FROM ht_choices c WHERE c.owner=ht_alerts.owner AND c.listing=?3 AND c.choice='like')
        OR EXISTS(SELECT 1 FROM ht_dismissed d WHERE d.owner=ht_alerts.owner AND d.star=ht_alerts.id))))`,...first,partnerId);
  }
  const success=action==="super-like"?" AND EXISTS(SELECT 1 FROM ht_choices WHERE owner=?1 AND listing=?3 AND star=?2)":"";
  write(`INSERT INTO ht_commands SELECT ?1,?2,?3,?4,?5 WHERE ${fresh} AND ${known}${success}`,...first,action,now);
  write("SELECT action,listing FROM ht_commands WHERE owner=? AND id=?",owner,id);
  write(partner?"SELECT kind FROM ht_alerts WHERE id=? AND owner=?":"SELECT NULL AS kind WHERE 0",...(partner?[id,partnerId]:[]));
  write("SELECT next_star FROM ht_users WHERE id=?",owner);
  const result=await guarded(db,owner,cmd.version??0,statements),receipt=result.at(-3).results[0];
  if(!receipt && action==="super-like"){
    const listingState=await db.prepare("SELECT status FROM house_listings WHERE id=?").bind(listing).first();
    if(listingState?.status!=="available")throw new ApiError(409,"This home is no longer in the active feed. Your star was not spent.");
  }
  if(!receipt || receipt.action!==action || receipt.listing!==listing) throw new ApiError(409, action==="super-like"?"Super Like unavailable. Refresh to check the listing and your allowance. No star was spent.":"This property decision could not be applied.");
  return {matched:result.at(-2).results[0]?.kind==="match",nextSuperLikeAt:result.at(-1).results[0]?.next_star||0};
}
