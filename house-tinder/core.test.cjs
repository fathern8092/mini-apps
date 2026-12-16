const test=require("node:test"),assert=require("node:assert/strict"),fs=require("node:fs"),vm=require("node:vm");
const sandbox={window:{}};vm.runInNewContext(fs.readFileSync(__dirname+"/core.js","utf8"),sandbox);const C=sandbox.window.HouseTinderCore;
const a={id:"a",price:900000},b={id:"b",price:1000000};
test("likes, passes, undo and refresh preserve decisions",()=>{let s=C.feed(C.empty(),[a,b],"first");s=C.decide(s,a,"like");s=C.decide(s,b,"pass");assert.equal(C.unseen(s).length,0);assert.equal(C.likes(s).length,1);assert.equal(C.unseen(C.undo(s)).length,1);assert.equal(C.decide(s,a,"like"),s);s=C.feed(s,[{...a,price:950000}],"second");assert.equal(C.likes(s)[0].price,950000);s=C.feed(s,[],"third");assert.equal(C.likes(s).length,1);assert.equal(C.likes(C.remove(s,"a")).length,0);assert.equal(C.resetPasses(s).decisions.length,1);});

test("card metrics: UK listing age, station distance and price per square foot",()=>{
 const p={price:1050000,sizeSqFt:2350,latitude:51.318469,longitude:-0.556960,firstListedDate:"2026-12-04"};
 assert.equal(Math.round(C.pricePerSqFt(p)),447);
 assert.equal(C.distanceMiles(p),0);
 assert.ok(Math.abs(C.distanceMiles({...p,latitude:p.latitude+1/69.093})-1)<0.02);
 assert.equal(C.listingAge(p.firstListedDate,new Date("2026-12-10T05:00:00Z")).days,6);
 assert.equal(C.listingAge("2026-06-02",new Date("2026-06-01T23:30:00Z")).relative,"Today");
 assert.equal(C.listingAge("2026-02-30",new Date("2026-12-10")),null);
 assert.equal(C.listingAge("2026-12-11",new Date("2026-12-10")),null);
 assert.equal(C.distanceMiles({latitude:null,longitude:null}),null);
 assert.equal(C.distanceMiles({latitude:0,longitude:0}),null);
 assert.equal(C.pricePerSqFt({price:1000000,sizeSqFt:0}),null);
 assert.equal(C.pricePerSqFt({price:1000000}),null);
});

test("a reduction on or before first visibility gives a minimum age without a new badge",()=>{
 const today=new Date("2026-09-25T12:00:00Z"), lastReducedDate="2026-04-18";
 for(const property of [
   {lastReducedDate},
   {lastReducedDate,firstListedDate:"2026-09-25"},
   {lastReducedDate,firstListedDate:lastReducedDate,listingDateIsMinimum:true}
 ]){
   const {age,reduced}=C.listingDates(property,today);
   assert.equal(age.badge,"Listed 160+ days ago");
   assert.equal(age.label,"Listed by 18 April 2026");
   assert.equal(age.compact,"160+ days ago");
   assert.equal(age.fresh,false);
   assert.equal(reduced.short,"18 Apr");
   assert.equal(reduced.date,"18 April 2026");
 }
 const sameDay=C.listingDates({firstListedDate:"2026-09-25",lastReducedDate:"2026-09-25"},today);
 assert.equal(sameDay.age,null);
 assert.equal(sameDay.reduced.short,"25 Sept");
 assert.equal(C.listingDates({firstListedDate:"2026-09-25",listingDateIsMinimum:true},today).age,null);
 const bound=C.listingDates({firstListedDate:"2026-09-22",listingDateIsMinimum:true},today);
 assert.equal(bound.age.relative,"3+ days ago");
 assert.equal(bound.age.fresh,false);
 assert.equal(bound.reduced,null);
});
test("exact dates stay exact, UK midnight changes age, earlier years stay visible and seen dates never imply reduction dates",()=>{
 const home={firstListedDate:"2026-06-01",previousPrice:995000,price:900000,priceChangedAt:"2026-06-01T13:00:00Z"};
 const now=new Date("2026-06-01T22:59:59Z");
 for(const lastReducedDate of [undefined,null,"2026-06-02","2026-02-30","2026-05-31T10:00:00Z","0000-01-01"]){
   const {age,reduced}=C.listingDates({...home,lastReducedDate},now);
   assert.equal(age.badge,"New today");
   assert.equal(age.fresh,true);
   assert.equal(reduced,null);
 }
 const next=C.listingDates({...home,lastReducedDate:"2026-06-02"},new Date(+now+1000));
 assert.equal(next.age.badge,"Added 1d ago");
 assert.equal(next.age.relative,"1 day ago");
 assert.equal(next.age.label,"Listed 1 June 2026");
 assert.equal(next.reduced.short,"2 Jun");
 const older=C.listingDates({...home,lastReducedDate:"2026-11-04"},new Date("2027-01-01T00:00:00Z"));
 assert.equal(older.reduced.short,"4 Nov 2026");
 assert.equal(older.age.minimum,false);
});

