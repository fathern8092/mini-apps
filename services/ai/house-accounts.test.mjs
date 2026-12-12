import assert from "node:assert/strict";
import {DatabaseSync} from "node:sqlite";
import test from "node:test";
import worker from "./worker.mjs";
import {ensureAccounts,applyCommand,state} from "./tasks/house-account-store.mjs";
import {base64url} from "./tasks/house-accounts.mjs";
import {deliverPush,validEndpoint} from "./tasks/house-push.mjs";

function database(t){
  const sql=new DatabaseSync(":memory:"); t.after(()=>sql.close());
  sql.exec("PRAGMA foreign_keys=ON; CREATE TABLE house_listings(id TEXT PRIMARY KEY,payload TEXT);");
  for(const id of ["a","b","c"])sql.prepare("INSERT INTO house_listings VALUES (?,?)").run(id,JSON.stringify({id,address:id+" Avenue",price:950000}));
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
  assert.equal((await act(B,"a","like")).matched,true);
  for(const who of [A,B])assert.deepEqual((await state(db,who)).shared.map(r=>r.kind),["match"]);
  assert.equal(sql.prepare("SELECT count(*) n FROM ht_alerts WHERE kind='match'").get().n,1);
  await act(B,"a","remove");
  await act(B,"a","dismiss",1001,{starId:cmd.id});
  assert.deepEqual((await state(db,B)).shared,[]);
  assert.equal((await state(db,A)).decisions[0].starred,true);
  await act(A,"a","unstar");await act(A,"a","remove");
  await assert.rejects(act(A,"b","super-like",2000),e=>e.status===409);
  await act(A,"b","super-like",1000+86400000);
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
  assert.equal((await account("login",await credentials("outsider@example.test"))).status,403);
  for(const claim of [{aud:"other"},{exp:1},{email_verified:false},{nonce:"no"}])
    assert.equal((await account("login",await credentials("a@example.test",claim))).status,401);
  const proof=await credentials("a@example.test"),a=await (await account("login",proof)).json();
  assert.ok(a.token);assert.equal((await account("login",proof)).status,401);
  const b=await (await account("login",await credentials("b@example.test"))).json();
  assert.ok(b.token);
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
  assert.equal((await account("logout",{},b)).status,200);
  assert.equal((await account("state",null,b)).status,401);
});
