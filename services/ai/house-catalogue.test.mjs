import assert from "node:assert/strict";
import { DatabaseSync } from "node:sqlite";
import test from "node:test";
import { applyCatalogue, catalogueCursor, ensureCatalogue, readCatalogue } from "./tasks/house-catalogue.mjs";

// Execute the actual production SQL in SQLite, including D1 batch rollback.
async function storage(t) {
  const sql = new DatabaseSync(":memory:");
  t.after(() => sql.close());
  const db = {
    batches: [],
    prepare(query) {
      assert.ok(Buffer.byteLength(query) < 100000);
      const statement = {
        query, args: [],
        bind(...args) {
          assert.ok(args.length <= 100);
          for (const value of args) if (typeof value === "string") assert.ok(Buffer.byteLength(value) < 2000000);
          return { ...statement, args };
        },
        async all() { return {results:sql.prepare(query).all(...this.args)}; },
        async first() { return sql.prepare(query).get(...this.args) ?? null; }
      };
      return statement;
    },
    async batch(statements) {
      this.batches.push(statements.length);
      sql.exec("BEGIN");
      try {
        const result = statements.map(s => ({results:sql.prepare(s.query).all(...s.args)}));
        sql.exec("COMMIT");
        return result;
      } catch (error) {
        sql.exec("ROLLBACK");
        throw error;
      }
    }
  };
  await ensureCatalogue(db);
  return {db, sql};
}

const at = n => new Date(Date.UTC(2026,11,n,7,0,0)).toISOString();
const home = (id,price=1000000) => ({
  id:String(id), price, url:"https://example.com/house/"+id, address:id+" Example Lane",
  firstListedDate:"2026-11-01", images:["https://example.com/photo"], floorplans:[]
});
const off = (id,status="sold_stc") => ({id:String(id), status});
const snapshot = (n,full,listings=[],unavailable=[],extra={}) => ({
  runId:"run"+n, updatedAt:at(n), full, listings, unavailable,
  rawCount:listings.length+unavailable.length, ...extra
});

test("full baseline and changed rows form a complete catalogue ordered by first listed date",async t=>{
  const {db}=await storage(t);
  await ensureCatalogue(db);
  assert.equal(await catalogueCursor(db),null);
  assert.equal(await readCatalogue(db),null);
  await assert.rejects(applyCatalogue(db,snapshot(1,false,[home(1)])),/complete first search/);
  const first=await applyCatalogue(db,snapshot(1,true,[home(1),home(2)],[off(3),off(4)],{total:4}));
  assert.deepEqual(await catalogueCursor(db),first);
  assert.equal(first.activeCount,2);
  const latest={...home(5),firstListedDate:"2026-12-02"};
  const next=await applyCatalogue(db,snapshot(2,false,[latest,home(3)],[off(1,"under_offer")],{total:5}));
  assert.equal(next.lastRunChanges,3);
  const deck=await readCatalogue(db);
  assert.deepEqual(deck.listings.map(h=>h.id),["5","3","2"]);
  assert.deepEqual(deck.unavailable.map(h=>h.id).sort(),["1","4"]);
  assert.equal(deck.rawCount,5);
  assert.equal(deck.updatedAt,at(2));
  assert.equal(deck.baselineAt,at(1));
  assert.equal(deck.listings[0].priceChange,undefined);
});

test("verified closures persist across snapshots, absence alone never marks a sale, active relist clears status",async t=>{
  const {db}=await storage(t);
  await applyCatalogue(db,snapshot(1,true,[home(1),home(2),home(3)],[off(4)]));
  await applyCatalogue(db,snapshot(2,false,[],[off(2,"missing"),off(3,"off_market")],{total:2}));
  let current=await readCatalogue(db);
  assert.deepEqual(current.listings.map(p=>p.id),["1"]);
  assert.deepEqual(current.unavailable.map(p=>p.status).sort(),["off_market","sold_stc"]);
  await applyCatalogue(db,snapshot(3,true,[home(5)],[],{total:1}));
  current=await readCatalogue(db);
  assert.equal(current.baselineAt,at(3));
  assert.deepEqual(current.listings.map(p=>p.id),["5"]);
  assert.deepEqual(current.unavailable.map(p=>p.id).sort(),["3","4"]);
  await applyCatalogue(db,snapshot(4,false,[home(1),home(2),home(3),home(4)]));
  current=await readCatalogue(db);
  assert.equal(current.listings.length,5);
  assert.deepEqual(current.unavailable,[]);
  assert.equal(current.rawCount,5);
});

