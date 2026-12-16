import assert from "node:assert/strict";
import {DatabaseSync} from "node:sqlite";
import test from "node:test";
import worker from "./worker.mjs";
import {ensureAccounts,applyCommand,state} from "./tasks/house-account-store.mjs";
import {base64url} from "./tasks/house-accounts.mjs";
import {deliverPush,validEndpoint} from "./tasks/house-push.mjs";

function database(t){
  const sql=new DatabaseSync(":memory:"); t.after(()=>sql.close());
  sql.exec("PRAGMA foreign_keys=ON; CREATE TABLE house_listings(id TEXT PRIMARY KEY,payload TEXT,status TEXT DEFAULT 'available',price INTEGER);CREATE TABLE house_runs(updated_at TEXT);");
  for(const id of ["a","b","c"])sql.prepare("INSERT INTO house_listings(id,payload) VALUES (?,?)").run(id,JSON.stringify({id,address:id+" Avenue",price:950000}));
  const db={
    prepare(query){
      function stmt(args){
        function execute(){
          const values=[];
          const positional=query.replace(/\?(\d+)/g,(_,i)=>{values.push(args[Number(i)-1]);return "?";});
          return sql.prepare(positional).all(...(values.length?values:args));
        }
        return {bind:(...v)=>stmt(v),execute,first:async()=>execute()[0]||null,all:async()=>({results:execute()}),run:async()=>({results:execute()})};
      }
      return stmt([]);
    },
    async batch(statements){
      sql.exec("BEGIN");
      try{const result=statements.map(s=>({results:s.execute()}));sql.exec("COMMIT");return result;}
      catch(e){sql.exec("ROLLBACK");throw e;}
    }
  };
  return {sql,db};
}
test("two private accounts, a pass then a partner star, like back, undo, dismiss and server allowance",async t=>{
  const {db,sql}=database(t);await ensureAccounts(db);
  sql.exec("INSERT INTO ht_users(id,google_sub) VALUES ('A','sub-a'),('B','sub-b')");
  const A={owner:"A",partner:"B"},B={owner:"B",partner:"A"};
  const act=(who,listing,action,time=1000,extra={})=>applyCommand(db,who,{id:crypto.randomUUID(),listing,action,...extra},time);
  await act(A,"a","seen");
  assert.deepEqual((await state(db,A)).seen,["a"]);assert.deepEqual((await state(db,B)).seen,[]);
  assert.deepEqual((await state(db,A)).decisions,[]);
  await act(B,"a","pass");await act(A,"a","like");
  assert.deepEqual((await state(db,B)).shared,[]);
  assert.equal((await state(db,A)).decisions[0].choice,"like");
  const cmd={id:crypto.randomUUID(),listing:"a",action:"super-like"};
  await applyCommand(db,A,cmd,1000);await applyCommand(db,A,cmd,2000);
  assert.equal((await state(db,B)).shared[0].kind,"star");
  assert.equal((await state(db,B)).decisions[0].choice,"pass");
  assert.equal((await state(db,B)).shared[0].matchedAt,undefined);
  assert.equal((await act(B,"a","like",1500)).matched,true);
  await act(B,"a","like",1600);
  for(const who of [A,B]){
    const shared=(await state(db,who)).shared;
    assert.deepEqual(shared.map(r=>r.kind),["match"]);
    assert.equal(shared[0].matchedAt,1500);
  }
  await act(B,"a","remove",1700);
  await act(B,"a","like",1800);
  assert.equal((await state(db,A)).shared[0].matchedAt,1800);
  assert.equal(sql.prepare("SELECT count(*) n FROM ht_alerts WHERE kind='match'").get().n,1);
  await act(B,"a","remove");
  await act(B,"a","dismiss",1001,{starId:cmd.id});
  assert.deepEqual((await state(db,B)).shared,[]);
  assert.equal((await state(db,A)).decisions[0].starred,true);
  await act(B,"a","undismiss",1002,{starId:cmd.id});
  assert.equal((await state(db,B)).shared[0].kind,"star");
  await act(A,"a","unstar");await act(A,"a","remove");
  assert.equal((await state(db,A)).nextSuperLikeAt,0);
  await act(A,"b","super-like",2000);
  await assert.rejects(act(A,"c","super-like",3000),e=>e.status===409);
  await act(B,"c","like");await act(A,"c","like");
  sql.exec("UPDATE house_listings SET payload=NULL WHERE id='c'");
  assert.equal((await state(db,A)).shared.find(r=>r.property.id==="c").property.address,"c Avenue");
});
test("real Google signature, allowlist, replay protection, scoped session and closed-app push inbox",async t=>{
  const {db}=database(t);
  const rsa=await crypto.subtle.generateKey({name:"RSASSA-PKCS1-v1_5",modulusLength:2048,publicExponent:Uint8Array.of(1,0,1),hash:"SHA-256"},true,["verify","sign"]);
  const pub=await crypto.subtle.exportKey("jwk",rsa.publicKey);pub.kid="test";
  const original=globalThis.fetch;t.after(()=>globalThis.fetch=original);
  let keysAvailable=false;
  globalThis.fetch=async (url,options)=>{assert.equal(options.redirect,"manual");if(!keysAvailable)return new Response(null,{status:503});assert.equal(url,"https://www.googleapis.com/oauth2/v3/certs");return Response.json({keys:[pub]});};
  const vapid=await crypto.subtle.generateKey({name:"ECDSA",namedCurve:"P-256"},true,["sign","verify"]);
  const env={HOUSE_DB:db,HOUSE_GOOGLE_CLIENT_ID:"test.apps.googleusercontent.com",HOUSE_ALLOWED_EMAILS:"a@example.test,b@example.test",HOUSE_VAPID_SUBJECT:"mailto:test@example.test",HOUSE_VAPID_JWK:JSON.stringify(await crypto.subtle.exportKey("jwk",vapid.privateKey))};
  async function request(path,body,session){
    return worker.fetch(new Request("https://service.test"+path,{method:body?"POST":"GET",headers:session?{Authorization:"Bearer "+session.token}:{},body:body&&JSON.stringify(body)}),env);
  }
  const account=(path,body,session)=>request("/house-tinder/account/"+path,body,session);
  async function credentials(email,overrides={}){
    const {nonce}=await (await account("challenge",{})).json();
    const now=Math.floor(Date.now()/1000);
    const segment=obj=>base64url(new TextEncoder().encode(JSON.stringify(obj)));
    const signed=segment({kid:"test",alg:"RS256"})+"."+segment({iss:"https://accounts.google.com",aud:env.HOUSE_GOOGLE_CLIENT_ID,email,email_verified:true,sub:email,iat:now,exp:now+300,nonce,...overrides});
    const sig=await crypto.subtle.sign("RSASSA-PKCS1-v1_5",rsa.privateKey,new TextEncoder().encode(signed));
    return {credential:signed+"."+base64url(sig),nonce};
  }
  assert.equal((await account("state")).status,401);
  assert.equal((await account("login",await credentials("a@example.test"))).status,503);
  keysAvailable=true;
  const outsiderRes=await account("login",await credentials("outsider@example.test",{given_name:"Alex"}));
  assert.equal(outsiderRes.status,200);
  const outsider=await outsiderRes.json();
  assert.equal(outsider.suggestedName,"Alex");
  assert.equal((await (await account("state",null,outsider)).json()).profile.paired,false);
  for(const claim of [{aud:"other"},{exp:1},{email_verified:false},{nonce:"no"}])
    assert.equal((await account("login",await credentials("a@example.test",claim))).status,401);
  const proof=await credentials("a@example.test"),a=await (await account("login",proof)).json();
  assert.ok(a.token);assert.equal((await account("login",proof)).status,401);
  const b=await (await account("login",await credentials("b@example.test"))).json();
  assert.ok(b.token);
  const place={label:"Family",address:"GU21 4AA",icon:"home",pinned:true};
  const places=(version,rows,user)=>account("destinations",{version,places:rows},user);
  const readPlaces=async user=>(await (await account("state",null,user)).json()).destinations;
  assert.equal((await places(0,[place])).status,401);
  assert.equal((await places(0,[place],a)).status,200);
  assert.deepEqual(await readPlaces(b),{version:1,editor:a.owner,places:[place]});
  assert.equal((await places(0,[],b)).status,409);
  assert.equal((await places(1,[place,{...place,address:"gu21 4aa"}],b)).status,400);
  assert.equal((await places(1,[1,2,3,4].map(n=>({...place,address:n+" Example Road"})),b)).status,400);
  assert.equal((await places(1,[],b)).status,200);
  assert.deepEqual(await readPlaces(a),{version:2,editor:b.owner,places:[]});
  assert.notEqual((await request("/connection",null,a)).status,200);
  const endpoint="https://fcm.googleapis.com/fcm/send/device-token";
  assert.ok(!validEndpoint("https://example.test/fcm/send/device-token"));
  assert.equal((await account("subscribe",{endpoint},b)).status,200);
  assert.equal((await account("decision",{id:crypto.randomUUID(),listing:"a",action:"super-like",owner:b.owner},a)).status,200);
  let calls=0;
  await deliverPush(env,async (url,options)=>{
    calls++;assert.equal(url,endpoint);assert.equal(options.redirect,"manual");
    assert.match(options.headers.Authorization,/^vapid t=.+, k=/);return new Response(null,{status:201});
  });
  assert.equal(calls,1);
  const inbox=await (await account("inbox",null,b)).json();
  assert.equal(inbox.alerts[0].kind,"star");
  assert.deepEqual((await (await account("inbox",null,a)).json()).alerts,[]);
  await account("ack",{id:inbox.alerts[0].id},b);
  assert.deepEqual((await (await account("inbox",null,b)).json()).alerts,[]);
  const otherEndpoint="https://fcm.googleapis.com/fcm/send/second-phone";
  await account("subscribe",{endpoint:otherEndpoint},a);
  globalThis.fetch=async (url,options)=>{
    assert.equal(url,endpoint);assert.equal(options.redirect,"manual");
    return new Response(null,{status:201});
  };
  const sent=await account("test-push",{},b);
  assert.equal(sent.status,200);assert.equal((await sent.json()).delivery,"accepted");
  assert.equal((await (await account("inbox",null,b)).json()).alerts[0].kind,"test");
  assert.deepEqual((await (await account("inbox",null,a)).json()).alerts,[]);
  globalThis.fetch=async()=>new Response(null,{status:503});
  assert.equal((await account("test-push",{},a)).status,503);
  const back={id:crypto.randomUUID(),listing:"a",action:"like",includeMatchState:true};
  const answer=await (await account("decision",back,b)).json();
  assert.equal(answer.matched,true);
  assert.equal(answer.matchState.shared[0].kind,"match");
  assert.deepEqual(answer.matchState,await (await account("state",null,b)).json());
  assert.equal((await account("logout",{},b)).status,200);
  assert.equal((await account("state",null,b)).status,401);
});

