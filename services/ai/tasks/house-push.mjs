// A payload-free Web Push wakes the service worker. The device reads its own
// pending alerts with its revocable session, so no listing data goes to FCM.
const encode=b=>btoa(String.fromCharCode(...new Uint8Array(b))).replaceAll("+","-").replaceAll("/","_").replace(/=+$/,"");
const decode=s=>Uint8Array.from(atob(s.replaceAll("-","+").replaceAll("_","/")),c=>c.charCodeAt(0));
const text=s=>encode(new TextEncoder().encode(s));
export function validEndpoint(value){
  try{
    const url=new URL(value);
    return typeof value==="string" && value.length<=2048 && url.origin==="https://fcm.googleapis.com" &&
      !url.username&&!url.password&&!url.hash && /^\/(?:fcm\/send|wp)\/[A-Za-z0-9_:-]+$/.test(url.pathname);
  }catch{return false;}
}
export function vapidPublic(env){
  if(!env.HOUSE_VAPID_JWK || !env.HOUSE_VAPID_SUBJECT)return null;
  const key=JSON.parse(env.HOUSE_VAPID_JWK);
  return encode(Uint8Array.of(4,...decode(key.x),...decode(key.y)));
}
export async function deliverPush(env,fetcher=fetch,alertId=null){
  const db=env.HOUSE_DB, pub=vapidPublic(env);
  if(!db||!pub)return "unconfigured";
  const now=Date.now();
  const {results}=await db.prepare(`SELECT d.alert,d.endpoint,d.attempts FROM ht_delivery d JOIN ht_subscriptions s USING(endpoint)
    JOIN ht_sessions t ON t.token=s.session WHERE t.expires>? AND d.due<=? AND (? IS NULL OR d.alert=?) ORDER BY due LIMIT 30`).bind(now,now,alertId,alertId).all();
  if(!results.length)return "queued";
  let delivery="queued";
  const key=await crypto.subtle.importKey("jwk",JSON.parse(env.HOUSE_VAPID_JWK),{name:"ECDSA",namedCurve:"P-256"},false,["sign"]);
  const jwt=text(JSON.stringify({typ:"JWT",alg:"ES256"}))+"."+text(JSON.stringify({aud:"https://fcm.googleapis.com",exp:Math.floor(now/1000)+3600,sub:env.HOUSE_VAPID_SUBJECT}));
  const signature=await crypto.subtle.sign({name:"ECDSA",hash:"SHA-256"},key,new TextEncoder().encode(jwt));
  for(const row of results){
    if(!validEndpoint(row.endpoint))continue;
    const lease=await db.prepare("UPDATE ht_delivery SET due=?,attempts=attempts+1 WHERE alert=? AND endpoint=? AND due<=? RETURNING alert")
      .bind(now+Math.min(3600000,60000*2**Math.min(row.attempts,6)),row.alert,row.endpoint,now).first();
    if(!lease)continue;
    try{
      const r=await fetcher(row.endpoint,{method:"POST",redirect:"manual",headers:{TTL:"86400",Authorization:"vapid t="+jwt+"."+encode(signature)+", k="+pub},signal:AbortSignal.timeout(8000)});
      if([404,410].includes(r.status)){
        delivery="expired";
        await db.prepare("DELETE FROM ht_subscriptions WHERE endpoint=?").bind(row.endpoint).run();
      }else if(r.ok){
        delivery="accepted";
        await db.prepare("UPDATE ht_delivery SET due=? WHERE alert=? AND endpoint=?").bind(now+86400000,row.alert,row.endpoint).run();
      }else delivery="retry";
    }catch{delivery="retry"; /* A later cron run retries the leased delivery. */}
  }
  return delivery;
}