test("price reductions, unchanged weeks and repricing a relisted property retain exact price history",async t=>{
  const {db,sql}=await storage(t);
  await applyCatalogue(db,snapshot(1,true,[home(1)]));
  const changedAt="2026-12-02T03:45:00.000Z";
  await applyCatalogue(db,snapshot(2,false,[{...home(1,900000),previousPrice:1000000,priceChangedAt:changedAt}]));
  let deck=await readCatalogue(db);
  assert.equal(deck.listings[0].priceChangedAt,changedAt);
  assert.equal(deck.listings[0].previousPrice,1000000);
  assert.equal(deck.listings[0].priceChange,-100000);
  // Same price and refreshed photos must keep the original cut date.
  await applyCatalogue(db,snapshot(3,true,[{...home(1,900000),previousPrice:900000,priceChange:0,images:["https://example.com/new"]}]));
  let listing=(await readCatalogue(db)).listings[0];
  assert.equal(listing.priceChangedAt,changedAt);
  assert.equal(listing.previousPrice,1000000);
  assert.equal(listing.priceChange,-100000);
  assert.match(listing.images[0],/new/);
  await applyCatalogue(db,snapshot(4,false,[],[off(1,"under_offer")]));
  await applyCatalogue(db,snapshot(5,false,[home(1,950000)]));
  listing=(await readCatalogue(db)).listings[0];
  assert.equal(listing.previousPrice,900000);
  assert.equal(listing.priceChange,50000);
  assert.equal(listing.priceChangedAt,at(5));
  const history=sql.prepare("SELECT price, previous_price FROM house_prices WHERE id='1' ORDER BY observed_at").all();
  assert.deepEqual(history.map(x=>[x.price,x.previous_price]),[[1000000,null],[900000,1000000],[950000,900000]]);
});

test("empty deltas and unchanged full scans advance the timestamp without replacing listing or price rows",async t=>{
  const {db,sql}=await storage(t);
  const first=snapshot(1,true,[home(1)],[off(2)]);
  await applyCatalogue(db,first);
  const changes=()=>sql.prepare("SELECT total_changes() AS n").get().n;
  let before=changes();
  const checked=await applyCatalogue(db,snapshot(2,false,[],[],{total:2}));
  assert.equal(checked.rawCount,2);
  assert.equal(checked.lastRunChanges,0);
  assert.equal(checked.updatedAt,at(2));
  assert.equal(changes()-before,1);
  before=changes();
  await applyCatalogue(db,snapshot(3,true,[home(1)],[off(2)]));
  assert.equal(changes()-before,1);
  assert.equal((await readCatalogue(db)).lastRunChanges,0);
  before=changes();
  const same=await applyCatalogue(db,snapshot(3,true,[home(3)]));
  const late=await applyCatalogue(db,first);
  assert.equal(changes(),before);
  assert.deepEqual(same,late);
  assert.equal((await readCatalogue(db)).listings[0].id,"1");
});