test("household reset rejects old offline commands, preserves sessions and restores both allowances",async t=>{
  const {resetHistory,updateSearch}=await import("./tasks/house-household.mjs");
  const {db,sql}=database(t);await ensureAccounts(db);
  sql.exec("INSERT INTO ht_users VALUES ('A','a',0),('B','b',0); INSERT INTO ht_sessions VALUES ('phone','A',9999999999999)");
  const a={owner:"A",partner:"B",admin:true},b={owner:"B",partner:"A",admin:false};
  const command=(action,listing,version=0)=>({id:crypto.randomUUID(),action,listing,version});
  const offline=command("like","c");
  await applyCommand(db,a,command("super-like","a"));
  await applyCommand(db,b,command("super-like","b"));
  await applyCommand(db,b,command("like","a"));
  await applyCommand(db,b,command("seen","a"));
  const search={version:0,radiusMiles:3,minPrice:875000,maxPrice:1100000};
  await updateSearch(db,a,search);
  await assert.rejects(updateSearch(db,b,{...search,radiusMiles:2}),e=>e.status===409);
  assert.equal((await state(db,b)).search.radiusMiles,3);
  await assert.rejects(resetHistory(db,b,{scope:"household",version:0}),e=>e.status===403);
  await resetHistory(db,b,{scope:"mine",version:0});
  assert.equal((await state(db,a)).decisions.length,1);
  assert.deepEqual((await state(db,b)).seen,[]);
  assert.ok((await state(db,b)).nextSuperLikeAt>0);
  await assert.rejects(applyCommand(db,b,offline),e=>e.status===409);
  await applyCommand(db,b,command("like","c",1));
  await resetHistory(db,a,{scope:"household",version:0});
  await assert.rejects(resetHistory(db,a,{scope:"household",version:0}),e=>e.status===409);
  for(const who of [a,b]){
    const snap=await state(db,who);
    assert.deepEqual([snap.decisions,snap.seen,snap.shared],[[],[],[]]);
    assert.equal(snap.nextSuperLikeAt,0);
    assert.equal(snap.search.radiusMiles,5);
    await assert.rejects(applyCommand(db,who,offline),e=>e.status===409);
  }
  for(const who of [a,b])await applyCommand(db,who,command("super-like","b",(await state(db,who)).version));
  assert.equal(sql.prepare("SELECT count(*) n FROM ht_sessions").get().n,1);
});

