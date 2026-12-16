import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import { DatabaseSync } from "node:sqlite";
import test from "node:test";
import worker from "./worker.mjs";
import { syncMonitor } from "./tasks/house-monitor.mjs";
import { readCatalogue } from "./tasks/house-catalogue.mjs";

const monitorInput = JSON.parse(readFileSync(new URL("../../house-tinder/apify-monitor-input.json", import.meta.url)));
const day = 86400000;
const key = id => "www.rightmove.co.uk:" + id;
const home = (id, patch={}) => ({
  id:String(id), url:"https://www.rightmove.co.uk/properties/"+id,
  address:id+" Example Street, Woking", channel:"sale", price:1000000, status:"available", changeType:"new",
  images:["https://media.rightmove.co.uk/front.jpg"], ...patch
});

// Run production SQL against SQLite, including the rollback behaviour of D1 batches.
function storage(t) {
  const sql = new DatabaseSync(":memory:");
  t.after(()=>sql.close());
  sql.exec("CREATE TABLE house_monitor (singleton INTEGER PRIMARY KEY CHECK (singleton=1), task TEXT NOT NULL)");
  sql.exec("INSERT INTO house_monitor VALUES (1,'exampletask')");
  const db = {
    prepare(query) {
      return {
        query, args:[],
        bind(...args) { return {...this,args}; },
        async first(col) {
          const row=sql.prepare(query).get(...this.args);
          return (col ? row?.[col] : row) ?? null;
        },
        async run() { return {success:true,meta:sql.prepare(query).run(...this.args)}; },
        async all() { return {success:true,results:sql.prepare(query).all(...this.args)}; }
      };
    },
    async batch(statements) {
      sql.exec("BEGIN");
      try {
        const result=statements.map(s=>({success:true,results:sql.prepare(s.query).all(...s.args)}));
        sql.exec("COMMIT");
        return result;
      } catch(error) {
        sql.exec("ROLLBACK");
        throw error;
      }
    }
  };
  return {sql,db};
}