test("legacy sort days and actual earlier observations prevent false new dates",async t=>{
  const {db,sql}=await storage(t);
  const undated = id => ({...home(id),firstListedDate:null});
  await applyCatalogue(db,snapshot(1,true,[home(1),undated(2),undated(3),undated(4),undated(5)]));
  // Simulate an old installation with sort_day and price history only.
  sql.exec("DELETE FROM house_listing_dates");
  sql.exec("UPDATE house_prices SET observed_at='2026-02-30T01:00:00Z' WHERE id='4'");
  await applyCatalogue(db,snapshot(2,false,[undated(1),undated(2),undated(3),undated(4),undated(5)]));
  const deck=await readCatalogue(db);
  assert.equal(deck.listings[0].firstListedDate,"2026-11-01");
  for(const h of deck.listings.slice(1)) assert.equal(h.firstListedDate,null);
  const restored = (id,day) => ({...home(id),firstListedDate:day});
  await applyCatalogue(db,snapshot(3,true,[restored(1,"2026-12-03"),restored(2,"2026-12-03"),
    restored(3,"2026-12-01"),restored(4,"2026-12-03"),
    {...restored(5,"2026-02-30"),lastReducedDate:"2026-12-04",listingDateIsMinimum:true}]));
  const after=await readCatalogue(db);
  const fields = h => [h.id,h.firstListedDate,h.listingDateIsMinimum,h.lastReducedDate];
  assert.deepEqual(after.listings.map(fields),[
    ["4","2026-12-03",undefined,undefined],
    ["3","2026-12-01",undefined,undefined],
    ["2","2026-12-01",true,undefined],
    ["1","2026-11-01",undefined,undefined],
    ["5",null,undefined,undefined],
  ]);
  assert.equal(sql.prepare("SELECT count(*) n FROM house_listing_dates").get().n,4);
  assert.equal(sql.prepare("SELECT sort_day FROM house_listings WHERE id='5'").get().sort_day,"");
});

test("date writes share the listing and price transaction and only change with new evidence",async t=>{
  const {db,sql}=await storage(t);
  const listing={...home(1),listingDateIsMinimum:true,lastReducedDate:"2026-11-01"};
  await applyCatalogue(db,snapshot(1,true,[listing]));
  const before=await readCatalogue(db);
  const changes=()=>sql.prepare("SELECT total_changes() n").get().n;
  const start=changes();
  await applyCatalogue(db,snapshot(2,true,[{...home(1),firstListedDate:"2026-12-02"}]));
  assert.equal(changes()-start,1);
  sql.exec("CREATE TRIGGER fail_date BEFORE INSERT ON house_listing_dates BEGIN SELECT RAISE(ABORT,'date failure'); END");
  const update=snapshot(3,false,[{...home(1,900000),firstListedDate:"2026-09-12",lastReducedDate:"2026-12-02"}]);
  await assert.rejects(applyCatalogue(db,update),/date failure/);
  assert.deepEqual((await readCatalogue(db)).listings,before.listings);
  assert.equal((await catalogueCursor(db)).runId,"run2");
  assert.equal(sql.prepare("SELECT count(*) n FROM house_prices").get().n,1);
  sql.exec("DROP TRIGGER fail_date");
  await applyCatalogue(db,update);
  const [h]=(await readCatalogue(db)).listings;
  assert.equal(h.firstListedDate,"2026-09-12");
  assert.equal(h.listingDateIsMinimum,undefined);
  assert.equal(h.lastReducedDate,"2026-12-02");
  assert.equal(h.priceChangedAt,at(3));
});

test("partial, corrupt, duplicate and disconnected updates leave the preceding catalogue intact",async t=>{
  const {db,sql}=await storage(t);
  await applyCatalogue(db,snapshot(1,true,[home(1),home(2)]));
  const prior=await readCatalogue(db);
  const base=snapshot(2,true,[home(3)]);
  for(const patch of [
    {total:2}, {total:0}, {total:-1}, {rawCount:2}, {truncated:true}, {complete:false}, {capped:true},
    {full:false,previousRunId:"wrong"}, {runId:""}, {updatedAt:"invalid"},
    {listings:[] ,rawCount:0}, {listings:[home(3),home(3)],rawCount:2},
    {unavailable:[off(3)],rawCount:2}, {unavailable:[off(4,"unknown")],rawCount:2},
    {listings:[home(3,-1)]}, {listings:[{...home(3),address:" "}]}, {listings:[{...home(3),description:"a".repeat(410000)}]}
  ]) await assert.rejects(applyCatalogue(db,{...base,...patch}),/incomplete/);
  assert.deepEqual(await readCatalogue(db),prior);
  sql.prepare("UPDATE house_listings SET payload=? WHERE id=?").run("not json","1");
  await assert.rejects(readCatalogue(db),/verify/);
  sql.prepare("DELETE FROM house_listings WHERE id=?").run("1");
  await assert.rejects(readCatalogue(db),/verify/);
  await assert.rejects(applyCatalogue(db,snapshot(2,false)),/verify/);
});

