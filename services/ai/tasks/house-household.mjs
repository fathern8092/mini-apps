import {ApiError} from "../shared/http.mjs";

export const householdSchema=[
  "CREATE TABLE IF NOT EXISTS ht_destinations(household TEXT PRIMARY KEY,version INTEGER NOT NULL DEFAULT 0,places TEXT NOT NULL DEFAULT '[]',editor TEXT)",
  "CREATE TABLE IF NOT EXISTS ht_history_version(owner TEXT PRIMARY KEY, version INTEGER NOT NULL)",
  "CREATE TABLE IF NOT EXISTS ht_search(id INTEGER PRIMARY KEY, version INTEGER NOT NULL DEFAULT 0, radiusMiles INTEGER DEFAULT 5,minPrice INTEGER DEFAULT 850000,maxPrice INTEGER DEFAULT 1300000,editor TEXT)",
  "INSERT OR IGNORE INTO ht_search(id) VALUES(1)",
  "CREATE TABLE IF NOT EXISTS ht_profiles(owner TEXT PRIMARY KEY,email TEXT NOT NULL DEFAULT '',name TEXT NOT NULL DEFAULT '',household TEXT NOT NULL,role TEXT NOT NULL DEFAULT 'owner',created_at INTEGER NOT NULL DEFAULT 0)",
  "CREATE INDEX IF NOT EXISTS ht_profiles_household ON ht_profiles(household)",
  "CREATE TABLE IF NOT EXISTS ht_household_search(household TEXT PRIMARY KEY,version INTEGER NOT NULL DEFAULT 0,radiusMiles INTEGER NOT NULL DEFAULT 5,minPrice INTEGER NOT NULL DEFAULT 850000,maxPrice INTEGER NOT NULL DEFAULT 1300000,editor TEXT)",
  "CREATE TABLE IF NOT EXISTS ht_invites(code TEXT PRIMARY KEY,household TEXT NOT NULL,creator TEXT NOT NULL,expires INTEGER NOT NULL)",
  "CREATE INDEX IF NOT EXISTS ht_invites_household ON ht_invites(household)",
  "CREATE TABLE IF NOT EXISTS ht_route_quota(owner TEXT NOT NULL,day TEXT NOT NULL,count INTEGER NOT NULL DEFAULT 0,PRIMARY KEY(owner,day))",
  // An assertion at the beginning of a D1 batch rolls back every write on conflict.
  "CREATE TABLE IF NOT EXISTS ht_version_guard(value INTEGER CONSTRAINT current_house_history CHECK(value=1))"
];
export const versionQuery="SELECT coalesce((SELECT version FROM ht_history_version WHERE owner=?),0) AS version";
export function guarded(db,owner,version,statements){
  if(!Number.isSafeInteger(version)||version<0)throw new ApiError(409,"Refresh your household history.");
  const check=db.prepare("INSERT INTO ht_version_guard SELECT 0 WHERE ("+versionQuery+")<>?").bind(owner,version);
  return db.batch([check,...statements]).catch(error=>{
    if(String(error.message).includes("current_house_history"))throw new ApiError(409,"History was reset. This earlier change was discarded.");
    throw error;
  });
}

export function householdKey(who){
  if(who?.household)return who.household;
  return [who?.owner,who?.partner].filter(Boolean).sort().join(".");
}

