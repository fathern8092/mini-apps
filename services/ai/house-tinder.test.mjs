import test from "node:test";
import assert from "node:assert/strict";
import worker from "./worker.mjs";
import { normalize, houseTinderListings, matchesDailyInput, listingSnapshot } from "./tasks/house-tinder.mjs";
const token="private-access-code-test-12345";
const env={SCAN_TOKEN:token,APIFY_API_TOKEN:"not-a-real-key",HOUSE_TINDER_TASK_ID:"test-task"};
const dailyInput={"locations":["Woking"],"listingType":"buy","radiusMiles":"5.0","minPrice":850000,"maxPrice":1300000,"includeDetails":true,"includeUnavailable":true,"sort":"newest","maxItems":500,"maxItemsPerSearch":500};
const fixture={id:"123",url:"https://example.com/123",displayAddress:"Example Road",price:995000,listingType:"buy",bedrooms:4,bathrooms:2,sizeSqFt:1900,images:["https://example.com/photo.jpg","javascript:alert(1)"],floorplans:["https://example.com/plan.png"],description:"A house",keyFeatures:["Garden"]};
test("normalisation, deduplication, range, no unsafe URLs",()=>{
 const result=normalize([fixture,fixture,{...fixture,id:"2",price:849999},{...fixture,id:"3",price:1300001},{...fixture,id:"4",listingType:"rent"},{...fixture,id:"5",status:"Sold STC"}]);
 assert.equal(result.length,1);assert.equal(result[0].sizeSqFt,1900);assert.deepEqual(result[0].images,["https://example.com/photo.jpg"]);assert.equal(result[0].id,"example.com:123");
 assert.throws(()=>normalize([{error:"invalid actor output"}]));
 assert.deepEqual(normalize([]),[]);
});
test("private route requires authentication and never triggers a run",async()=>{
 const bad=await worker.fetch(new Request("https://worker.example/house-tinder/listings"),env);assert.equal(bad.status,401);
 const post=await worker.fetch(new Request("https://worker.example/house-tinder/listings",{method:"POST",headers:{Authorization:"Bearer "+token}}),env);assert.equal(post.status,405);
 const missing=await worker.fetch(new Request("https://worker.example/house-tinder/listings",{headers:{Authorization:"Bearer "+token}}),{SCAN_TOKEN:token});assert.equal(missing.status,503);
});
test("read last completed dataset only",async()=>{
 const calls=[];const mock=async(url,options)=>{calls.push({url,method:options.method,auth:options.headers.Authorization});return Response.json(calls.length===1?{data:{items:[{status:"SUCCEEDED",id:"run123",defaultDatasetId:"dataset123",finishedAt:"2026-12-10T06:00:00Z"}]}}:url.includes("/records/INPUT")?dailyInput:[fixture]);};
 const data=await houseTinderListings(env,mock);assert.equal(data.listings.length,1);assert.equal(data.updatedAt,"2026-12-10T06:00:00.000Z");assert.equal(calls.length,3);assert.ok(calls.every(c=>c.method==="GET"&&c.auth==="Bearer "+env.APIFY_API_TOKEN&&!c.url.includes(env.APIFY_API_TOKEN)));assert.match(calls[0].url,/status=SUCCEEDED/);
});
test("use the successful task run's input and dataset without an Actor-wide lookup",async()=>{
 const run={id:"run123",status:"SUCCEEDED",defaultKeyValueStoreId:"input1",defaultDatasetId:"dataset1",finishedAt:"2026-12-11T10:00:00Z"};
 const paths=[];
 const fetcher=async url=>{
   const path=new URL(url).pathname;
   paths.push(path);
   if(path.includes("/actor-tasks/"))return Response.json({data:{items:[run]}});
   if(path==="/v2/key-value-stores/input1/records/INPUT")return Response.json({...dailyInput,debug:false,proxyConfiguration:{useApifyProxy:true}});
   if(path==="/v2/datasets/dataset1/items")return Response.json([fixture,{...fixture,id:"2",status:"Sold STC"}]);
   throw Error("Unexpected request");
 };
 const snap=await houseTinderListings(env,fetcher);
 assert.equal(snap.rawCount,2);
 assert.equal(snap.listings.length,1);
 assert.equal(snap.unavailable[0].status,"sold_stc");
 assert.deepEqual(paths,["/v2/actor-tasks/test-task/runs","/v2/key-value-stores/input1/records/INPUT","/v2/datasets/dataset1/items"]);
 run.defaultKeyValueStoreId="../another";
 await assert.rejects(houseTinderListings(env,fetcher),e=>e.status===502);
 assert.equal(paths.length,4);
});