test("saved recommendations follow catalogue status and delayed likes on withdrawn homes suppress push",async t=>{
  const {db,sql}=database(t);await ensureAccounts(db);
  sql.exec("INSERT INTO ht_users VALUES ('A','a',0),('B','b',0)");
  const a={owner:"A",partner:"B"},b={owner:"B",partner:"A"};
  const act=(who,listing,action)=>applyCommand(db,who,{id:crypto.randomUUID(),listing,action});
  await act(b,"a","pass");await act(a,"a","super-like");
  sql.exec(`INSERT INTO house_runs VALUES ('2026-12-14T07:00:00Z'), ('2026-12-15T07:00:00Z');
    INSERT INTO house_reconciliation VALUES ('2026-12-15T07:00:00Z','2026-12-14T07:00:00Z',2,0,0)`);
  sql.exec("UPDATE house_listings SET status='sold_stc',payload=NULL,price=920000 WHERE id='a'");
  const star=(await state(db,b)).shared[0];
  assert.equal(star.property.checkedAt,"2026-12-15T07:00:00Z");
  assert.equal(star.kind,"star");assert.equal(star.property.catalogueStatus,"sold_stc");assert.equal(star.property.price,920000);
  await assert.rejects(act(b,"a","super-like"),e=>e.status===409);
  assert.equal((await state(db,b)).nextSuperLikeAt,0);
  await act(b,"a","like");
  assert.equal((await state(db,a)).shared[0].kind,"match");
  assert.equal(sql.prepare("SELECT count(*) n FROM ht_alerts WHERE kind='match'").get().n,0);
  await act(a,"a","remove");
  assert.deepEqual((await state(db,b)).shared,[]);
  sql.exec("UPDATE house_listings SET status='missing',payload=NULL WHERE id='c'");
  await act(b,"c","like");
  const saved=(await state(db,b)).decisions.find(d=>d.id==="c").property;
  assert.equal(saved.catalogueStatus,"missing");
  assert.equal(saved.address,"c Avenue");
});