function fixture(t) {
  t.mock.timers.enable({apis:["Date"],now:Date.parse("2026-12-11T07:10:00Z")});
  const {sql,db}=storage(t);
  const env={HOUSE_DB:db,SCAN_TOKEN:"fixture-private-house-access-code",APIFY_API_TOKEN:"fixture-private-apify-token"};
  const runs=[], pages=[], unexpected=[];
  // No integration test can touch a live provider, including the catalogue read itself.
  t.mock.method(globalThis,"fetch",async()=>{unexpected.push("global fetch");return new Response(null,{status:503});});
  t.after(()=>assert.deepEqual(unexpected,[]));

  function add(rows,{full=false,unchanged=0,status="SUCCEEDED",days=1}={}) {
    if(runs.length)t.mock.timers.tick(days*day);
    const number=runs.length+1;
    const finishedAt=new Date(Date.now()-60000).toISOString();
    const run={id:"run"+number,actId:"n4naRluZssknRCX3u",status,finishedAt,
      defaultKeyValueStoreId:"store"+number,defaultDatasetId:"dataset"+number};
    const changeCounts={new:0,removed:0,price_reduced:0,price_increased:0,status_changed:0,unchanged};
    for(const row of rows)changeCounts[row.changeType]++;
    const listingsScanned=rows.length-changeCounts.removed+unchanged;
    const rowsEmitted=rows.length;
    const search={input:"Woking",channel:"sale",location:"Woking, Surrey",locationIdentifier:"REGION^1474",
      status:"ok",reason:null,detail:null,resultCount:listingsScanned,listingsScanned,rowsEmitted,
      pages:Math.ceil(listingsScanned/24),bands:1,complete:true,truncated:null,baseline:full&&!runs.length,
      changeCounts,removalsVerified:rows.filter(r=>r.removalVerified).length};
    const output={scrapedAt:finishedAt,searchesRequested:1,searchesCompleted:1,searchesPartial:0,
      searchesFailed:0,searchesSkipped:[],listingsScanned,rowsEmitted,changeCounts,searches:[search]};
    const item={run,input:{...monitorInput,onlyChanges:!full},output,search,rows};
    runs.unshift(item);
    return item;
  }

  // Permit authenticated reads of this single task and its own stores only.
  async function fetcher(raw,options={}) {
    const url=new URL(raw), p=url.pathname, query=url.searchParams;
    if(url.origin!=="https://api.apify.com"||options.method!=="GET"||query.has("token")||url.href.includes("fixture-private")||
       new Headers(options.headers).get("Authorization")!=="Bearer "+env.APIFY_API_TOKEN)
      unexpected.push("incorrect request scope or credentials");
    if(p==="/v2/actor-tasks/exampletask/runs") {
      if(query.has("status")||query.get("desc")!=="1"||!(Number(query.get("limit"))>0))
        unexpected.push("must check most recent run including failures");
      return Response.json({data:{items:runs.slice(0,Number(query.get("limit"))).map(r=>r.run)}});
    }
    for(const item of runs) {
      const {run,input,output,rows}=item;
      const store="/v2/key-value-stores/"+run.defaultKeyValueStoreId+"/records/";
      if(p===store+"INPUT")return Response.json(input);
      if(p===store+"OUTPUT")return item.denied ? new Response("fixture-private-diagnostic",{status:403}) : Response.json(output);
      if(p==="/v2/datasets/"+run.defaultDatasetId+"/items") {
        const offset=Number(query.get("offset")),limit=Number(query.get("limit"));
        if(!Number.isSafeInteger(offset)||offset<0||!Number.isSafeInteger(limit)||limit<1)
          unexpected.push("unbounded or invalid dataset page");
        const fields=query.get("fields")?.split(",");
        const page=rows.slice(offset,offset+limit);
        pages.push({id:run.id,offset,limit,count:page.length});
        return Response.json(fields ? page.map(r=>Object.fromEntries(fields.filter(k=>k in r).map(k=>[k,r[k]]))) : page);
      }
    }
    unexpected.push(p);
    return new Response(null,{status:404});
  }

  async function read(since="",{previous=false,previousSince,method="GET",token=env.SCAN_TOKEN,origin="https://fathern8092.github.io"}={}) {
    const url=new URL("https://worker.example/house-tinder/catalogue");
    if(since)url.searchParams.set("since",since);
    if(previous)url.searchParams.set("previous","1");
    if(previousSince)url.searchParams.set("previousSince",previousSince);
    const response=await worker.fetch(new Request(url,{method,headers:{Origin:origin,Authorization:"Bearer "+token}}),env);
    assert.equal(response.headers.get("cache-control"),"no-store");
    const body=await response.json();
    assert.doesNotMatch(JSON.stringify(body),/fixture-private|exampletask/);
    return {status:response.status,body};
  }
  return {add,pages,read,sql,env,sync:()=>syncMonitor(env,fetcher),snapshot:()=>readCatalogue(db)};
}

async function blocked(f, since) {
  const {body,status}=await f.read(since);
  assert.notEqual(body.unchanged,true);
  assert.notEqual(body.code,"monitor_pending");
  assert.ok(status===503 || (status===200 && body.warning),JSON.stringify({status,warning:body.warning}));
}

test("catalogue GET uses the private Mini Apps connection, with no provider calls before a baseline",async t=>{
  const f=fixture(t);
  assert.equal((await f.read("",{token:"wrong"})).status,401);
  assert.equal((await f.read("",{origin:"https://example.org"})).status,403);
  assert.equal((await f.read("",{method:"POST"})).status,405);
  const pending=await f.read();
  assert.equal(pending.status,503);
  assert.equal(pending.body.code,"monitor_pending");
});

test("multi-page full search, replay and unchanged day preserve every home without duplicate price events",async t=>{
  const f=fixture(t), size=1206;
  const rows=Array.from({length:size},(_,i)=>home(i+1));
  rows[0].images=Array.from({length:49},(_,i)=>"https://media.rightmove.co.uk/view-"+i+".jpg");
  const first=f.add(rows,{full:true});
  assert.equal(await f.sync(),true);
  const {status,body}=await f.read();
  assert.equal(status,200);
  assert.equal(body.listings.length,size);
  assert.equal(new Set(body.listings.map(row=>row.id)).size,size);
  assert.equal(body.rawCount,size);
  assert.equal(body.complete,true);
  assert.equal(body.capped,false);
  assert.equal(body.limit,null);
  assert.equal(body.source,"monitor");
  assert.equal(body.baselineAt,first.run.finishedAt);
  assert.deepEqual(body.search,{radiusMiles:5,minPrice:850000,maxPrice:1300000});
  assert.deepEqual(body.listings.find(h=>h.id===key(1)).images,rows[0].images);
  assert.ok(f.pages.some(p=>p.offset>0 && p.count>0));
  assert.ok(f.pages.some(p=>p.count+1===p.limit && p.offset+p.count===size));
  assert.deepEqual((await f.read(body.updatedAt)).body,{source:"monitor",updatedAt:body.updatedAt,unchanged:true});
  const previousPages=f.pages.length;
  assert.equal(await f.sync(),true);
  assert.equal(f.pages.length,previousPages);
  const daily=f.add([],{unchanged:size});
  assert.equal(await f.sync(),true);
  const next=(await f.read(body.updatedAt)).body;
  assert.ok(f.pages.some(p=>p.id===daily.run.id && p.count===0 && p.limit===1));
  assert.equal(next.updatedAt,daily.run.finishedAt);
  assert.equal(next.baselineAt,first.run.finishedAt);
  assert.equal(next.lastRunChanges,0);
  assert.deepEqual(next.listings,body.listings);
  assert.equal(f.sql.prepare("SELECT count(*) AS n FROM house_prices").get().n,size);
  t.mock.timers.tick(36*3600000);
  assert.notEqual((await f.read(next.updatedAt)).body.unchanged,true);
});

