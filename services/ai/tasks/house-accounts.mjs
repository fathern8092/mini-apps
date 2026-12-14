import {ApiError,readBoundedJson} from "../shared/http.mjs";
import {londonDay} from "./house-listing-dates.mjs";
import {cleanDisplayName,clearPasses,createInvite,deleteAccount,inspectInvite,joinHousehold,resetHistory,unlinkHousehold,updateDestinations,updateProfileName,updateSearch,versionQuery} from "./house-household.mjs";
import {applyCommand,ensureAccounts,state} from "./house-account-store.mjs";
import {deliverPush,validEndpoint,vapidPublic} from "./house-push.mjs";

const enc=new TextEncoder();
export const base64url=bytes=>btoa(String.fromCharCode(...new Uint8Array(bytes))).replaceAll("+","-").replaceAll("/","_").replace(/=+$/,"");
const bytes=s=>Uint8Array.from(atob(s.replaceAll("-","+").replaceAll("_","/")),c=>c.charCodeAt(0));
const digest=async s=>base64url(await crypto.subtle.digest("SHA-256",enc.encode(s)));
const random=()=>base64url(crypto.getRandomValues(new Uint8Array(32)));
const denied=()=>new ApiError(401,"Sign in to timber again.");
const json=r=>readBoundedJson(r.body,16384,new ApiError(400,"Invalid account request."));
const emails=env=>[...new Set((env.HOUSE_ALLOWED_EMAILS||"").toLowerCase().split(",").map(s=>s.trim()).filter(Boolean))];
let googleKeys, keyExpiry=0;
export async function verifyGoogle(token,audience,nonce,now=Date.now(),getKeys=loadKeys){
  try{
    const parts=token.split(".");
    if(parts.length!==3 || token.length>8192)throw denied();
    const parse=s=>JSON.parse(new TextDecoder().decode(bytes(s)));
    const header=parse(parts[0]),claim=parse(parts[1]);
    if(header.alg!=="RS256" || typeof header.kid!=="string" || !["accounts.google.com","https://accounts.google.com"].includes(claim.iss) ||
       claim.aud!==audience || (claim.azp && claim.azp!==audience) || !Number.isFinite(claim.exp) || claim.exp*1000<=now ||
       !Number.isFinite(claim.iat) || claim.iat*1000>now+60000 || !claim.sub || typeof claim.sub!=="string" ||
       claim.email_verified!==true || typeof claim.email!=="string" || claim.nonce!==nonce)throw denied();
    let jwk=(await getKeys()).find(k=>k.kid===header.kid&&k.kty==="RSA");
    if(!jwk)jwk=(await getKeys(true)).find(k=>k.kid===header.kid&&k.kty==="RSA");
    if(!jwk)throw denied();
    const key=await crypto.subtle.importKey("jwk",jwk,{name:"RSASSA-PKCS1-v1_5",hash:"SHA-256"},false,["verify"]);
    if(!await crypto.subtle.verify("RSASSA-PKCS1-v1_5",key,bytes(parts[2]),enc.encode(parts[0]+"."+parts[1])))throw denied();
    const givenName=cleanDisplayName(claim.given_name||claim.name||"");
    return {email:claim.email.toLowerCase(),sub:claim.sub,givenName};
  }catch(error){if(error instanceof ApiError)throw error;throw denied();}
}
async function loadKeys(force=false){
  if(force||!googleKeys||Date.now()>=keyExpiry){
    try{
      const r=await fetch("https://www.googleapis.com/oauth2/v3/certs",{redirect:"manual",signal:AbortSignal.timeout(10000)});
      if(!r.ok)throw Error();
      const {keys}=await r.json();
      if(!Array.isArray(keys)||!keys.length)throw Error();
      googleKeys=keys;
    }catch{throw new ApiError(503,"timber could not reach Google to verify your sign-in. Please retry.");}
    keyExpiry=Date.now()+300000;
  }
  return googleKeys;
}
function config(env){
  if(!env.HOUSE_GOOGLE_CLIENT_ID || !env.HOUSE_DB)throw new ApiError(503,"Household sign-in has not been configured.");
}
const migrated=new WeakMap();
async function ensureLegacyHousehold(db,env){
  const allowed=emails(env);
  if(allowed.length!==2)return;
  const tag=allowed.join(",");
  if(migrated.get(db)===tag)return;
  const members=await Promise.all(allowed.map(digest));
  const legacyKey=[...members].sort().join(".");
  await db.batch([
    db.prepare("INSERT OR IGNORE INTO ht_profiles(owner,email,name,household,role,created_at) VALUES (?,?,'',?,'owner',0)").bind(members[0],allowed[0],legacyKey),
    db.prepare("INSERT OR IGNORE INTO ht_profiles(owner,email,name,household,role,created_at) VALUES (?,?,'',?,'member',0)").bind(members[1],allowed[1],legacyKey),
    db.prepare("INSERT OR IGNORE INTO ht_household_search(household,version,radiusMiles,minPrice,maxPrice,editor) SELECT ?,version,radiusMiles,minPrice,maxPrice,editor FROM ht_search WHERE id=1").bind(legacyKey),
    db.prepare("INSERT OR IGNORE INTO ht_household_search(household) VALUES(?)").bind(legacyKey)
  ]);
  migrated.set(db,tag);
}
export async function houseSession(request,env){
  config(env);
  const token=request.headers.get("Authorization")?.match(/^Bearer (ht_[A-Za-z0-9_-]{43})$/)?.[1];
  if(!token)throw denied();
  const db=env.HOUSE_DB;
  await ensureAccounts(db);
  await ensureLegacyHousehold(db,env);
  const session=await digest(token);
  const row=await db.prepare("SELECT owner FROM ht_sessions WHERE token=? AND expires>?").bind(session,Date.now()).first();
  if(!row)throw denied();
  const profile=await db.prepare("SELECT owner,email,name,household,role FROM ht_profiles WHERE owner=?").bind(row.owner).first();
  if(!profile)throw denied();
  const mate=await db.prepare("SELECT owner,email,name FROM ht_profiles WHERE household=? AND owner<>? LIMIT 1").bind(profile.household,profile.owner).first();
  const partnerName=mate?(mate.name||mate.email||"Your partner"):null;
  const members=[profile.name||profile.email||"You",...(mate?[partnerName]:[])];
  return {
    owner:profile.owner,
    partner:mate?.owner||null,
    partnerName,
    name:profile.name||"",
    email:profile.email||"",
    household:profile.household,
    admin:profile.role==="owner",
    members,
    session
  };
}
const DAILY_ROUTE_LIMIT=500;
export async function checkRouteQuota(db,owner,now=Date.now()){
  const day=londonDay(new Date(now));
  const [updated]=await db.batch([
    db.prepare("INSERT INTO ht_route_quota(owner,day,count) VALUES(?,?,1) ON CONFLICT(owner,day) DO UPDATE SET count=count+1 RETURNING count").bind(owner,day),
    db.prepare("DELETE FROM ht_route_quota WHERE day<?").bind(londonDay(new Date(now-2*86400000)))
  ]);
  if((updated.results[0]?.count||0)>DAILY_ROUTE_LIMIT){
    throw new ApiError(429,"Daily driving route limit reached. Routes reset tomorrow.");
  }
}
export async function accountRoute(request,env,ctx){
  config(env);
  const db=env.HOUSE_DB,url=new URL(request.url),path=url.pathname.split("/").pop();
  await ensureAccounts(db);
  await ensureLegacyHousehold(db,env);
  const get=["config","state","inbox","version","invite-info"].includes(path);
  if(request.method!==(get?"GET":"POST"))throw new ApiError(405,"Method not allowed.");
  if(path==="config")return {clientId:env.HOUSE_GOOGLE_CLIENT_ID,pushKey:vapidPublic(env)};
  if(path==="challenge"){
    const nonce=random(),now=Date.now();
    await db.batch([db.prepare("DELETE FROM ht_nonces WHERE expires<=?").bind(now),
      db.prepare("INSERT INTO ht_nonces SELECT ?,? WHERE (SELECT count(*) FROM ht_nonces)<1000").bind(nonce,now+600000)]);
    return {nonce};
  }
  if(path==="login"){
    const {credential,nonce}=await json(request);
    if(typeof nonce!=="string"||nonce.length!==43)throw denied();
    const identity=await verifyGoogle(credential,env.HOUSE_GOOGLE_CLIENT_ID,nonce);
    const existingBySub=await db.prepare("SELECT id FROM ht_users WHERE google_sub=?").bind(identity.sub).first();
    const owner=existingBySub?.id||await digest(identity.email);
    const token="ht_"+random(),hash=await digest(token),now=Date.now();
    const soloHousehold="hh_"+random().slice(0,22);
    const valid="EXISTS(SELECT 1 FROM ht_nonces WHERE nonce=? AND expires>?)";
    const results=await db.batch([
      db.prepare("INSERT OR IGNORE INTO ht_users(id,google_sub) SELECT ?,? WHERE "+valid).bind(owner,identity.sub,nonce,now),
      db.prepare("INSERT INTO ht_sessions SELECT ?,?,? WHERE "+valid+" AND EXISTS(SELECT 1 FROM ht_users WHERE id=? AND google_sub=?) RETURNING owner").bind(hash,owner,now+180*86400000,nonce,now,owner,identity.sub),
      db.prepare("INSERT OR IGNORE INTO ht_profiles(owner,email,name,household,role,created_at) SELECT ?,?,'',?,'owner',? WHERE "+valid+" AND EXISTS(SELECT 1 FROM ht_users WHERE id=? AND google_sub=?)").bind(owner,identity.email,soloHousehold,now,nonce,now,owner,identity.sub),
      db.prepare("INSERT OR IGNORE INTO ht_household_search(household) SELECT household FROM ht_profiles WHERE owner=?").bind(owner),
      db.prepare("DELETE FROM ht_nonces WHERE nonce=?").bind(nonce)
    ]);
    if(!results[1].results.length)throw denied();
    const profile=await db.prepare("SELECT name,email FROM ht_profiles WHERE owner=?").bind(owner).first();
    if(profile&&!profile.email)await db.prepare("UPDATE ht_profiles SET email=? WHERE owner=?").bind(identity.email,owner).run();
    return {token,owner,email:identity.email,name:profile?.name||"",suggestedName:identity.givenName||""};
  }
  const who=await houseSession(request,env);
  const runPush=()=>ctx?.waitUntil(deliverPush(env).catch(()=>{}));
  if(path==="profile")return updateProfileName(db,who,await json(request));
  if(path==="invite")return createInvite(db,who,await json(request));
  if(path==="invite-info")return inspectInvite(db,who,url.searchParams.get("code")||"");
  if(path==="join")return joinHousehold(db,who,await json(request));
  if(path==="unlink")return unlinkHousehold(db,who,"hh_"+random().slice(0,22));
  if(path==="delete-account"){
    await deleteAccount(db,who);
    return {};
  }
  if(path==="destinations"){
    const body=await readBoundedJson(request.body,262144,new ApiError(400,"Invalid destination list."));
    await updateDestinations(db,who,body);
    return {};
  }
  if(path==="reset"||path==="search"||path==="clear-passes"){
    const handler=path==="reset"?resetHistory:path==="search"?updateSearch:clearPasses;
    await handler(db,who,await json(request));
    return {};
  }
  if(path==="logout"){
    await db.prepare("DELETE FROM ht_sessions WHERE token=?").bind(who.session).run();
    return {};
  }
  if(path==="version")return db.prepare(versionQuery).bind(who.owner).first();
  if(path==="state")return state(db,who);
  if(path==="decision"){
    const command=await json(request);
    const result=await applyCommand(db,who,command);
    runPush();
    // The matching swipe can open Matches without a second network round trip.
    if(result.matched&&command.includeMatchState===true)result.matchState=await state(db,who);
    return result;
  }
  if(path==="subscribe"){
    if(!vapidPublic(env))throw new ApiError(503,"Notifications are not configured.");
    const {endpoint}=await json(request);
    if(!validEndpoint(endpoint))throw new ApiError(400,"Use an Android Chrome push subscription.");
    const existing=await db.prepare("SELECT endpoint FROM ht_subscriptions WHERE session=?").bind(who.session).first();
    if(existing?.endpoint!==endpoint){
      await db.batch([db.prepare("DELETE FROM ht_subscriptions WHERE endpoint=? OR session=?").bind(endpoint,who.session),
        db.prepare("INSERT INTO ht_subscriptions VALUES (?,?,?)").bind(endpoint,who.session,who.owner)]);
    }
    return {};
  }
  if(path==="test-push"){
    const id=crypto.randomUUID(),now=Date.now();
    const result=await db.batch([db.prepare("INSERT INTO ht_alerts SELECT ?,?,NULL,'test',? WHERE EXISTS(SELECT 1 FROM ht_subscriptions WHERE session=?) AND NOT EXISTS(SELECT 1 FROM ht_alerts WHERE owner=? AND kind='test' AND at>?) RETURNING id").bind(id,who.owner,now,who.session,who.owner,now-30000),
      db.prepare("INSERT INTO ht_delivery SELECT id,endpoint,?,0 FROM ht_alerts,ht_subscriptions WHERE id=? AND session=?").bind(now,id,who.session)]);
    if(!result[0].results.length)throw new ApiError(409,"Enable notifications first and wait 30 seconds between tests.");
    const delivery=await deliverPush(env,fetch,id);
    if(delivery==="expired")throw new ApiError(409,"This phone’s push subscription expired. Enable phone notifications again.");
    if(delivery==="retry")throw new ApiError(503,"The push service did not confirm the send. timber will retry.");
    if(delivery==="unconfigured")throw new ApiError(503,"Phone notifications are not configured.");
    return {delivery};
  }
  if(path==="inbox"){
    const {results}=await db.prepare(`SELECT a.id,a.listing,a.kind FROM ht_alerts a JOIN ht_delivery d ON d.alert=a.id
      JOIN ht_subscriptions s ON s.endpoint=d.endpoint WHERE s.session=? AND a.owner=? ORDER BY a.at LIMIT 25`).bind(who.session,who.owner).all();
    return {alerts:results};
  }
  if(path==="ack"){
    const {id}=await json(request);
    if(typeof id!=="string")throw new ApiError(400,"Missing notification ID.");
    await db.prepare("DELETE FROM ht_delivery WHERE alert=? AND endpoint IN (SELECT endpoint FROM ht_subscriptions WHERE session=?)").bind(id,who.session).run();return {};
  }
  throw new ApiError(404,"Unknown account route.");
}