export async function resetHistory(db,who,{scope,version}){
  if(!["mine","household"].includes(scope))throw new ApiError(400,"Choose a reset scope.");
  if(scope==="household"&&!who.admin)throw new ApiError(403,"Only the household owner can reset both accounts.");
  const members=scope==="mine"?[who.owner]:[who.owner,...(who.partner?[who.partner]:[])];
  const writes=[];
  for(const owner of members){
    writes.push(db.prepare("DELETE FROM ht_dismissed WHERE star IN (SELECT star FROM ht_choices WHERE owner=?)").bind(owner));
    for(const table of ["ht_seen","ht_choices","ht_dismissed","ht_commands"])writes.push(db.prepare("DELETE FROM "+table+" WHERE owner=?").bind(owner));
    writes.push(db.prepare("INSERT INTO ht_history_version VALUES(?,1) ON CONFLICT(owner) DO UPDATE SET version=version+1").bind(owner));
    if(scope==="household")writes.push(db.prepare("UPDATE ht_users SET next_star=0 WHERE id=?").bind(owner));
  }
  if(who.partner){
    writes.push(db.prepare("DELETE FROM ht_alerts WHERE (owner=? AND kind IN ('match','star','discover')) OR (owner=? AND kind IN ('match','star'))").bind(who.owner,who.partner));
    if(scope==="household")writes.push(db.prepare("DELETE FROM ht_alerts WHERE owner=?").bind(who.partner));
  }else{
    writes.push(db.prepare("DELETE FROM ht_alerts WHERE owner=?").bind(who.owner));
  }
  if(scope==="household"){
    const key=householdKey(who);
    writes.push(
      db.prepare("INSERT OR IGNORE INTO ht_household_search(household) VALUES(?)").bind(key),
      db.prepare("UPDATE ht_household_search SET version=version+1,radiusMiles=5,minPrice=850000,maxPrice=1300000,editor=? WHERE household=?").bind(who.owner,key)
    );
    if(!who.household)writes.push(db.prepare("UPDATE ht_search SET version=version+1,radiusMiles=5,minPrice=850000,maxPrice=1300000,editor=? WHERE id=1").bind(who.owner));
  }
  await guarded(db,who.owner,version,writes);
}
export async function clearPasses(db,who,{version}){
  await guarded(db,who.owner,version,[
    db.prepare("DELETE FROM ht_choices WHERE owner=? AND choice='pass'").bind(who.owner)
  ]);
}
export async function updateSearch(db,who,{radiusMiles,minPrice,maxPrice,version}){
  if(![1,2,3,4,5].includes(radiusMiles)||![minPrice,maxPrice,version].every(Number.isSafeInteger)||minPrice<850000||maxPrice>1300000||minPrice>maxPrice)
    throw new ApiError(400,"Choose a supported radius and price range.");
  const key=householdKey(who);
  const result=await db.batch([
    db.prepare("INSERT OR IGNORE INTO ht_household_search(household) VALUES(?)").bind(key),
    db.prepare("UPDATE ht_household_search SET radiusMiles=?,minPrice=?,maxPrice=?,editor=?,version=version+1 WHERE household=? AND version=? RETURNING version")
      .bind(radiusMiles,minPrice,maxPrice,who.owner,key,version),
    ...(!who.household?[db.prepare("UPDATE ht_search SET radiusMiles=?,minPrice=?,maxPrice=?,editor=?,version=version+1 WHERE id=1 AND version=?").bind(radiusMiles,minPrice,maxPrice,who.owner,version)]:[])
  ]);
  if(!result[1].results.length)throw new ApiError(409,"The shared search changed. Review the current settings and apply again.");
}

const icons = new Set(["car","heart","graduation-cap","briefcase","home","pin","train","star"]);
export async function updateDestinations(db,who,{version,places}){
  if(!Number.isSafeInteger(version)||version<0||!Array.isArray(places)){
    throw new ApiError(400,"Invalid destination list.");
  }
  const addresses=new Set();
  let pins=0;
  const clean=places.map(place=>{
    const label=typeof place?.label==="string"?place.label.trim():"";
    const address=typeof place?.address==="string"?place.address.trim():"";
    if(!label||label.length>28||!address||address.length>240||/[\x00-\x1f@<>:]/.test(address)||
       !icons.has(place.icon)||typeof place.pinned!=="boolean"){
      throw new ApiError(400,"Check the name, address and icon for each destination.");
    }
    const key=address.toLowerCase();
    if(addresses.has(key))throw new ApiError(400,"This destination already exists.");
    addresses.add(key);
    if(place.pinned) pins++;
    return {label,address,icon:place.icon,pinned:place.pinned};
  });
  if(pins>3)throw new ApiError(400,"You can pin up to three destinations.");
  const key=householdKey(who);
  const result=await db.batch([
    db.prepare("INSERT OR IGNORE INTO ht_destinations(household) VALUES(?)").bind(key),
    db.prepare(`UPDATE ht_destinations SET places=?,editor=?,version=version+1
      WHERE household=? AND version=? RETURNING version`).bind(JSON.stringify(clean),who.owner,key,version)
  ]);
  if(!result[1].results.length)throw new ApiError(409,"Destinations changed. Review the latest list and try again.");
}