test("the feed preserves the new-homes listing type as a badge flag",async()=>{
 const run={data:{items:[{status:"SUCCEEDED",id:"run123",defaultDatasetId:"dataset123",finishedAt:"2026-12-10T06:00:00Z"}]}};
 const result=await houseTinderListings(env,async url=>{
  const request=new URL(url);
  if(request.pathname.includes("/actor-tasks/"))return Response.json(run);
  if(request.pathname.endsWith("/records/INPUT"))return Response.json(dailyInput);
  assert.ok(request.searchParams.get("fields").split(",").includes("listingType"));
  return Response.json([{...fixture,id:"new",listingType:"newHomes"},fixture]);
 });
 assert.deepEqual(result.listings.map(p=>p.isNewBuild),[true,false]);
});
test("no successful run and malformed responses fail without claiming empty listing feed",async()=>{
 await assert.rejects(houseTinderListings(env,async()=>new Response(null,{status:404})),e=>e.status===503);
 await assert.rejects(houseTinderListings(env,async()=>Response.json({data:{status:"FAILED"}})),e=>e.status===502);
});

test("task, input and dataset permission failures are distinguishable",async()=>{
 const run={data:{items:[{status:"SUCCEEDED",id:"run123",defaultDatasetId:"dataset123",finishedAt:"2026-12-10T06:00:00Z"}]}};
 await assert.rejects(houseTinderListings(env,async()=>new Response(null,{status:403})),e=>e.status===503&&e.message.includes("task runs"));
 for(const status of [403,404]){
   await assert.rejects(houseTinderListings(env,async url=>url.includes("/runs?")?Response.json(run):new Response(null,{status})),e=>e.status===503&&e.message.includes("key-value store"));
 }
 let n=0;
 await assert.rejects(houseTinderListings(env,async()=>++n===1?Response.json(run):n===2?Response.json(dailyInput):new Response(null,{status:403})),e=>e.status===503&&e.message.includes("listing dataset"));
 await assert.rejects(houseTinderListings(env,async()=>{throw new Error("private diagnostic");}),e=>e.status===502&&e.message.includes("task runs")&&!e.message.includes("private diagnostic"));
 await assert.rejects(houseTinderListings(env,async()=>Response.json({data:{items:[]}})),e=>e.status===503);
});
test("trim secrets and follow only same-origin API redirects",async()=>{
 const calls=[];
 const run={data:{items:[{status:"SUCCEEDED",id:"run123",defaultDatasetId:"dataset123",finishedAt:"2026-12-10T06:00:00Z"}]}};
 const result=await houseTinderListings({...env,APIFY_API_TOKEN:" "+env.APIFY_API_TOKEN+"\n",HOUSE_TINDER_TASK_ID:" "+env.HOUSE_TINDER_TASK_ID+" "},async(url,options)=>{
  calls.push({url,auth:options.headers.Authorization,redirect:options.redirect});
  return calls.length===1?new Response(null,{status:302,headers:{Location:"https://api.apify.com/v2/actor-tasks/test-task/runs?status=SUCCEEDED&desc=1&limit=1"}}):calls.length===2?Response.json(run):url.includes("/records/INPUT")?Response.json(dailyInput):Response.json([fixture]);
 });
 assert.equal(result.listings.length,1);assert.equal(calls.length,4);
 assert.ok(calls.every(c=>c.auth==="Bearer "+env.APIFY_API_TOKEN&&c.redirect==="manual"));
 let n=0;
 await assert.rejects(houseTinderListings(env,async()=>{n++;return new Response(null,{status:302,headers:{Location:"https://other.example/v2/steal"}});}),e=>e.status===502&&e.message.includes("redirect"));
 assert.equal(n,1);
});