test("only withdrawing the current Super Like refunds it and Undo restores its original deadline",async t=>{
  const {db,sql}=database(t);await ensureAccounts(db);
  sql.exec("INSERT INTO ht_users(id,google_sub) VALUES ('A','sub-a'),('B','sub-b')");
  const a={owner:"A",partner:"B"},b={owner:"B",partner:"A"},day=86400000;
  const act=(listing,action,time,starId)=>applyCommand(db,a,{id:crypto.randomUUID(),listing,action,starId},time);
  await act("a","super-like",100);
  await act("b","super-like",day+200);
  const star=(await state(db,a)).decisions.find(d=>d.id==="b");
  assert.equal(star.starredAt,day+200);
  await act("a","unstar",day+300);
  assert.equal((await state(db,a)).nextSuperLikeAt,2*day+200);
  await act("b","remove",day+400,star.starId);
  assert.deepEqual((await state(db,b)).shared,[]);
  assert.equal((await state(db,a)).nextSuperLikeAt,0);
  await act("b","restore-star",day+500,star.starId);
  assert.equal((await state(db,a)).nextSuperLikeAt,2*day+200);
  await act("b","remove",day+600,star.starId);
  await act("c","super-like",day+700);
  await act("b","restore-star",day+800,star.starId);
  const snap=await state(db,a);
  assert.equal(snap.nextSuperLikeAt,2*day+700);
  assert.deepEqual(snap.decisions.filter(d=>d.starred).map(d=>d.id),["c"]);
  await act("c","unstar",day+900,star.starId);
  assert.equal((await state(db,a)).nextSuperLikeAt,2*day+700);
  await act("c","unstar",day+1000);
  assert.equal((await state(db,a)).decisions.find(d=>d.id==="c").choice,"like");
  assert.equal((await state(db,a)).nextSuperLikeAt,0);
});