test("map pin uses the supplied coordinates and falls back to a UK address or postcode",()=>{
 const p={latitude:51.32,longitude:-0.56,address:"High Street, Woking",postcode:"GU21 5AA"};
 assert.equal(C.mapLocation(p).query,"51.32,-0.56");
 assert.equal(C.mapLocation(p).approximate,false);
 for(const coordinates of [{latitude:null},{longitude:181},{latitude:0,longitude:0}]){
  const location=C.mapLocation({...p,...coordinates});
  assert.equal(location.query,"High Street, Woking, GU21 5AA, UK");
  assert.equal(location.approximate,true);
 }
 assert.equal(C.mapLocation({address:"Woking GU215AA",postcode:"gu21 5aa"}).query,"Woking GU215AA, UK");
 assert.equal(C.mapLocation({postcode:"GU21 5AA"}).query,"GU21 5AA, UK");
 assert.equal(C.mapLocation({outcode:"GU21"}).query,"GU21, UK");
 assert.equal(C.mapLocation({address:" "}),null);
});

test("distance falls back to postcode, disambiguated street or published Woking distance",()=>{
 const index={postcodes:{"GU215AA":1.2},roads:{"high street":[[1.1,"Woking","GU21"],[4.8,"Ripley","GU23"]],"oak road":[[2.4,"Horsell","GU21"],[2.6,"Horsell","GU21"]]}};
 const p={address:"High Street, Ripley, Surrey"};
 assert.equal(C.stationDistance(p,index).miles,4.8);
 assert.equal(C.stationDistance({address:"High Street, Surrey"},index),null);
 assert.equal(C.stationDistance({address:"12 Oak Road, Horsell"},index).miles,2.5);
 assert.equal(C.stationDistance({...p,postcode:"GU21 5AA"},index).source,"postcode");
 assert.equal(C.stationDistance({address:"Unknown",wokingStationMiles:2.2},index).miles,2.2);
 assert.equal(C.stationDistance({latitude:51.318469,longitude:-0.556960,postcode:"GU21 5AA"},index).miles,0);
});

test("street range stays approximate and does not guess across unrelated districts",()=>{const d={postcodes:{},roads:{"chobham road":[[0.559,"Woking","GU21"],[2.659,"Woking","GU21"],[7.52,"Frimley","GU16"]]}};const r=C.stationDistance({address:"Chobham Road, Woking"},d);assert.equal(r.source,"street range");assert.equal(r.minMiles,0.559);assert.equal(r.maxMiles,2.659);assert.equal(C.stationDistance({address:"Chobham Road, Surrey",outcode:"GU99"},d),null);assert.equal(C.stationDistance({address:"Chobham Road, Woking",wokingStationMiles:1.2},d).miles,1.2);});

test("radius defaults to the full Woking feed for legacy or invalid preferences",()=>{
 assert.equal(C.DAILY.radiusMiles,5);
 for(let miles=1;miles<=5;miles++)assert.equal(C.radiusMiles(miles),miles);
 for(const value of [undefined,null,"5",true,NaN,Infinity,-1,0,2.5,6,11])assert.equal(C.radiusMiles(value),5);
 assert.equal(C.inRadius(a,undefined),true);
 assert.equal(C.inRadius(a,5),true);
 assert.equal(C.inRadius(a,4),false);
});

test("narrowed radius uses straight-line distances, inclusive estimates and whole street ranges",()=>{
 const index={postcodes:{GU215AA:2},roads:{"chobham road":[[1.5,"Woking","GU21"],[3,"Woking","GU21"]]}};
 const p={latitude:51.338469,longitude:-0.556960,wokingStationMiles:0.3};
 assert.equal(C.inRadius(p,1,index),false);
 assert.equal(C.inRadius(p,2,index),true);
 assert.equal(C.inRadius({wokingStationMiles:4},4),true);
 assert.equal(C.inRadius({wokingStationMiles:4.01},4),false);
 const postcode={address:"The Cottage, GU21 5AA"};
 assert.equal(C.inRadius(postcode,2),false);
 assert.equal(C.inRadius(postcode,2,index),true);
 const street={address:"Chobham Road, Woking"};
 assert.equal(C.inRadius(street,2,index),false);
 assert.equal(C.inRadius(street,3,index),true);
});

test("narrowing and widening keep the full snapshot, likes and passes",()=>{
 const near={id:"near",wokingStationMiles:1},far={id:"far",wokingStationMiles:7};
 const rows=[far,near,a,b];
 let s=C.feed(C.empty(),rows,"first");
 const visible=radius=>C.unseen(s).filter(p=>C.inRadius(p,radius)).map(p=>p.id);
 s=C.decide(s,far,"like");
 s=C.decide(s,a,"pass");
 assert.deepEqual(visible(2),["near"]);
 assert.equal(C.likes(s)[0],far);
 assert.deepEqual(visible(5),["near","b"]);
 assert.equal(s.listings,rows);
 s=C.undo(s);
 assert.deepEqual(visible(5),["near","a","b"]);
});

