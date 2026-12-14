import {ApiError,readBoundedJson} from "../shared/http.mjs";
import {clearPasses,updateDestinations,resetHistory,updateSearch,versionQuery} from "./house-household.mjs";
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
    const jwk=(await getKeys()).find(k=>k.kid===header.kid&&k.kty==="RSA");
    if(!jwk)throw denied();
    const key=await crypto.subtle.importKey("jwk",jwk,{name:"RSASSA-PKCS1-v1_5",hash:"SHA-256"},false,["verify"]);
    if(!await crypto.subtle.verify("RSASSA-PKCS1-v1_5",key,bytes(parts[2]),enc.encode(parts[0]+"."+parts[1])))throw denied();
    return {email:claim.email.toLowerCase(),sub:claim.sub};
  }catch(error){if(error instanceof ApiError)throw error;throw denied();}
}
async function loadKeys(){
  if(!googleKeys||Date.now()>=keyExpiry){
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
  const allowed=emails(env);
  if(allowed.length!==2 || !env.HOUSE_GOOGLE_CLIENT_ID || !env.HOUSE_DB)throw new ApiError(503,"Household sign-in has not been configured.");
  return allowed;
}
export async function houseSession(request,env){
  const allowed=config(env),token=request.headers.get("Authorization")?.match(/^Bearer (ht_[A-Za-z0-9_-]{43})$/)?.[1];
  if(!token)throw denied();
  const db=env.HOUSE_DB;
  await ensureAccounts(db);
  const session=await digest(token);
  const row=await db.prepare("SELECT owner FROM ht_sessions WHERE token=? AND expires>?").bind(session,Date.now()).first();
  if(!row)throw denied();
  const members=await Promise.all(allowed.map(digest));
  const index=members.indexOf(row.owner);
  if(index<0)throw denied();
  return {owner:row.owner,partner:members[1-index],email:allowed[index],admin:index===0,members:allowed,session};
}
export async function accountRoute(request,env,ctx){
  const db=env.HOUSE_DB,allowed=config(env),path=new URL(request.url).pathname.split("/").pop();
  await ensureAccounts(db);
  const get=["config","state","inbox","version"].includes(path);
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
    if(!allowed.includes(identity.email))throw new ApiError(403,"This Google account is not in this household.");
    const owner=await digest(identity.email),token="ht_"+random(),hash=await digest(token),now=Date.now();
    const valid="EXISTS(SELECT 1 FROM ht_nonces WHERE nonce=? AND expires>?)";
    const results=await db.batch([
      db.prepare("INSERT OR IGNORE INTO ht_users(id,google_sub) SELECT ?,? WHERE "+valid).bind(owner,identity.sub,nonce,now),
      db.prepare("INSERT INTO ht_sessions SELECT ?,?,? WHERE "+valid+" AND EXISTS(SELECT 1 FROM ht_users WHERE id=? AND google_sub=?) RETURNING owner").bind(hash,owner,now+180*86400000,nonce,now,owner,identity.sub),
      db.prepare("DELETE FROM ht_nonces WHERE nonce=?").bind(nonce)
    ]);
    if(!results[1].results.length)throw denied();
    return {token,owner,email:identity.email};
  }
  const who=await houseSession(request,env);
  const runPush=()=>ctx?.waitUntil(deliverPush(env).catch(()=>{}));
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