test("a write error near the end rolls back all rows and the cursor, and retry works",async t=>{
  const {db,sql}=await storage(t);
  await applyCatalogue(db,snapshot(1,true,[home(1)]));
  const prior=await readCatalogue(db);
  sql.exec("CREATE TRIGGER fail_update BEFORE INSERT ON house_prices WHEN NEW.id='59' BEGIN SELECT RAISE(ABORT,'test failure'); END");
  const update=snapshot(2,true,Array.from({length:60},(_,i)=>home(i,1100000)));
  await assert.rejects(applyCatalogue(db,update),/test failure/);
  assert.deepEqual(await readCatalogue(db),prior);
  assert.equal((await catalogueCursor(db)).runId,"run1");
  sql.exec("DROP TRIGGER fail_update");
  await applyCatalogue(db,update);
  assert.equal((await readCatalogue(db)).listings.length,60);
});

test("a concurrent write cannot overwrite or bypass an intervening update",async t=>{
  const {db}=await storage(t);
  await applyCatalogue(db,snapshot(1,true,[home(1),home(2)]));
  const batch=db.batch.bind(db);
  db.batch=async statements=>{
    if(statements[0].query.startsWith("INSERT INTO house_runs")){
      db.batch=batch;
      await applyCatalogue(db,snapshot(2,false,[],[off(2)]));
    }
    return batch(statements);
  };
  const third=snapshot(3,false,[home(3)]);
  await assert.rejects(applyCatalogue(db,third),/NOT NULL/);
  assert.equal((await catalogueCursor(db)).runId,"run2");
  await applyCatalogue(db,third);
  const deck=await readCatalogue(db);
  assert.deepEqual(deck.listings.map(h=>h.id),["3","1"]);
  assert.deepEqual(deck.unavailable,[off(2)]);
});

test("changes and full scans require the exact current search count, excluding extra removal rows",async t=>{
  const {db}=await storage(t);
  const initial=snapshot(1,true,[home(1),home(2)],[off(3),off(4,"reserved"),off(5,"off_market")],{total:4});
  await applyCatalogue(db,initial);
  const prior=await readCatalogue(db);
  assert.equal(prior.rawCount,4);
  const rest=snapshot(2,false,[],[],{total:4});
  for (const bad of [
    {...rest,total:3}, // An old listing left the search without a removal event.
    {...rest,total:5}, // A listing was added, but was omitted from the delta.
    snapshot(2,false,[home(6)],[off(1,"under_offer")],{total:4}),
    snapshot(2,false,[],[off(1,"off_market")],{total:4}),
    snapshot(2,true,[home(1),home(2)],[off(3),off(4,"under_offer")],{total:3}),
    snapshot(2,true,[home(1),home(2)],[off(3),off(4,"off_market")],{total:4})
  ]) {
    await assert.rejects(applyCatalogue(db,bad),/incomplete/);
    assert.deepEqual(await readCatalogue(db),prior);
    assert.equal((await catalogueCursor(db)).runId,"run1");
  }
  const valid=snapshot(2,false,[home(6)],[off(2,"off_market"),off(1,"under_offer")],{total:4});
  const checked=await applyCatalogue(db,valid);
  assert.equal(checked.rawCount,4);
  assert.equal(checked.activeCount,1);
  assert.deepEqual((await readCatalogue(db)).listings.map(h=>h.id),["6"]);
  assert.equal((await applyCatalogue(db,snapshot(3,false,[],[],{total:4}))).lastRunChanges,0);
  const full=snapshot(4,true,[home(1),home(2)],[off(6,"off_market")],{total:2});
  assert.equal((await applyCatalogue(db,full)).rawCount,2);
});