test("archiving an unavailable listing preserves specs, dates, location and nearest rail station",async t=>{
  const {db,sql}=database(t);
  // Seed the legacy 6-field trigger first to verify ensureAccounts upgrades it in place.
  sql.exec(`CREATE TABLE IF NOT EXISTS ht_homes (id TEXT PRIMARY KEY, payload TEXT NOT NULL);
    CREATE TRIGGER house_archive_unavailable BEFORE UPDATE OF payload ON house_listings
      WHEN OLD.payload IS NOT NULL AND NEW.payload IS NULL BEGIN
        INSERT INTO ht_homes(id,payload) VALUES(OLD.id,json_object('id',OLD.id,'address',json_extract(OLD.payload,'$.address')))
        ON CONFLICT(id) DO UPDATE SET payload=excluded.payload;
      END;`);
  await ensureAccounts(db);
  sql.exec("INSERT INTO ht_users(id,google_sub) VALUES ('A','sub-a'),('B','sub-b')");
  const rich={
    id:"a", address:"1 High St, Woking", price:950000, type:"Detached",
    bedrooms:4, bathrooms:2, sizeSqFt:1850, firstListedDate:"2026-11-01",
    listingDateIsMinimum:true, lastReducedDate:"2026-11-15", tenure:"Freehold",
    latitude:51.32, longitude:-0.56, postcode:"GU21 5AA", outcode:"GU21",
    nearestRailStation:{id:"9100WOKING",name:"Woking",source:"listing"},
    url:"https://www.rightmove.co.uk/properties/1", images:["https://example.test/1.jpg","https://example.test/2.jpg"]
  };
  sql.prepare("UPDATE house_listings SET payload=?, price=? WHERE id='a'").run(JSON.stringify(rich),950000);
  const A={owner:"A",partner:"B"};
  await applyCommand(db,A,{id:crypto.randomUUID(),listing:"a",action:"like"},1000);
  sql.exec("UPDATE house_listings SET status='sold_stc', payload=NULL, price=925000 WHERE id='a'");
  const saved=(await state(db,A)).decisions.find(d=>d.id==="a").property;
  assert.equal(saved.price,925000);
  assert.equal(saved.catalogueStatus,"sold_stc");
  assert.equal(saved.bedrooms,4);
  assert.equal(saved.bathrooms,2);
  assert.equal(saved.sizeSqFt,1850);
  assert.equal(saved.firstListedDate,"2026-11-01");
  assert.equal(saved.listingDateIsMinimum,true);
  assert.equal(saved.lastReducedDate,"2026-11-15");
  assert.equal(saved.tenure,"Freehold");
  assert.equal(saved.latitude,51.32);
  assert.equal(saved.longitude,-0.56);
  assert.equal(saved.postcode,"GU21 5AA");
  assert.equal(saved.outcode,"GU21");
  assert.deepEqual(saved.nearestRailStation,rich.nearestRailStation);
});