test("editable whole-pound prices and legacy local filters",()=>{
 for(const raw of ["850000","£850,000"," £ 850000 "])assert.equal(C.priceInput(raw),850000);
 for(const raw of ["","-10","1.4m","750,00","2e6","1.2","100000001","invalid",null])assert.equal(C.priceInput(raw),null);
 const legacy=C.filters({radiusMiles:4});
 assert.equal(legacy.radiusMiles,4);assert.equal(legacy.minPrice,850000);assert.equal(legacy.maxPrice,1300000);
 assert.equal(C.validSearch({...legacy,minPrice:2000000}),false);
 assert.equal(C.validSearch({...legacy,minPrice:0,maxPrice:0}),false);
 assert.equal(C.validSearch({...legacy,minPrice:0}),false);
 assert.equal(C.validSearch({...legacy,minPrice:1000000,maxPrice:1000000}),true);
});

test("search hard limits and local narrowing",()=>{
 const full=C.DAILY;
 assert.ok(C.validSearch(full));
 const task=JSON.parse(fs.readFileSync(__dirname+"/apify-daily-input.json","utf8"));
 assert.deepEqual({...full},{radiusMiles:Number(task.radiusMiles),minPrice:task.minPrice,maxPrice:task.maxPrice});
 for(const price of [850000,1300000])assert.equal(C.matches({price},full,full),true);
 for(const r of [1,2,3,4,5])assert.ok(C.validSearch({...full,radiusMiles:r}));
 for(const invalid of [{...full,radiusMiles:6},{...full,minPrice:849999},{...full,maxPrice:1300001}])assert.equal(C.validSearch(invalid),false);
 const narrow={radiusMiles:3,minPrice:950000,maxPrice:1200000};
 assert.ok(C.covers(full,narrow));assert.equal(C.covers(narrow,full),false);
 assert.equal(C.matches({price:950000,wokingStationMiles:2},narrow,full),true);
 assert.equal(C.matches({price:949999,wokingStationMiles:2},narrow,full),false);
 assert.equal(C.matches({price:950000,wokingStationMiles:4},narrow,full),false);
});
test("a fresh install has no previous search, decision, route or cooldown",()=>{
 const original=C.freshState([a],[]);
 original.live={...C.decide(C.feed(C.empty(),[a,b],"today"),a,"super-like"),offMarket:[b],custom:{radiusMiles:4},job:{ticket:"pending"}};
 original.destinations.push("Example");
 original.demo.decisions.push({choice:"like",id:"a"});
 const next=C.freshState([b],[]);
 assert.deepEqual(next.live,C.empty());
 assert.equal(next.demo.decisions.length,0);
 assert.equal(next.demo.listings[0].id,b.id);
 assert.equal(next.mode,"live");
 assert.equal(next.destinations.length,0);
 assert.equal(next.driveTo,"");
 assert.equal(next.swipeHintSeen,false);
 assert.equal(original.live.decisions.length,1);
});
test("card location leads with the village and preserves uncertain addresses",()=>{
  const places = new Set(["west horsley","leatherhead","woking"]);
  function check(address, area, street) {
    assert.deepEqual({...C.cardLocation(address,places)}, {area,street});
  }
  check("Meadows Reach, West Horsley", "West Horsley", "Meadows Reach");
  check("Flat 2, Meadows Reach, West Horsley, Leatherhead, Surrey KT24 6AB", "West Horsley", "Flat 2, Meadows Reach");
  check("Station Road, Newbury, Berkshire RG14 1AA", "Newbury", "Station Road");
  check("West Horsley, Meadows Reach, Leatherhead", "West Horsley", "Meadows Reach");
  check("Flat 2, Station Road", "Flat 2, Station Road", "");
  check("Woking", "Woking", "");
});

test("a Super Like is one starred saved decision through refresh, remove and undo",()=>{
 const start=C.feed(C.empty(),[a,b],"today");
 const state=C.decide(start,a,"super-like");
 assert.equal(state.decisions.length,1);
 assert.equal(state.decisions[0].choice,"like");
 assert.equal(state.decisions[0].starred,true);
 assert.equal(C.likes(state)[0].id,a.id);
 assert.equal(C.decide(state,a,"like"),state);
 const updated=C.feed(state,[{...a,price:910000},b],"tomorrow");
 assert.equal(updated.decisions[0].starred,true);
 assert.equal(C.likes(updated)[0].price,910000);
 assert.equal(C.likes(C.remove(updated,a.id)).length,0);
 const undone=C.undo(updated);
 assert.equal(C.unseen(undone)[0].id,a.id);
 const ordinary=C.decide(undone,a,"like");
 assert.ok(!ordinary.decisions[0].starred);
});