test("a change-only dataset merges price cuts, sales, verified removals and new homes by stable ID",async t=>{
  const f=fixture(t);
  f.add([home(1),home(2),home(3),home(4)],{full:true});
  assert.equal(await f.sync(),true);
  const change=f.add([home(1,{changeType:"price_reduced",previousPrice:1000000,price:955000}),
    home(2,{changeType:"status_changed",status:"sold_stc"}),
    {id:"3",changeType:"removed",removalVerified:true},home(5)],{unchanged:1});
  assert.equal(await f.sync(),true);
  const {body}=await f.read();
  assert.equal(body.rawCount,4);
  assert.deepEqual(body.listings.map(h=>h.id).sort(),[key(1),key(4),key(5)]);
  assert.deepEqual(Object.fromEntries(body.unavailable.map(r=>[r.id,r.status])),{[key(2)]:"sold_stc",[key(3)]:"off_market"});
  const reduced=body.listings.find(h=>h.id===key(1));
  assert.equal(reduced.price,955000);
  assert.equal(reduced.previousPrice,1000000);
  assert.equal(reduced.priceChange,-45000);
  assert.equal(reduced.priceChangedAt,change.run.finishedAt);
  assert.equal(reduced.lastReducedDate,undefined);
  assert.equal(reduced.firstListedDate,null);
  assert.equal(body.listings.find(h=>h.id===key(5)).previousPrice,undefined);
});

test("the monitor keeps the earliest date and latest confirmed reduction through inactive and relisted runs",async t=>{
  const f=fixture(t);
  const check=async (day,minimum,reduced,active=true)=>{
    assert.equal(await f.sync(),true);
    const {body,status}=await f.read();
    assert.equal(status,200);
    const row=f.sql.prepare(`SELECT listed_day,is_minimum,reduced_day,sort_day,payload
      FROM house_listings JOIN house_listing_dates USING(id) WHERE id=?`).get(key(1));
    assert.deepEqual([row.listed_day,row.is_minimum,row.reduced_day,row.sort_day],[day,Number(minimum),reduced,day]);
    if (!active) {
      assert.equal(row.payload,null);
      assert.deepEqual(body.listings,[]);
      assert.deepEqual(body.unavailable,[{id:key(1),status:"under_offer"}]);
      return;
    }
    const h=body.listings[0];
    assert.deepEqual(JSON.parse(row.payload),h);
    assert.equal(h.firstListedDate,day);
    assert.equal(h.listingDateIsMinimum,minimum || undefined);
    assert.equal(h.lastReducedDate,reduced);
  };
  // The fixture projects only fields requested from the dataset.
  f.add([home(1,{firstVisibleDate:"2026-12-11T01:00:00Z",listingUpdateReason:"price_reduced",
    listingUpdateDate:"2026-07-21T15:45:00.000Z",addedOrReduced:"Reduced yesterday"})],{full:true});
  await check("2026-07-21",true,"2026-07-21");
  f.add([home(1,{changeType:"status_changed",status:"under_offer"})]);
  await check("2026-07-21",true,"2026-07-21",false);
  // An inactive home can receive new information without changing status.
  f.add([home(1,{changeType:"unchanged",status:"under_offer",listingUpdateReason:"size_change",
    listingUpdateDate:"2026-04-15"})],{full:true});
  await check("2026-04-15",true,"2026-07-21",false);
  f.add([home(1,{changeType:"unchanged",status:"under_offer",addedOrReduced:"Reduced on 12/12/2026"})],{full:true});
  await check("2026-04-15",true,"2026-12-12",false);
  f.add([home(1,{firstVisibleDate:"2026-12-15",addedOrReduced:"Reduced on 20/07/2026"})]);
  await check("2026-04-15",true,"2026-12-12");
  f.add([home(1,{changeType:"unchanged",addedOrReduced:"Added on 09/01/2026"})],{full:true});
  await check("2026-01-09",false,"2026-12-12");
  f.add([home(1,{changeType:"unchanged"})],{full:true});
  await check("2026-01-09",false,"2026-12-12");
});