test("clear-passes removes only the caller's passes in one guarded transaction",async t=>{
  const {clearPasses,resetHistory}=await import("./tasks/house-household.mjs");
  const {db,sql}=database(t);await ensureAccounts(db);
  sql.exec("INSERT INTO ht_users VALUES ('A','a',0),('B','b',0)");
  const a={owner:"A",partner:"B",admin:true},b={owner:"B",partner:"A",admin:false};
  const act=(who,listing,action,version=0)=>applyCommand(db,who,{id:crypto.randomUUID(),listing,action,version},1000);
  await act(a,"a","pass");
  await act(a,"b","super-like");
  await act(a,"c","pass");
  await act(b,"a","pass");
  await act(b,"c","like");
  await clearPasses(db,a,{version:0});
  const snapA=await state(db,a),snapB=await state(db,b);
  assert.deepEqual(snapA.decisions.map(d=>[d.id,d.choice,!!d.starred]),[["b","like",true]]);
  assert.ok(snapA.nextSuperLikeAt>0);
  assert.equal(snapA.version,0);
  assert.deepEqual(snapB.decisions.map(d=>[d.id,d.choice]),[["a","pass"],["c","like"]]);
  await resetHistory(db,a,{scope:"mine",version:0});
  await assert.rejects(clearPasses(db,a,{version:0}),e=>e.status===409);
  const env={HOUSE_DB:db,HOUSE_GOOGLE_CLIENT_ID:"test.apps.googleusercontent.com",HOUSE_ALLOWED_EMAILS:"a@example.test,b@example.test"};
  const unauth=await worker.fetch(new Request("https://service.test/house-tinder/account/clear-passes",{method:"POST",body:JSON.stringify({version:0})}),env);
  assert.equal(unauth.status,401);
});