test("Super Likes share a rolling allowance with starring in Likes",()=>{
 const start=Date.UTC(2026,11,11,23,55), day=24*60*60*1000;
 const saved=C.decide(C.empty(),b,"like",start-500);
 const awarded=C.decide(saved,a,"super-like",start);
 assert.equal(awarded.nextSuperLikeAt,start+day);
 for (const time of [start,start+10*60*1000,start+day-1]){
   assert.equal(C.starSaved(awarded,b.id,time),awarded);
   const undone=C.undo(awarded);
   assert.equal(C.decide(undone,a,"super-like",time),undone);
   const removed=C.remove(awarded,a.id);
   assert.equal(C.decide(removed,a,"super-like",time),removed);
 }
 assert.equal(C.decide(awarded,a,"super-like",start+day),awarded);
 const renewed=C.starSaved(awarded,b.id,start+day);
 assert.equal(renewed.decisions[0].starred,true);
 assert.equal(renewed.decisions[0].at,saved.decisions[0].at);
 assert.equal(renewed.nextSuperLikeAt,start+2*day);
 assert.equal(C.starSaved(renewed,b.id,start+2*day),renewed);
 const blocked=C.undo(awarded);
 assert.equal(C.decide(blocked,a,"like",start+1).decisions.length,2);
 assert.equal(C.decide(blocked,a,"pass",start+1).decisions.length,2);
 const stale=C.keepNewerAwards(saved,awarded);
 assert.equal(stale.nextSuperLikeAt,start+day);
 assert.deepEqual(Array.from(stale.decisions,d=>d.id),[b.id,a.id]);
 assert.equal(stale.decisions.at(-1).starred,true);
});

