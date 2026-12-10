import test from "node:test";
import assert from "node:assert/strict";
import worker from "./worker.mjs";
import { normalize, houseTinderListings } from "./tasks/house-tinder.mjs";
const token="private-access-code-test-12345";
const env={SCAN_TOKEN:token,APIFY_API_TOKEN:"not-a-real-key",HOUSE_TINDER_TASK_ID:"test-task"};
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
 const calls=[];const mock=async(url,options)=>{calls.push({url,method:options.method,auth:options.headers.Authorization});return Response.json(calls.length===1?{data:{status:"SUCCEEDED",defaultDatasetId:"dataset123",finishedAt:"2026-12-10T06:00:00Z"}}:[fixture]);};
 const data=await houseTinderListings(env,mock);assert.equal(data.listings.length,1);assert.equal(data.updatedAt,"2026-12-10T06:00:00.000Z");assert.equal(calls.length,2);assert.ok(calls.every(c=>c.method==="GET"&&c.auth==="Bearer "+env.APIFY_API_TOKEN&&!c.url.includes(env.APIFY_API_TOKEN)));assert.match(calls[0].url,/status=SUCCEEDED/);
});
test("no successful run and malformed responses fail without claiming empty listing feed",async()=>{
 await assert.rejects(houseTinderListings(env,async()=>new Response(null,{status:404})),e=>e.status===503);
 await assert.rejects(houseTinderListings(env,async()=>Response.json({data:{status:"FAILED"}})),e=>e.status===502);
});