test("a failed latest task blocks conditional reads until a weekly full reconciliation repairs coverage",async t=>{
  const f=fixture(t);
  f.add([home(1),home(2)],{full:true});
  assert.equal(await f.sync(),true);
  const previous=await f.snapshot();
  f.add([],{status:"FAILED"});
  assert.equal(await f.sync(),false);
  assert.deepEqual(await f.snapshot(),previous);
  await blocked(f,previous.updatedAt);
  // A later success cannot bridge the gap left by the failed task.
  f.add([],{unchanged:2});
  assert.equal(await f.sync(),false);
  assert.deepEqual(await f.snapshot(),previous);
  await blocked(f,previous.updatedAt);
  const full=f.add([home(2,{changeType:"unchanged"}),home(3)],{full:true,days:5});
  assert.equal(await f.sync(),true);
  const {body}=await f.read(previous.updatedAt);
  assert.equal(body.baselineAt,full.run.finishedAt);
  assert.ok(!body.warning);
  assert.deepEqual(body.listings.map(h=>h.id).sort(),[key(2),key(3)]);
  assert.ok(!body.unavailable.some(h=>h.id===key(1)&&h.status==="sold"));
});

test("incomplete, mismatched or inaccessible task output cannot replace a verified catalogue",async t=>{
  const f=fixture(t);
  f.add([home(1),home(2)],{full:true});
  assert.equal(await f.sync(),true);
  const previous=await f.snapshot();
  for(const [reason,corrupt] of [
    ["partial search",x=>{x.output.searchesPartial=1;x.search.complete=false;}],
    ["truncation",x=>{x.search.truncated="maxResults";}],
    ["different search",x=>{x.input.minPrice=900000;}],
    ["hidden bedroom filter",x=>{x.input.minBedrooms=4;}],
    ["capped search",x=>{x.input.maxResults=500;}],
    ["different store",x=>{x.input.snapshotStoreName="other";}],
    ["different actor",x=>{x.run.actId="other";}],
    ["different region",x=>{x.search.locationIdentifier="REGION^1";}],
    ["short dataset",x=>x.rows.pop()],
    ["unexpected extra row",x=>x.rows.push(home(3))],
    ["conflicting IDs",x=>{x.rows[1]=x.rows[0];}],
    ["denied read permission",x=>{x.denied=true;}]
  ]){
    const fresh=f.add([home(1),home(2)],{full:true});
    corrupt(fresh);
    assert.equal(await f.sync(),false,reason);
    assert.deepEqual(await f.snapshot(),previous,reason);
    await blocked(f,previous.updatedAt);
  }
  const report=f.sql.prepare("SELECT stage FROM house_sync WHERE singleton=1").get();
  assert.equal(report.stage,"coverage_access");
});

test("a failed database write leaves the cursor, gallery and price history recoverable",async t=>{
  const f=fixture(t);
  f.add([home(1)],{full:true});
  assert.equal(await f.sync(),true);
  const previous=await f.snapshot();
  f.sql.exec("CREATE TRIGGER fail_save BEFORE INSERT ON house_prices BEGIN SELECT RAISE(ABORT,'fixture-private-write'); END");
  f.add([home(1,{price:1050000,changeType:"price_increased"})]);
  assert.equal(await f.sync(),false);
  assert.deepEqual(await f.snapshot(),previous);
  await blocked(f,previous.updatedAt);
  f.sql.exec("DROP TRIGGER fail_save");
  assert.equal(await f.sync(),true);
  assert.equal((await f.read()).body.listings[0].priceChange,50000);
});