const atDay=n=>new Date(Date.UTC(2026,11,n,7,3)).toISOString();
const wideSearch={...C.DAILY,radiusMiles:20};
test("a completed daily search retires closed and missing IDs but preserves the original Like and Super Like",()=>{
 const pending={...a,id:"pending"}, next={...b,id:"next"};
 let s=C.feed(C.empty(),[a,b,pending],atDay(1));
 s=C.decide(C.decide(s,a,"like"),b,"super-like");
 const previous=s.decisions;
 const unavailable=[{id:a.id,status:"sold_stc"},{id:pending.id,status:"withdrawn"}];
 s=C.feed(s,[pending,next],atDay(2),true,{unavailable});
 assert.deepEqual(Array.from(C.unseen(s),p=>p.id),["next"]);
 assert.equal(C.marketLabel(a,s),"Sold STC");
 assert.equal(C.marketLabel(b,s),"Availability unconfirmed");
 assert.equal(C.marketLabel(pending,s),"Withdrawn");
 assert.equal(C.marketLabel(next,s),"");
 assert.deepEqual(s.decisions,previous);
 assert.equal(C.likes(s)[0],b);
 assert.equal(C.unseen(C.resetPasses(C.undo(C.undo(s)))).length,1);
 assert.equal(C.unseen(C.remove(s,"a")).length,1);
 const omitted=C.feed(s,[],atDay(3),false);
 assert.equal(C.marketLabel(a,omitted),"Availability unconfirmed");
 assert.equal(C.marketLabel(b,omitted),"Availability unconfirmed");
 assert.equal(C.feed(omitted,[a,b,pending],atDay(1)),omitted);
 const fresh=C.feed(omitted,[{...a,price:910000},b,pending],atDay(4));
 for(const p of [a,b,pending])assert.equal(C.marketLabel(p,fresh),"");
 assert.equal(C.likes(fresh)[1].price,910000);
 assert.equal(fresh.decisions[1].starred,true);
 assert.equal(fresh.nextSuperLikeAt,s.nextSuperLikeAt);
 assert.deepEqual(Array.from(C.unseen(fresh),p=>p.id),["pending"]);
});
test("new manual marks survive refresh, removing a like, pass reset and clearing decisions until individually cleared",()=>{
 const original=C.feed(C.empty(),[a,b],atDay(1));
 let s=C.markOffMarket(C.decide(original,a,"super-like"),a);
 s=C.markOffMarket(s,b);
 assert.equal(C.markOffMarket(s,b),s);
 s=C.feed(structuredClone(s),[a,b],atDay(2));
 assert.equal(C.marketLabel(a,s),"Off market");
 assert.equal(s.decisions[0].starred,true);
 assert.equal(C.unseen(s).length,0);
 assert.equal(C.unseen(C.resetPasses(C.remove(s,a.id))).length,0);
 assert.equal(C.unseen({...s,decisions:[]}).length,0);
 assert.equal(C.unseen(C.clearMark(s,b.id))[0].id,b.id);
 s=C.feed(s,[],atDay(3),false,{unavailable:[{id:a.id,status:"sold"}]});
 assert.equal(C.marketLabel(a,C.clearMark(s,a.id)),"Sold");
 assert.equal(C.unseen(C.clearMark(C.remove(s,a.id),a.id)).length,0);
 assert.equal(C.unseen(original).length,2);
});
function snapshot(patch={}){
 const listings=[{...a,address:"One"},{...b,address:"Two"}];
 return {listings,unavailable:[],source:"monitor",complete:true,capped:false,limit:null,rawCount:listings.length,
   baselineAt:atDay(1),updatedAt:atDay(2),lastRunChanges:1,search:C.DAILY,...patch};
}
const now=Date.parse(atDay(2));
test("reopening a backfilled catalogue with the same check time corrects saved dates without losing decisions",()=>{
 const body=snapshot(), [liked,passed]=body.listings;
 const saved=C.decide(C.decide(C.readCatalogue(C.empty(),body,now),liked,"super-like",now),passed,"pass",now);
 const dates={firstListedDate:"2026-10-15",listingDateIsMinimum:true,lastReducedDate:"2026-10-15"};
 const next=C.readCatalogue(saved,{...body,listings:[passed,{...liked,...dates}]},now);
 assert.equal(next.updatedAt,saved.updatedAt);
 assert.equal(C.likes(next)[0].lastReducedDate,dates.lastReducedDate);
 assert.equal(C.listingDates(C.likes(next)[0],now).age.minimum,true);
 assert.equal(next.decisions[0].starred,true);
 assert.equal(next.decisions[1].choice,"pass");
 assert.equal(C.unseen(next).length,0);
});
test("one complete catalogue replaces a custom search, preserving decisions, filters, manual marks and cooldown",()=>{
 const far={id:"far",address:"Outside Woking",price:950000};
 let old=C.decide(C.decide(C.feed(C.empty(),[far,a],atDay(1)),far,"super-like",now),a,"pass",now);
 const settings={radiusMiles:2,minPrice:950000,maxPrice:1100000};
 old=C.markOffMarket({...old,...settings,custom:wideSearch,job:{ticket:"old"},dailyIds:[a.id],dailyAt:atDay(1)},b);
 const next=C.readCatalogue(old,snapshot(),now);
 for(const key of ["custom","job","dailyIds","dailyAt"])assert.equal(key in next,false);
 assert.deepEqual({...C.filters(next)},settings);
 assert.equal(C.marketLabel(far,next),"Availability unconfirmed");
 assert.equal(C.marketLabel(b,next),"Off market");
 assert.equal(C.likes(next)[0],far);
 assert.equal(C.unseen(next).length,0);
 assert.equal(next.nextSuperLikeAt,old.nextSuperLikeAt);
 assert.equal(next.decisions[0].starred,true);
 const returned=C.readCatalogue(next,snapshot({updatedAt:atDay(3),listings:[{...far,price:900000,previousPrice:950000}]}),Date.parse(atDay(3)));
 assert.equal(C.marketLabel(far,returned),"");
 assert.equal(C.priceMovement(C.likes(returned)[0]).change,-50000);
 assert.equal(returned.decisions[0].starred,true);
});
test("thousands of active listings and historical closures are never clipped to an old page size",()=>{
 const listings=Array.from({length:1250},(_,id)=>({id:String(id),address:"Woking",price:900000}));
 const unavailable=Array.from({length:750},(_,id)=>({id:"closed"+id,status:id?"sold_stc":"missing"}));
 const next=C.readCatalogue(C.empty(),snapshot({listings,unavailable,rawCount:listings.length}),now);
 assert.equal(C.unseen(next).length,listings.length);
 assert.equal(C.marketLabel(unavailable[0],next),"Availability unconfirmed");
 assert.equal(C.marketLabel(unavailable.at(-1),next),"Sold STC");
});
test("failed, stale, incomplete, conflicting or empty data cannot replace a verified catalogue",()=>{
 const body=snapshot(), saved=C.decide(C.readCatalogue(C.empty(),body,now),a,"like");
 const [p]=body.listings;
 for(const patch of [{warning:"Latest scan incomplete"},{source:"other"},{complete:false},{capped:true},{limit:500},{rawCount:1},
     {rawCount:0,listings:[]},{listings:[]},{search:{...C.DAILY,radiusMiles:4}},{updatedAt:atDay(1)},{updatedAt:atDay(3)},
     {baselineAt:atDay(3)},{lastRunChanges:-1},{listings:[p,p]},{listings:[{...p,price:849999}]},{listings:[{...p,address:""}]},
     {unavailable:[{id:p.id,status:"sold"}]},{unavailable:undefined},{unavailable:[{id:"other",status:"invalid"}]}])
   assert.throws(()=>C.readCatalogue(saved,snapshot(patch),now));
 assert.equal(C.likes(saved).length,1);
 assert.equal(C.marketLabel(a,saved),"");
 assert.ok(C.recent(atDay(2),now+36*3600000-1));
 assert.throws(()=>C.readCatalogue(saved,body,now+36*3600000));
 for(const bad of [undefined,null,{},[null],[{status:"sold"}],[{id:"x",status:"<script>"}],Array(2).fill({id:"x",status:"sold"})])
   assert.equal(C.validUnavailable(bad),false);
});
test("a conditional read reuses only the exact in-memory catalogue and cannot extend its age",()=>{
 const body=snapshot(), state=C.decide(C.readCatalogue(C.empty(),body,now),a,"like");
 const since=C.catalogueSince(state,now), ack={unchanged:true,updatedAt:since,source:"monitor"};
 assert.equal(since,body.updatedAt);
 assert.equal(C.readCatalogue(state,ack,now,since),state);
 assert.equal(C.readCatalogue(state,ack,now+C.catalogueAgeLimit-1,since),state);
 assert.equal(C.catalogueSince(state,now+C.catalogueAgeLimit),null);
 assert.throws(()=>C.readCatalogue(state,ack,now+C.catalogueAgeLimit,since));
 assert.throws(()=>C.readCatalogue(state,ack,now));
 for(const other of [{...state,listings:[]},{...state,source:"legacy"},{...state,capped:true}]){
   assert.equal(C.catalogueSince(other,now),null);
   assert.throws(()=>C.readCatalogue(other,ack,now,since));
 }
 for(const patch of [{source:"legacy"},{updatedAt:atDay(1)},{updatedAt:atDay(3)},{complete:false},{listings:[]},{warning:"Failed"}])
   assert.throws(()=>C.readCatalogue(state,{...ack,...patch},now,since));
 const refreshed=C.readCatalogue(state,snapshot({updatedAt:atDay(3),listings:[{...a,address:"One",price:880000}]}),Date.parse(atDay(3)),since);
 assert.equal(C.likes(refreshed)[0].price,880000);
 assert.equal(C.likes(state)[0].price,a.price);
 assert.throws(()=>C.readCatalogue(refreshed,ack,Date.parse(atDay(3)),since));
});
test("a fresh start never accepts the old capped feed, even on the first launch",()=>{
 const legacy={...snapshot(),source:undefined,complete:undefined,baselineAt:undefined,lastRunChanges:undefined,limit:500,capped:true};
 const fresh=C.freshState([],[]).live;
 for(const state of [fresh,C.readCatalogue(fresh,snapshot(),now)]){
   assert.throws(()=>C.readCatalogue(state,legacy,now));
   assert.throws(()=>C.readCatalogue(state,{...legacy,capped:false},now));
 }
});
test("price changes are measured from a previous known price, never from a new listing",()=>{
 const p={...a,previousPrice:1000000,priceChangedAt:atDay(2)};
 assert.deepEqual({...C.priceMovement(p)},{previous:1000000,change:-100000,at:atDay(2)});
 assert.equal(C.priceMovement({...p,price:1100000,priceChange:100000}).change,100000);
 for(const invalid of [a,{...p,previousPrice:a.price},{...p,previousPrice:null},{...p,previousPrice:0},{...p,priceChange:10}])
   assert.equal(C.priceMovement(invalid),null);
});
test("foreground checks wait for the daily UK run, including British Summer Time",()=>{
 const times=[
   ["2026-12-11T07:04Z",atDay(10),false],["2026-12-11T07:05Z",atDay(10),true],
   ["2026-12-11T07:10Z",atDay(11),false],["2026-12-11T07:10Z","2026-12-11T06:30Z",true],
   ["2026-07-01T06:06Z","2026-06-30T06:05Z",true],["2026-07-01T06:06Z","2026-07-01T06:03Z",false]
 ];
 for(const [now,latest,due] of times)assert.equal(C.dailyDue(latest,Date.parse(now)),due);
});