test("general Google sign-up, display names, QR/code partner pairing, household isolation, unlink, deletion and route quota",async t=>{
  const {checkRouteQuota}=await import("./tasks/house-accounts.mjs");
  const {db,sql}=database(t);
  const rsa=await crypto.subtle.generateKey({name:"RSASSA-PKCS1-v1_5",modulusLength:2048,publicExponent:Uint8Array.of(1,0,1),hash:"SHA-256"},true,["verify","sign"]);
  const pub=await crypto.subtle.exportKey("jwk",rsa.publicKey);pub.kid="multi";
  const original=globalThis.fetch;t.after(()=>globalThis.fetch=original);
  globalThis.fetch=async ()=>Response.json({keys:[pub]});
  // No HOUSE_ALLOWED_EMAILS required for general sign-in!
  const env={HOUSE_DB:db,HOUSE_GOOGLE_CLIENT_ID:"test.apps.googleusercontent.com"};
  const req=(path,body,session)=>worker.fetch(new Request("https://service.test/house-tinder/account/"+path,{
    method:body===undefined?"GET":"POST",headers:session?{Authorization:"Bearer "+session.token}:{},body:body===undefined?undefined:JSON.stringify(body)
  }),env);
  async function loginAs(email,given_name){
    const {nonce}=await (await req("challenge",{})).json();
    const now=Math.floor(Date.now()/1000);
    const seg=o=>base64url(new TextEncoder().encode(JSON.stringify(o)));
    const signed=seg({kid:"multi",alg:"RS256"})+"."+seg({iss:"https://accounts.google.com",aud:env.HOUSE_GOOGLE_CLIENT_ID,email,email_verified:true,sub:"sub-"+email,given_name,iat:now,exp:now+300,nonce});
    const sig=await crypto.subtle.sign("RSASSA-PKCS1-v1_5",rsa.privateKey,new TextEncoder().encode(signed));
    const r=await req("login",{credential:signed+"."+base64url(sig),nonce});
    assert.equal(r.status,200);
    return r.json();
  }
  const claire=await loginAs("claire@example.test","Claire");
  const sam=await loginAs("sam@example.test","Sam");
  const third=await loginAs("third@example.test","Jamie");
  assert.equal(claire.suggestedName,"Claire");
  assert.equal((await req("profile",{name:"Claire"},claire)).status,200);
  assert.equal((await req("profile",{name:"Sam"},sam)).status,200);
  assert.equal((await req("profile",{name:"   "},sam)).status,400);

  // Both browse solo while waiting; they both like listing "a", and Claire customises her search.
  assert.equal((await req("decision",{id:crypto.randomUUID(),listing:"a",action:"like"},claire)).status,200);
  assert.equal((await req("decision",{id:crypto.randomUUID(),listing:"a",action:"like"},sam)).status,200);
  assert.equal((await req("search",{radiusMiles:3,minPrice:900000,maxPrice:1200000,version:0},claire)).status,200);
  assert.deepEqual((await (await req("state",undefined,claire)).json()).shared,[]);
  assert.equal((await (await req("state",undefined,sam)).json()).search.radiusMiles,5);

  // Claire generates an invite code; cannot join her own code; Sam inspects & joins.
  const invite=await (await req("invite",{},claire)).json();
  assert.match(invite.code,/^[23456789ABCDEFGHJKLMNPQRSTUVWXYZ]{8}$/);
  assert.equal((await req("invite-info?code="+invite.code,undefined,claire)).status,400);
  const preview=await (await req("invite-info?code="+invite.code.slice(0,4)+"-"+invite.code.slice(4),undefined,sam)).json();
  assert.equal(preview.valid,true);
  assert.equal(preview.partnerName,"Claire");
  const joined=await (await req("join",{code:invite.code},sam)).json();
  assert.equal(joined.partnerName,"Claire");

  // Invite is consumed and household is capped at 2 members; third user cannot join.
  assert.equal((await req("join",{code:invite.code},third)).status,404);
  assert.equal((await req("invite",{},claire)).status,409);

  // Mutual like on "a" made while solo immediately shows up in Matches, with partner names and shared search!
  const claireState=await (await req("state",undefined,claire)).json();
  const samState=await (await req("state",undefined,sam)).json();
  assert.equal(claireState.profile.paired,true);
  assert.equal(claireState.profile.partnerName,"Sam");
  assert.equal(samState.profile.partnerName,"Claire");
  assert.equal(samState.search.radiusMiles,3);
  assert.equal(claireState.shared[0].kind,"match");
  assert.equal(samState.shared[0].kind,"match");

  // Third user's household stays completely isolated.
  const thirdState=await (await req("state",undefined,third)).json();
  assert.equal(thirdState.search.radiusMiles,5);
  assert.deepEqual(thirdState.shared,[]);

  // Unlink moves Sam back to solo and promotes Claire (still owner) cleanly.
  assert.equal((await req("unlink",{},sam)).status,200);
  assert.equal((await (await req("state",undefined,sam)).json()).profile.paired,false);
  assert.equal((await (await req("state",undefined,claire)).json()).profile.paired,false);

  // Self-service account deletion removes Sam's profile/session without touching Claire.
  assert.equal((await req("delete-account",{},sam)).status,200);
  assert.equal((await req("state",undefined,sam)).status,401);
  assert.equal((await (await req("state",undefined,claire)).json()).decisions.length,1);

  // Per-user daily driving route quota rejects after 500 lookups.
  const day="2026-12-14";
  sql.prepare("INSERT INTO ht_route_quota VALUES (?,?,?)").run(claire.owner,day,500);
  await assert.rejects(checkRouteQuota(db,claire.owner,Date.parse("2026-12-14T12:00:00Z")),e=>e.status===429);
});