test("inconsistent stored membership cannot provide a valid catalogue or advance a delta",async t=>{
  const {db,sql}=await storage(t);
  await applyCatalogue(db,snapshot(1,true,[home(1)],[off(2)],{total:2}));
  sql.prepare("UPDATE house_listings SET in_search=0 WHERE id=?").run("2");
  await assert.rejects(readCatalogue(db),/verify/);
  await assert.rejects(applyCatalogue(db,snapshot(2,false,[home(3)],[],{total:3})),/verify/);
  assert.equal((await catalogueCursor(db)).runId,"run1");
});

test("large full scans use one bounded write batch with all photos, descriptions and prices intact",async t=>{
  const {db,sql}=await storage(t);
  const homes=Array.from({length:1500},(_,i)=>({
    ...home(i,900000+i),images:Array.from({length:30},(_,j)=>"https://example.com/images/"+i+"/"+j+".jpg"),
    description:"Example text £ — 𐤀. ".repeat(240)+i
  }));
  const size=Buffer.byteLength(JSON.stringify(homes));
  assert.ok(size>=10000000 && size<=12000000);
  for(const [n,count] of [[1,806],[2,1500]]){
    db.batches.length=0;
    await applyCatalogue(db,snapshot(n,true,homes.slice(0,count),[],{total:count}));
    const deck=await readCatalogue(db);
    assert.equal(deck.rawCount,count);
    assert.equal(deck.listings.length,count);
    for(const h of deck.listings) assert.deepEqual(h,homes[h.id]);
    assert.equal(db.batches.length,3);
    assert.ok(Math.max(...db.batches)<=23);
    assert.equal(sql.prepare("SELECT COUNT(*) AS n FROM house_prices").get().n,count);
  }
  db.batches.length=0;
  await applyCatalogue(db,snapshot(3,false,[home(978,985000)],[off(894,"off_market")],{total:1499}));
  const changed=await readCatalogue(db);
  assert.equal(changed.listings.length,1499);
  assert.deepEqual(changed.unavailable,[off(894,"off_market")]);
  assert.equal(changed.listings.find(h=>h.id==="978").previousPrice,900978);
  assert.deepEqual(db.batches,[2,3,2]);
});

test("new homes produce one Discover alert only for the member who cleared the filtered deck",async t=>{
  const {discoverAlerts}=await import("./tasks/house-discover-alerts.mjs");
  const {ensureAccounts}=await import("./tasks/house-account-store.mjs");
  const {db,sql}=await storage(t);
  await ensureAccounts(db);
  sql.exec(`INSERT INTO ht_sessions VALUES ('A','anna',9999999999999),('B','ben',9999999999999);
    INSERT INTO ht_subscriptions VALUES ('phone-a','A','anna'),('phone-b','B','ben');
    UPDATE ht_search SET radiusMiles=2,maxPrice=1050000;
    INSERT INTO ht_choices VALUES ('anna','1','pass',1,NULL);
    INSERT INTO ht_seen VALUES ('ben','1');`);
  const nearby=id=>({...home(id),latitude:51.319,longitude:-.557});
  const run=(n,rows)=>snapshot(n,n===1,rows,[],{
    updatedAt:new Date(Date.now()-(10-n)*60000).toISOString(),prepareAlerts:discoverAlerts
  });
  await applyCatalogue(db,run(1,[nearby(1),{...nearby(2),price:1100000}]));
  await applyCatalogue(db,run(2,[{...nearby(1),price:990000},{...nearby(3),latitude:51.39}]));
  assert.equal(sql.prepare("SELECT count(*) n FROM ht_alerts").get().n,0);
  const update=run(3,[nearby(4),nearby(5),{...nearby(6),price:1150000}]);
  await applyCatalogue(db,update);
  await applyCatalogue(db,update);
  await applyCatalogue(db,run(4,[nearby(7)]));
  const alerts=sql.prepare("SELECT owner,kind,listing,endpoint FROM ht_alerts JOIN ht_delivery ON alert=id").all();
  assert.equal(alerts.length,1);
  assert.equal(alerts[0].kind,"discover");
  assert.equal(alerts[0].owner,"anna");
  assert.equal(alerts[0].endpoint,"phone-a");
  assert.deepEqual(JSON.parse(alerts[0].listing),["4","5"]);
});