test("feed information distinguishes retained listings from genuinely delayed updates",()=>{
 const now=Date.parse("2026-12-16T19:52:00Z");
 const state={updatedAt:"2026-12-16T07:01:00Z",previousFeed:true,rawCount:806};
 const notice=gap=>C.feedNotice({...state,reconciliation:{reported:806-gap}},now);
 assert.equal(C.feedNotice({...state,previousFeed:false},now),null);
 assert.equal(C.feedNotice(state,now).delayed,false);
 assert.equal(notice(1).delayed,false);
 assert.equal(notice(1).title,"1 extra listing");
 assert.match(notice(1).summary,/Sunday/);
 assert.equal(notice(3).title,"3 extra listings");
 assert.match(notice(0).title,/match again/);
 const pending={...state,reconciliation:{reported:805}};
 assert.equal(C.feedNotice(pending,Date.parse("2026-12-17T06:30Z")).delayed,false);
 for(const feed of [state,pending]){
   const threshold=Date.parse(feed.updatedAt)+48*3600000;
   assert.equal(C.feedNotice(feed,threshold-1).delayed,false);
   assert.equal(C.feedNotice(feed,threshold).delayed,true);
 }
 assert.equal(C.feedNotice(pending,Date.parse("2026-12-18T06:30Z")).delayed,false);
});