test("listing metrics preserve signed coordinates, original listing day and measured size",()=>{
 const p=normalize([{...fixture,latitude:"51.32",longitude:"-0.56",firstVisibleDate:"2025-11-19T15:09:48Z",addedOrReduced:"Added on 16/10/2025"}])[0];
 assert.equal(p.latitude,51.32);assert.equal(p.longitude,-0.56);assert.equal(p.firstListedDate,"2025-10-16");
 const reduced=normalize([{...fixture,firstVisibleDate:"2025-11-19T15:09:48Z",addedOrReduced:"Reduced on 22/11/2025"}])[0];
 assert.equal(reduced.firstListedDate,"2025-11-19");
 const missing=normalize([{...fixture,firstVisibleDate:null,addedOrReduced:"Reduced on 22/11/2025",latitude:0,longitude:0,sizeSqFt:0}])[0];
 assert.equal(missing.firstListedDate,null);assert.equal(missing.latitude,null);assert.equal(missing.sizeSqFt,null);
 const metric=normalize([{...fixture,sizeSqFt:null,sizeSqM:200}])[0];
 assert.ok(Math.abs(metric.sizeSqFt-2152.782)<0.001);
 const invalid=normalize([{...fixture,addedOrReduced:"Added on 31/02/2025",firstVisibleDate:"2025-02-30T12:00:00Z",latitude:999,longitude:-1}])[0];
 assert.equal(invalid.firstListedDate,null);assert.equal(invalid.longitude,null);
});
test("dataset field projection includes listing metrics",async()=>{
 const calls=[];
 await houseTinderListings(env,async(url)=>{calls.push(new URL(url));return Response.json(calls.length===1?{data:{items:[{status:"SUCCEEDED",id:"run123",defaultDatasetId:"dataset123",finishedAt:"2026-12-10T06:00:00Z"}]}}:url.includes("/records/INPUT")?dailyInput:[fixture]);});
 const fields=calls[2].searchParams.get("fields").split(",");
 for(const field of ["firstVisibleDate","addedOrReduced","latitude","longitude","sizeSqFt"])assert.ok(fields.includes(field));
});

test("distance fallback retains postcode and only exact Woking railway station",()=>{
 const r=normalize([{...fixture,postcode:"GU21 5AA",outcode:"GU21",nearestStations:[{name:"Wokingham Station",distanceMiles:0.1},{name:"Woking Station",types:["NATIONAL_TRAIN"],distanceMiles:2.2}]}])[0];
 assert.equal(r.postcode,"GU21 5AA");assert.equal(r.wokingStationMiles,2.2);
 assert.equal(normalize([{...fixture,nearestStations:[{name:"West Byfleet Station",distanceMiles:0.1}]}])[0].wokingStationMiles,null);
});


test("nearest station excludes Underground-only entries, picks nearest typed rail and resolves from official index",()=>{
 const p=normalize([{...fixture,latitude:51.3038,longitude:-0.6357,nearestStations:[{name:"Woking Station",types:["NATIONAL_TRAIN"],distanceMiles:3.2},{name:"Example Underground",types:["LONDON_UNDERGROUND"],distanceMiles:0.01},{name:"Brookwood Station",types:["NATIONAL_TRAIN"],distanceMiles:"0.1"}]}])[0];
 assert.deepEqual(p.nearestRailStation,{id:"9100BRKWOOD",name:"Brookwood",source:"listing"});
 const fallback=normalize([{...fixture,latitude:51.3392,longitude:-0.5055}])[0];
 assert.deepEqual(fallback.nearestRailStation,{id:"9100WBYFLET",name:"West Byfleet",source:"naptan"});
 const noPin=normalize([{...fixture,nearestStations:[{name:"Guildford Station",types:["NATIONAL_TRAIN"],distanceMiles:0.4}]}])[0];
 assert.equal(noPin.nearestRailStation.id,"9100GUILDFD");
 assert.equal(normalize([fixture])[0].nearestRailStation,null);
});

