import {ApiError} from "../shared/http.mjs";

export const householdSchema=[
  "CREATE TABLE IF NOT EXISTS ht_destinations(household TEXT PRIMARY KEY,version INTEGER NOT NULL DEFAULT 0,places TEXT NOT NULL DEFAULT '[]',editor TEXT)",
  "CREATE TABLE IF NOT EXISTS ht_history_version(owner TEXT PRIMARY KEY, version INTEGER NOT NULL)",
  "CREATE TABLE IF NOT EXISTS ht_search(id INTEGER PRIMARY KEY, version INTEGER NOT NULL DEFAULT 0, radiusMiles INTEGER DEFAULT 5,minPrice INTEGER DEFAULT 850000,maxPrice INTEGER DEFAULT 1300000,editor TEXT)",
  "INSERT OR IGNORE INTO ht_search(id) VALUES(1)",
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

export async function resetHistory(db,who,{scope,version}){
  if(!["mine","household"].includes(scope))throw new ApiError(400,"Choose a reset scope.");
  if(scope==="household"&&!who.admin)throw new ApiError(403,"Only the household owner can reset both accounts.");
  const writes=[];
  for(const owner of scope==="mine"?[who.owner]:[who.owner,who.partner]){
    writes.push(db.prepare("DELETE FROM ht_dismissed WHERE star IN (SELECT star FROM ht_choices WHERE owner=?)").bind(owner));
    for(const table of ["ht_seen","ht_choices","ht_dismissed","ht_commands"])writes.push(db.prepare("DELETE FROM "+table+" WHERE owner=?").bind(owner));
    writes.push(db.prepare("INSERT INTO ht_history_version VALUES(?,1) ON CONFLICT(owner) DO UPDATE SET version=version+1").bind(owner));
    if(scope==="household")writes.push(db.prepare("UPDATE ht_users SET next_star=0 WHERE id=?").bind(owner));
  }
  writes.push(db.prepare("DELETE FROM ht_alerts WHERE kind='match' OR owner=? OR (owner=? AND kind='star')").bind(who.owner,who.partner));
  if(scope==="household")writes.push(db.prepare("UPDATE ht_search SET version=version+1,radiusMiles=5,minPrice=850000,maxPrice=1300000,editor=?").bind(who.owner),
    db.prepare("DELETE FROM ht_alerts"),db.prepare("DELETE FROM ht_homes"));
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
  const row=await db.prepare("UPDATE ht_search SET radiusMiles=?,minPrice=?,maxPrice=?,editor=?,version=version+1 WHERE id=1 AND version=? RETURNING version")
    .bind(radiusMiles,minPrice,maxPrice,who.owner,version).first();
  if(!row)throw new ApiError(409,"The shared search changed. Review the current settings and apply again.");
}

const icons = new Set(["car","heart","graduation-cap","briefcase","home","pin","train","star"]);
export function householdKey({owner,partner}){
  return [owner,partner].sort().join(".");
}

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