test("a Super Like, Like back and later rematch are distinct announcements",()=>{
  const property={...a,catalogueStatus:"available"};
  const star={kind:"star",starId:"first",property};
  const match={...star,kind:"match",matchedAt:120};
  assert.equal(C.matchActivity([star],[]).pending.length,1);
  const liked=C.matchActivity([match],[C.activityKey(star)]);
  assert.equal(liked.pending[0],match);
  const known=[...liked.seen,C.activityKey(match)];
  assert.equal(C.matchActivity([star],known).pending.length,0);
  assert.equal(C.matchActivity([{...star,starId:"another"}],known).pending.length,1);
  assert.equal(C.matchActivity([{...match,property:{...property,price:10}}],known).pending.length,0);
  assert.equal(C.matchActivity([{...match,matchedAt:240}],known).pending.length,1);
  const prior=C.activityKey({kind:"match",property});
  const upgraded=C.matchActivity([match],[prior]);
  assert.equal(upgraded.pending.length,0);
  assert.ok(upgraded.seen.includes(C.activityKey(match)));
});
test("a notification link or withdrawn home doesn't hide other new activity",()=>{
  const match={kind:"match",matchedAt:100,property:{...a,catalogueStatus:"available"}};
  const star={kind:"star",starId:"s",property:{...b,catalogueStatus:"available"}};
  const withdrawn={kind:"star",starId:"gone",property:{id:"c",catalogueStatus:"sold_stc"}};
  const {pending,seen}=C.matchActivity([match,star,withdrawn],[],"a");
  assert.equal(pending.length,1);
  assert.equal(pending[0],star);
  assert.ok(seen.includes(C.activityKey(match))&&seen.includes(C.activityKey(withdrawn)));
  assert.equal(C.activityCopy(pending).title,"A Super Like!");
  assert.equal(C.activityCopy([match]).title,"It’s a match!");
  assert.equal(C.activityCopy([star,star]).title,"2 Super Likes!");
  const mixed=C.activityCopy([match,match,star]);
  assert.equal(mixed.title,"2 new matches!");
  assert.match(mixed.summary,/a Super Like/);
});

test("withdrawing a Super Like returns its allowance without removing the ordinary Like",()=>{
 const star=C.decide(C.empty(),a,"super-like",1000);
 const kept=C.reconcileStars(star,C.unstar(star,a.id),1100);
 assert.equal(kept.nextSuperLikeAt,0);
 assert.deepEqual([...C.likes(kept)],[a]);
 const removed=C.reconcileStars(star,C.remove(star,a.id),1100);
 assert.equal(removed.nextSuperLikeAt,0);
 assert.equal(C.reconcileStars(removed,{...removed,decisions:star.decisions},1200).nextSuperLikeAt,star.nextSuperLikeAt);
 const newer=C.decide(removed,b,"super-like",1200);
 const restored=C.reconcileStars(newer,{...newer,decisions:[...star.decisions,...newer.decisions]},1300);
 assert.equal(restored.nextSuperLikeAt,newer.nextSuperLikeAt);
 assert.deepEqual(restored.decisions.filter(d=>d.starred).map(d=>d.id),[b.id]);
});

test("mergeProperty preserves rich local details when overlaying compact sync summaries",()=>{
 const rich={
   id:"a", address:"1 High St, Woking", price:1000000, bedrooms:4, bathrooms:2, sizeSqFt:1850,
   firstListedDate:"2026-11-01", tenure:"Freehold", latitude:51.32, longitude:-0.56, postcode:"GU21 5AA",
   nearestRailStation:{id:"9100WOKING",name:"Woking",source:"listing"},
   images:["https://example.test/1.jpg","https://example.test/2.jpg"],
   floorplans:["https://example.test/fp.jpg"], description:"Full description", features:["Garden"], agent:"Agent Co"
 };
 const summary={
   id:"a", address:"1 High St, Woking", price:950000, bedrooms:null, bathrooms:null, sizeSqFt:null,
   lastReducedDate:null, images:["https://example.test/1.jpg"], catalogueStatus:"sold_stc", checkedAt:"2026-12-12T07:00:00Z"
 };
 const merged=C.mergeProperty(rich,summary);
 assert.equal(merged.price,950000);
 assert.equal(merged.catalogueStatus,"sold_stc");
 assert.equal(merged.bedrooms,4);
 assert.equal(merged.sizeSqFt,1850);
 assert.equal(merged.description,"Full description");
 assert.deepEqual(merged.floorplans,rich.floorplans);
 assert.deepEqual(merged.images,rich.images);
 assert.deepEqual(merged.nearestRailStation,rich.nearestRailStation);
 const emptyPhoto=C.mergeProperty(rich,{...summary,images:[null]});
 assert.deepEqual(emptyPhoto.images,rich.images);
 const newMainPhoto=C.mergeProperty(rich,{...summary,images:["https://example.test/new.jpg"]});
 assert.deepEqual(newMainPhoto.images,["https://example.test/new.jpg"]);
 assert.equal(C.mergeProperty(null,summary),summary);
});