test("unavailable listings are separated from active homes with only a stable ID and status",async()=>{
 const cases=[
  [{status:"SOLD"},"sold"],[{status:"Sold (subject to contract)"},"sold_stc"],
  [{displayStatus:"SSTC"},"sold_stc"],[{isSoldSTC:true},"sold_stc"],[{soldSTC:true},"sold_stc"],
  [{isSold:true,isSoldStc:true},"sold_stc"],[{displayStatus:"under_offer",status:""},"under_offer"],
  [{underOffer:true},"under_offer"],[{status:"Withdrawn"},"withdrawn"],[{isAvailable:false},"off_market"],
  [{isRemoved:true},"off_market"],[{status:"Off-market"},"off_market"],[{status:"No longer on the market"},"off_market"],
  [{status:"Let agreed"},"let_agreed"],[{availability:"Reserved"},"reserved"]
 ];
 const active={...fixture,id:"active",status:null,isSoldStc:false,isUnderOffer:false,sold:"false",saleHistory:[{status:"sold"}],description:"Sold STC in the past"};
 const items=cases.map(([signals],i)=>({...fixture,id:i+1,...signals}));
 const rows=[...items,active,{...fixture,id:"gone",status:"Removed",price:null,displayAddress:null}];
 const run={status:"SUCCEEDED",id:"run123",defaultDatasetId:"dailyStatus",finishedAt:"2026-12-11T07:01:00Z"};
 const read=async list=>houseTinderListings(env,async url=>{
   if(url.includes("/runs?"))return Response.json({data:{items:[run]}});
   if(url.includes("/records/INPUT"))return Response.json(dailyInput);
   const fields=new URL(url).searchParams.get("fields").split(",");
   for(const [flags] of cases)for(const field of Object.keys(flags))assert.ok(fields.includes(field),field);
   return Response.json(list);
 });
 const snapshot=await read(rows);
 assert.deepEqual(snapshot.listings.map(p=>p.id),["example.com:active"]);
 assert.deepEqual(snapshot.unavailable,[...cases.map(([,status],i)=>({id:"example.com:"+(i+1),status})),{id:"example.com:gone",status:"off_market"}]);
 const allClosed=await read([rows.at(-1)]);
 assert.deepEqual(allClosed.listings,[]);
 assert.equal(allClosed.unavailable.length,1);
});
test("a conflicting duplicate cannot leak back into discovery regardless of row order",()=>{
 const gone={...fixture,status:"Under Offer",price:120000};
 for(const pair of [[gone,fixture],[fixture,gone]]) assert.deepEqual(normalize(pair),[]);
 assert.deepEqual(normalize([{...fixture,status:"For sale",isSold:"false",available:true}]).map(p=>p.id),["example.com:123"]);
});

test("old broad daily run is rejected; 337 and 500 results remain distinguishable",async()=>{
 assert.ok(matchesDailyInput({...dailyInput,debug:false}));
 assert.deepEqual(normalize([850000,1300000].map(price=>({...fixture,id:price,price}))).map(p=>p.price),[850000,1300000]);
 for(const change of [{radiusMiles:"10.0"},{maxItems:250},{minPrice:900000},{maxPrice:1250000},{includeUnavailable:false},{addedWithinDays:"7"},{startUrls:["https://example.com"]}])assert.equal(matchesDailyInput({...dailyInput,...change}),false);
 const run={id:"run123",status:"SUCCEEDED",defaultDatasetId:"dataset123",finishedAt:"2026-12-11T07:01:00Z"};
 let calls=0;
 await assert.rejects(houseTinderListings(env,async url=>{calls++;return Response.json(url.includes("/runs?")?{data:{items:[run]}}:{...dailyInput,radiusMiles:"10.0"});}),e=>e.status===503);
 assert.equal(calls,2);
 for(const n of [337,500]){
  const rows=Array.from({length:n},(_,i)=>({...fixture,id:String(i),...(i===0?{status:"Sold STC"}:{})}));
  const snap=await listingSnapshot(async path=>{assert.ok(path.includes("limit=500"));return rows;},run);
  assert.equal(snap.rawCount,n);assert.equal(snap.listings.length,n-1);assert.equal(snap.unavailable.length,1);assert.equal(snap.capped,n===500);assert.equal(snap.limit,500);
 }
});