const CODE_CHARS="23456789ABCDEFGHJKLMNPQRSTUVWXYZ";
const INVITE_TTL=48*3600000;
export function normalizeCode(value){
  if(typeof value!=="string")return "";
  const clean=value.toUpperCase().replace(/[\s-]+/g,"");
  return /^[23456789ABCDEFGHJKLMNPQRSTUVWXYZ]{8}$/.test(clean)?clean:"";
}
export function cleanDisplayName(value){
  if(typeof value!=="string")return "";
  return value.replace(/[\x00-\x1f\x7f]/g," ").replace(/\s+/g," ").trim().slice(0,24);
}
function generateCode(){
  const buf=crypto.getRandomValues(new Uint8Array(8));
  let out="";
  for(const b of buf)out+=CODE_CHARS[b%CODE_CHARS.length];
  return out;
}
export async function updateProfileName(db,who,{name}){
  const clean=cleanDisplayName(name);
  if(!clean)throw new ApiError(400,"Enter a short name your partner will recognise.");
  await db.prepare("UPDATE ht_profiles SET name=? WHERE owner=?").bind(clean,who.owner).run();
  return {name:clean};
}
export async function createInvite(db,who,{regenerate=false}={},now=Date.now()){
  if(who.partner)throw new ApiError(409,"You are already linked with a partner.");
  const key=householdKey(who);
  if(!regenerate){
    const existing=await db.prepare("SELECT code,expires FROM ht_invites WHERE household=? AND creator=? AND expires>? ORDER BY expires DESC LIMIT 1")
      .bind(key,who.owner,now+3600000).first();
    if(existing)return existing;
  }
  const code=generateCode(),expires=now+INVITE_TTL;
  await db.batch([
    db.prepare("DELETE FROM ht_invites WHERE household=? OR expires<=?").bind(key,now),
    db.prepare("INSERT INTO ht_invites(code,household,creator,expires) VALUES (?,?,?,?)").bind(code,key,who.owner,expires)
  ]);
  return {code,expires};
}
export async function inspectInvite(db,who,rawCode,now=Date.now()){
  const code=normalizeCode(rawCode);
  if(!code)throw new ApiError(400,"Enter a valid 8-character invite code.");
  const row=await db.prepare(`SELECT i.code,i.household,i.creator,i.expires,p.name creatorName,
      (SELECT count(*) FROM ht_profiles m WHERE m.household=i.household) members
    FROM ht_invites i JOIN ht_profiles p ON p.owner=i.creator WHERE i.code=?`).bind(code).first();
  if(!row||row.expires<=now||row.members!==1)throw new ApiError(404,"This invite code has expired or is no longer available.");
  if(row.creator===who.owner)throw new ApiError(400,"That’s your own invite code. Ask your partner to scan it on their phone.");
  return {valid:true,code:row.code,partnerName:row.creatorName||"Your partner",expires:row.expires};
}
export async function joinHousehold(db,who,{code:rawCode},now=Date.now()){
  if(who.partner)throw new ApiError(409,"You are already linked with a partner.");
  const info=await inspectInvite(db,who,rawCode,now);
  const invite=await db.prepare("SELECT household,creator FROM ht_invites WHERE code=? AND expires>?").bind(info.code,now).first();
  if(!invite)throw new ApiError(404,"This invite code has expired or is no longer available.");
  const oldHousehold=householdKey(who),targetHousehold=invite.household;
  const oldPlaces=await db.prepare("SELECT places FROM ht_destinations WHERE household=?").bind(oldHousehold).first();
  const targetPlaces=await db.prepare("SELECT places FROM ht_destinations WHERE household=?").bind(targetHousehold).first();
  const soloHasPlaces=oldPlaces?.places&&oldPlaces.places!=="[]";
  const targetEmpty=!targetPlaces?.places||targetPlaces.places==="[]";
  const moved=await db.batch([
    db.prepare(`UPDATE ht_profiles SET household=?,role='member'
      WHERE owner=? AND household=?
        AND (SELECT count(*) FROM ht_profiles WHERE household=?)=1
        AND (SELECT count(*) FROM ht_profiles WHERE household=?)=1
        AND EXISTS(SELECT 1 FROM ht_invites WHERE code=? AND household=? AND expires>?)
      RETURNING household`).bind(targetHousehold,who.owner,oldHousehold,oldHousehold,targetHousehold,info.code,targetHousehold,now),
    db.prepare("DELETE FROM ht_invites WHERE code=? OR household=?").bind(info.code,oldHousehold),
    ...(soloHasPlaces&&targetEmpty?[
      db.prepare("INSERT INTO ht_destinations(household,version,places,editor) VALUES(?,1,?,?) ON CONFLICT(household) DO UPDATE SET places=excluded.places,version=version+1,editor=excluded.editor WHERE ht_destinations.places='[]'")
        .bind(targetHousehold,oldPlaces.places,who.owner)
    ]:[]),
    db.prepare("DELETE FROM ht_household_search WHERE household=? AND NOT EXISTS(SELECT 1 FROM ht_profiles WHERE household=?)").bind(oldHousehold,oldHousehold),
    db.prepare("DELETE FROM ht_destinations WHERE household=? AND NOT EXISTS(SELECT 1 FROM ht_profiles WHERE household=?)").bind(oldHousehold,oldHousehold)
  ]);
  if(!moved[0].results.length)throw new ApiError(409,"This invite code is no longer available. Ask your partner for a fresh code.");
  return {household:targetHousehold,partnerName:info.partnerName};
}
export async function unlinkHousehold(db,who,newHousehold){
  if(!who.partner)throw new ApiError(409,"You are not currently linked with a partner.");
  const oldHousehold=householdKey(who);
  await db.batch([
    db.prepare("UPDATE ht_profiles SET household=?,role='owner' WHERE owner=?").bind(newHousehold,who.owner),
    db.prepare("UPDATE ht_profiles SET role='owner' WHERE owner=? AND household=?").bind(who.partner,oldHousehold),
    db.prepare("INSERT OR IGNORE INTO ht_household_search(household,version,radiusMiles,minPrice,maxPrice,editor) SELECT ?,0,radiusMiles,minPrice,maxPrice,? FROM ht_household_search WHERE household=?")
      .bind(newHousehold,who.owner,oldHousehold),
    db.prepare("INSERT OR IGNORE INTO ht_household_search(household) VALUES(?)").bind(newHousehold),
    db.prepare("INSERT OR IGNORE INTO ht_destinations(household,version,places,editor) SELECT ?,0,places,? FROM ht_destinations WHERE household=?")
      .bind(newHousehold,who.owner,oldHousehold),
    db.prepare("DELETE FROM ht_alerts WHERE owner IN (?,?) AND kind IN ('match','star')").bind(who.owner,who.partner),
    db.prepare("DELETE FROM ht_dismissed WHERE owner=?").bind(who.owner),
    db.prepare("DELETE FROM ht_dismissed WHERE owner=? AND star IN (SELECT star FROM ht_choices WHERE owner=?)").bind(who.partner,who.owner)
  ]);
  return {household:newHousehold};
}
export async function deleteAccount(db,who){
  const key=householdKey(who);
  const statements=[
    db.prepare("DELETE FROM ht_dismissed WHERE star IN (SELECT star FROM ht_choices WHERE owner=?)").bind(who.owner),
    db.prepare("DELETE FROM ht_dismissed WHERE owner=?").bind(who.owner),
    db.prepare("DELETE FROM ht_choices WHERE owner=?").bind(who.owner),
    db.prepare("DELETE FROM ht_seen WHERE owner=?").bind(who.owner),
    db.prepare("DELETE FROM ht_commands WHERE owner=?").bind(who.owner),
    db.prepare("DELETE FROM ht_history_version WHERE owner=?").bind(who.owner),
    db.prepare("DELETE FROM ht_invites WHERE creator=?").bind(who.owner),
    db.prepare("DELETE FROM ht_route_quota WHERE owner=?").bind(who.owner),
    db.prepare("DELETE FROM ht_alerts WHERE owner=?").bind(who.owner),
    ...(who.partner?[
      db.prepare("DELETE FROM ht_alerts WHERE owner=? AND kind IN ('match','star')").bind(who.partner),
      db.prepare("UPDATE ht_profiles SET role='owner' WHERE owner=? AND household=?").bind(who.partner,key)
    ]:[]),
    db.prepare("DELETE FROM ht_sessions WHERE owner=?").bind(who.owner),
    db.prepare("DELETE FROM ht_profiles WHERE owner=?").bind(who.owner),
    db.prepare("DELETE FROM ht_users WHERE id=?").bind(who.owner),
    db.prepare("DELETE FROM ht_household_search WHERE household=? AND NOT EXISTS(SELECT 1 FROM ht_profiles WHERE household=?)").bind(key,key),
    db.prepare("DELETE FROM ht_destinations WHERE household=? AND NOT EXISTS(SELECT 1 FROM ht_profiles WHERE household=?)").bind(key,key),
    db.prepare("DELETE FROM ht_invites WHERE household=? AND NOT EXISTS(SELECT 1 FROM ht_profiles WHERE household=?)").bind(key,key)
  ];
  await db.batch(statements);
}