test("a first delta needs a baseline and an unverified removal or omitted addition blocks the import",async t=>{
  const f=fixture(t);
  f.add([home(1)],{unchanged:1});
  assert.equal(await f.sync(),false);
  assert.equal(await f.snapshot(),null);
  f.add([home(1),home(2)],{full:true});
  assert.equal(await f.sync(),true);
  const previous=await f.snapshot();
  const missing=f.add([],{unchanged:3});
  assert.equal(await f.sync(),false);
  assert.deepEqual(await f.snapshot(),previous);
  assert.equal(f.sql.prepare("SELECT stage FROM house_sync").get().stage,"shortfall");
  missing.search.listingsScanned=missing.search.resultCount=missing.output.listingsScanned=1;
  missing.search.changeCounts.unchanged=1;
  const bad=f.add([{id:"1",changeType:"removed",removalVerified:false}],{unchanged:1});
  bad.search.removalsVerified=1;
  // A count discrepancy alone retains both houses. Reject a subsequent
  // explicit removal if its actual row contradicts the report.
  assert.equal(await f.sync(),false);
  const retained=await f.snapshot();
  assert.deepEqual(retained.listings,previous.listings);
  assert.equal(retained.updatedAt,missing.run.finishedAt);
  assert.equal(retained.reconciliation.verifiedAt,previous.updatedAt);
  await blocked(f,previous.updatedAt);
});

test("replay after a missed sync stops at the damaged page and resumes at the last committed run",async t=>{
  const f=fixture(t);
  f.add([home(1),home(2)],{full:true});
  assert.equal(await f.sync(),true);
  const good=f.add([home(1,{price:950000,changeType:"price_reduced"})],{unchanged:1});
  const failed=f.add([home(3)],{unchanged:2});
  const row=failed.rows.pop();
  assert.equal(await f.sync(),false);
  const partial=await f.snapshot();
  assert.equal(partial.updatedAt,good.run.finishedAt);
  assert.equal(partial.listings.length,2);
  await blocked(f,partial.updatedAt);
  failed.rows.push(row);
  assert.equal(await f.sync(),true);
  const {body}=await f.read(partial.updatedAt);
  assert.equal(body.updatedAt,failed.run.finishedAt);
  assert.equal(body.listings.length,3);
  assert.equal(body.listings.find(h=>h.id===key(1)).priceChange,-50000);
  assert.equal(f.pages.filter(p=>p.id===good.run.id).length,1);
  assert.equal(f.pages.filter(p=>p.id===failed.run.id).length,2);
  assert.equal(f.sql.prepare("SELECT count(*) AS n FROM house_prices").get().n,4);
});

test("returned sold, withdrawn and out-of-range listings count towards coverage without showing in Discover",async t=>{
  const f=fixture(t);
  f.add([home(1),home(2),home(3),home(4)],{full:true});
  assert.equal(await f.sync(),true);
  const changed=[home(1,{changeType:"status_changed",status:"sold"}),
    home(2,{changeType:"status_changed",status:"withdrawn"}),
    home(3,{changeType:"price_reduced",price:800000})];
  f.add(changed,{unchanged:1});
  assert.equal(await f.sync(),true);
  for(const full of [false,true]){
    if(full){
      f.add([...changed,home(4,{changeType:"unchanged"})],{full:true});
      assert.equal(await f.sync(),true);
    }
    const {status,body}=await f.read();
    assert.equal(status,200);
    assert.equal(body.rawCount,4);
    assert.deepEqual(body.listings.map(h=>h.id),[key(4)]);
    assert.deepEqual(Object.fromEntries(body.unavailable.map(r=>[r.id,r.status])),{[key(1)]:"sold",[key(2)]:"withdrawn"});
    assert.ok(body.unavailable.every(r=>!("inSearch" in r)));
  }
  f.add([{id:"3",changeType:"removed",removalVerified:true}],{unchanged:3});
  assert.equal(await f.sync(),true);
  assert.equal((await f.read()).body.rawCount,3);
});

test("feed health only reports an allowlisted stage and rounded age",async t=>{
  const f=fixture(t);
  f.add([home(1)],{full:true});
  assert.ok(await f.sync());
  const check=async()=>(await worker.fetch(new Request("https://worker.example/health?feed"),f.env)).json();
  assert.deepEqual(await check(),{stage:"ok",ageHours:0});
  f.sql.exec("UPDATE house_sync SET stage='private'");
  assert.deepEqual(await check(),{stage:"unknown",ageHours:0});
});