test("undoTarget only allows Discover Undo when the last decision can return to the active filtered deck",()=>{
 const near={id:"near",price:950000,wokingStationMiles:1};
 const far={id:"far",price:950000,wokingStationMiles:4};
 let s=C.feed(C.empty(),[near,far],atDay(1));
 s=C.decide(s,near,"pass");
 assert.equal(C.undoTarget(s,C.DAILY).id,"near");
 assert.equal(C.undoTarget(s,{...C.DAILY,radiusMiles:2}).id,"near");
 assert.equal(C.undoTarget(s,C.DAILY,null,new Set(["near"])),null);
 s=C.decide(s,far,"like");
 assert.equal(C.undoTarget(s,C.DAILY).id,"far");
 assert.equal(C.undoTarget(s,{...C.DAILY,radiusMiles:2}),null);
 assert.equal(C.undoTarget(C.markOffMarket(s,far),C.DAILY),null);
 const unavailable=C.feed(s,[near],atDay(2),false,{unavailable:[{id:"far",status:"sold_stc"}]});
 assert.equal(C.undoTarget(unavailable,C.DAILY),null);
});

test("activityCopy personalises Super Like messages with partner display name",()=>{
 const match={kind:"match",matchedAt:100,property:{...a,catalogueStatus:"available"}};
 const star={kind:"star",starId:"s",property:{...b,catalogueStatus:"available"}};
 assert.match(C.activityCopy([star],"Sarah").summary,/^Sarah Super Liked this home/);
 assert.match(C.activityCopy([star,star],"Sarah").summary,/^Sarah Super Liked these homes/);
 assert.match(C.activityCopy([match,star],"Sarah").summary,/Sarah also sent a Super Like/);
 assert.match(C.activityCopy([star]).summary,/^Your partner Super Liked this home/);
});

test("local SVG QR generator encodes invite URLs cleanly across versions",()=>{
 const qrSandbox={window:{},TextEncoder};
 vm.runInNewContext(fs.readFileSync(__dirname+"/qr.js","utf8"),qrSandbox);
 const QR=qrSandbox.window.HouseQR;
 const url="https://fathern8092.github.io/mini-apps/house-tinder/?join=K7M9P2XQ";
 const m=QR.matrix(url);
 assert.ok(m.version>=4&&m.version<=6);
 assert.equal(m.size,m.version*4+17);
 const svg=QR.svg(url,"Invite QR");
 assert.match(svg,/^<svg class="qr-svg" viewBox="0 0 \d+ \d+" role="img" aria-label="Invite QR"/);
 assert.ok(svg.includes("<path d="));
});

test("previous feed support keeps decisions, validates coverage and expires after one week",()=>{
 const body=snapshot(),saved=C.decide(C.readCatalogue(C.empty(),body,now),a,"like");
 const old={...body,previousFeed:true};
 const later=now+48*3600000;
 assert.throws(()=>C.readCatalogue(saved,old,later));
 assert.throws(()=>C.readCatalogue(saved,{...old,complete:false},later,null,true));
 assert.throws(()=>C.readCatalogue(saved,old,now+C.previousAgeLimit,null,true));
 const kept=C.readCatalogue(saved,old,later,null,true);
 assert.equal(kept.updatedAt,body.updatedAt);
 assert.equal(C.likes(kept).length,1);
});

test("daily changes with uncertain membership cannot renew the last verified time or hide a warning",()=>{
 const saved=C.decide(C.readCatalogue(C.empty(),snapshot(),now),a,"like");
 const r={verifiedAt:atDay(2),reported:1,entered:0,exited:0};
 const body=snapshot({complete:false,previousFeed:true,updatedAt:atDay(4),reconciliation:r});
 const read=patch=>C.readCatalogue(saved,{...body,...patch},Date.parse(atDay(4)),null,true);
 const kept=read({});
 assert.deepEqual(kept.reconciliation,r);
 const ack={unchanged:true,source:"monitor",previousFeed:true,updatedAt:body.updatedAt};
 assert.equal(C.readCatalogue(kept,ack,Date.parse(atDay(5)),body.updatedAt,true),kept);
 assert.throws(()=>C.readCatalogue(kept,{...ack,previousFeed:false},Date.parse(atDay(5)),body.updatedAt,true));
 assert.throws(()=>C.readCatalogue(kept,ack,now+C.previousAgeLimit,body.updatedAt,true));
 assert.equal(C.likes(kept).length,1);
 for(const bad of [{previousFeed:false},{complete:true},{reconciliation:null},
   ...[{verifiedAt:atDay(5)},{reported:3},{entered:-1}].map(patch=>({reconciliation:{...r,...patch}}))])
   assert.throws(()=>read(bad));
 assert.throws(()=>C.readCatalogue(saved,body,now+C.previousAgeLimit,null,true));
 assert.equal(C.readCatalogue(kept,snapshot({updatedAt:atDay(5)}),Date.parse(atDay(5))).reconciliation,undefined);
});