test("the authenticated fallback keeps a verified deck through a damaged update for at most a week",async t=>{
  const f=fixture(t);
  f.add([home(1),home(2)],{full:true});
  assert.ok(await f.sync());
  const {updatedAt}=await f.snapshot();
  const broken=f.add([home(3)],{unchanged:0,days:2});
  broken.rows[0].changeType="status_changed";
  assert.equal(await f.sync(),false);
  assert.equal(f.sql.prepare("SELECT stage FROM house_sync").get().stage,"changes");
  assert.equal((await f.read()).body.lastCompleteAt,updatedAt);
  assert.equal((await f.read("",{previous:true,token:"wrong"})).status,401);
  const previous=()=>worker.fetch(new Request("https://worker.example/house-tinder/catalogue?previous=1",
    {headers:{Authorization:"Bearer "+f.env.SCAN_TOKEN}}),f.env);
  const body=await (await previous()).json();
  assert.equal(body.previousFeed,true);
  assert.equal(body.updatedAt,updatedAt);
  assert.equal(body.listings.length,2);
  assert.ok(!body.listings.some(p=>p.id===key(3)));
  t.mock.timers.tick(5*day);
  assert.equal((await previous()).status,503);
  assert.equal((await f.read()).body.lastCompleteAt,undefined);
  f.add([home(4)],{full:true});
  assert.ok(await f.sync());
  assert.equal((await (await previous()).json()).previousFeed,undefined);
});

test("replay keeps uncertain exits, applies daily facts once and waits for a full inventory to clear the warning",async t=>{
  const f=fixture(t);
  const base=f.add([home(1),home(2),home(3),home(4)],{full:true});
  assert.ok(await f.sync());
  // One disappearance has no verified removal row. We cannot tell which
  // of the two unchanged IDs is still in the results.
  f.add([home(1,{changeType:"price_reduced",price:900000}),home(5),
    {id:"2",changeType:"removed",removalVerified:true}],{unchanged:1});
  const latest=f.add([home(5,{changeType:"status_changed",status:"sold_stc"}),home(6)],{unchanged:2});
  assert.ok(await f.sync());
  const pages=f.pages.length;
  assert.ok(await f.sync());
  assert.equal(f.pages.length,pages);
  const normal=await f.read(latest.run.finishedAt);
  assert.equal(normal.status,503);
  assert.equal(normal.body.lastCompleteAt,base.run.finishedAt);
  const {body}=await f.read(latest.run.finishedAt,{previous:true});
  assert.equal(body.updatedAt,latest.run.finishedAt);
  assert.equal(body.previousFeed,true);
  assert.equal(body.complete,false);
  assert.deepEqual(body.reconciliation,{verifiedAt:base.run.finishedAt,reported:4,entered:1,exited:0});
  assert.equal(body.rawCount,5);
  const ack=await f.read("",{previous:true,previousSince:body.updatedAt});
  assert.deepEqual(ack.body,{unchanged:true,source:"monitor",previousFeed:true,updatedAt:body.updatedAt});
  assert.deepEqual(body.listings.map(p=>p.id).sort(),[1,3,4,6].map(key));
  assert.equal(body.listings.find(p=>p.id===key(1)).priceChange,-100000);
  assert.deepEqual(Object.fromEntries(body.unavailable.map(r=>[r.id,r.status])),{[key(2)]:"off_market",[key(5)]:"sold_stc"});
  assert.equal(f.sql.prepare("SELECT count(*) n FROM house_prices").get().n,7);
  const health=async()=>(await worker.fetch(new Request("https://worker.example/health?feed"),f.env)).json();
  assert.deepEqual(await health(),{stage:"reconciling",ageHours:0,verifiedAgeHours:48,gap:1,entered:1,exited:0});
  f.add([],{unchanged:5});
  assert.ok(await f.sync());
  assert.equal((await health()).gap,0);
  assert.equal((await f.snapshot()).reconciliation.verifiedAt,base.run.finishedAt);
  t.mock.timers.tick(4*day);
  assert.equal((await f.read("",{previous:true,previousSince:(await f.snapshot()).updatedAt})).status,503);
  f.add([home(1,{price:900000}),home(3),home(6)],{full:true});
  assert.ok(await f.sync());
  const fresh=(await f.read("",{previous:true})).body;
  assert.equal(fresh.reconciliation,undefined);
  assert.equal(fresh.previousFeed,undefined);
  assert.equal(fresh.complete,true);
  assert.deepEqual(fresh.listings.map(p=>p.id).sort(),[1,3,6].map(key));
  assert.ok(!fresh.unavailable.some(r=>r.id===key(4)));
  assert.deepEqual(await health(),{stage:"ok",ageHours:0});
});
