import { ApiError } from "../shared/http.mjs";
import { nearestRailStation } from "./rail-stations.mjs";

// Only listing-level signals count. An earlier sale in saleHistory or a phrase
// in an agent's description says nothing reliable about today's availability.
const statusFields = [
 "status","displayStatus","listingStatus","marketStatus","availability","availabilityStatus","commercialStatus",
 "isSoldStc","isSoldSTC","soldStc","soldSTC","isUnderOffer","underOffer","isSold","sold","isReserved",
 "isWithdrawn","isRemoved","isArchived","isUnavailable","isAvailable","isOffMarket","isLetAgreed"
];
const flag = value => value === true || value === 1 || /^true$/i.test(String(value).trim());
export function listingStatus(row){
 const labels=[row.status,row.displayStatus,row.listingStatus,row.marketStatus,row.availability,row.availabilityStatus,row.commercialStatus]
   .filter(x=>typeof x==="string").map(x=>x.toLowerCase().replace(/[^a-z]/g,""));
 const matches = pattern => labels.some(label=>pattern.test(label));
 if([row.isSoldStc,row.isSoldSTC,row.soldSTC,row.soldStc].some(flag) ||
    matches(/^(?:sstc|soldstc|soldsubjecttocontract|soldsubjecttoconclusionofmissives|soldsubjecttomissives|soldstcm|sstcm)$/))return "sold_stc";
 if(flag(row.isUnderOffer)||flag(row.underOffer)||matches(/^(?:underoffer|offeraccepted|saleagreed)$/))return "under_offer";
 if(flag(row.isSold)||flag(row.sold)||matches(/^(?:sold|salecompleted|propertysold)$/))return "sold";
 if(flag(row.isWithdrawn)||matches(/^(?:withdrawn|withdrawnfrommarket|withdrawnfromthemarket)$/))return "withdrawn";
 if(flag(row.isReserved)||matches(/^reserved$/))return "reserved";
 if(flag(row.isLetAgreed)||matches(/^letagreed$/))return "let_agreed";
 if([row.isRemoved,row.isArchived,row.isUnavailable,row.isOffMarket].some(flag)||row.isAvailable===false||
    matches(/^(?:offmarket|removed|removedbyagent|removedfrommarket|delisted|archived|unavailable|notavailable|nolongeravailable|nolongeron(?:the)?market|inactive|expired|notonmarket|let)$/))return "off_market";
 return "";
}

const normalize = (function normalizeFactory(){
 const strings=(v,max=250)=>typeof v==="string"?v.trim().slice(0,max):"";
 const num=v=>typeof v==="number"&&Number.isFinite(v)?v:typeof v==="string"&&/^-?\d+(?:\.\d+)?$/.test(v.trim())?Number(v):null;
 // Preserve the original listing date, never the date of a reduction.
 const ukDay=new Intl.DateTimeFormat("en-CA",{timeZone:"Europe/London",year:"numeric",month:"2-digit",day:"2-digit"});
 function dayKey(d){const parts=Object.fromEntries(ukDay.formatToParts(d).map(x=>[x.type,x.value]));return parts.year+"-"+parts.month+"-"+parts.day;}
 function validDay(s){if(!/^\d{4}-\d{2}-\d{2}$/.test(s))return null;const n=Date.parse(s+"T00:00:00Z");return Number.isFinite(n)&&new Date(n).toISOString().slice(0,10)===s?s:null;}
 function firstListed(r,today){
  const visible=strings(r.firstVisibleDate,64), candidates=[];
  const day=validDay(visible.slice(0,10));
  if(day&&visible.length===10)candidates.push(day);
  else if(day&&/^\d{4}-\d{2}-\d{2}T\d{2}:\d{2}/.test(visible)&&/(Z|[+-]\d{2}:?\d{2})$/i.test(visible)&&Number.isFinite(Date.parse(visible)))candidates.push(dayKey(new Date(visible)));
  const added=/^Added on\s+(\d{1,2})\/(\d{1,2})\/(\d{4})$/i.exec(strings(r.addedOrReduced,100));
  if(added){const d=validDay(added[3]+"-"+added[2].padStart(2,"0")+"-"+added[1].padStart(2,"0"));if(d)candidates.push(d);}
  // Rightmove's explicit Added date can precede firstVisibleDate.
  return candidates.filter(d=>d>= "1900-01-01"&&d<=today).sort()[0]??null;
 }
 function coordinates(r){
  const lat=num(r.latitude),lon=num(r.longitude);
  // Only valid geographic coordinates; (0,0) is a common missing-data sentinel.
  return lat!==null&&lon!==null&&Math.abs(lat)<=90&&Math.abs(lon)<=180&&(lat!==0||lon!==0)?{latitude:lat,longitude:lon}:{latitude:null,longitude:null};
 }
 function wokingStation(stations){
  if(!Array.isArray(stations))return null;
  const match=stations.find(s=>s&&typeof s.name==="string"&&/^woking(?: railway| train)? station$|^woking$/i.test(s.name.trim())&&(!Array.isArray(s.types)||s.types.includes("NATIONAL_TRAIN")));
  const n=num(match?.distanceMiles);
  return n!==null&&n>=0&&n<=45?n:null;
 }
 function floorArea(r){
  const ft=[r.sizeSqFt,r.floorAreaSqFt,r.squareFeet].map(num).find(n=>n!==null&&n>0);
  if(ft!==undefined)return ft;
  const m=[r.sizeSqM,r.floorAreaSqM,r.squareMeters].map(num).find(n=>n!==null&&n>0);
  return m===undefined?null:m*10.7639104167;
 }
 function safeURL(v){
  if(typeof v!=="string"||v.length>1500)return "";
  // A full scan has thousands of plain image paths on this exact CDN.
  if(/^https:\/\/media\.rightmove\.co\.uk\/[\w./%-]+$/.test(v))return v;
  try{const u=new URL(v);return u.protocol==="https:"&&!u.username&&!u.password?u.href:"";}catch{return "";}
 }
 function links(v,max){return [...new Set((Array.isArray(v)?v:[]).map(x=>safeURL(typeof x==="string"?x:x?.url??x?.src??x?.originalUrl)).filter(Boolean))].slice(0,max);}
 function normalize(rows,{minPrice=DAILY.minPrice,maxPrice=DAILY.maxPrice,allMedia=false}={},unavailable=new Map()){
  if(!Array.isArray(rows))throw Error("Invalid listing dataset");
  const seen=new Set(),result=[],today=dayKey(new Date());let valid=0;
  for(const r of rows){
    if(!r||typeof r!=="object")continue;
    const url=safeURL(r.url??r.propertyUrl??r.listingUrl);
    const id=String(r.id??r.propertyId??r.listingId??"").slice(0,150);
    const address=strings(r.displayAddress??r.address??r.title,240);
    const price=num(typeof r.price==="object"&&r.price!==null?r.price.amount??r.price.value:r.price??r.askingPrice);
    if(!id.trim()||!url)continue;
    const key=new URL(url).hostname.toLowerCase()+":"+id;
    const status=listingStatus(r);
    // Removed listings may have lost their price and address. A duplicate
    // apparently active row must never reintroduce one in the same snapshot.
    if(status){
      valid++;
      if(!unavailable.has(key)||unavailable.get(key)==="off_market")unavailable.set(key,status);
      continue;
    }
    if(!address||price===null)continue;
    valid++;
    if(price<minPrice||price>maxPrice||r.currency&&String(r.currency).toUpperCase()!=="GBP"||["rent","student","lettings"].includes(String(r.listingType??r.channel??"").toLowerCase()))continue;
    if(seen.has(key)||unavailable.has(key))continue;seen.add(key);
    let photos=links(r.images??r.photos??r.imageUrls,allMedia?Infinity:36);if(!photos.length){const first=safeURL(r.imageUrl??r.image??r.mainImage);if(first)photos=[first];}
    const features=Array.isArray(r.keyFeatures)?r.keyFeatures:Array.isArray(r.features)?r.features:[];
    const size=floorArea(r);
    result.push({id:key,url,address,price,type:strings(r.propertySubType??r.propertyType??r.type,70),bedrooms:num(r.bedrooms??r.beds),bathrooms:num(r.bathrooms??r.baths),sizeSqFt:size,firstListedDate:firstListed(r,today),...coordinates(r),postcode:strings(r.postcode,12),outcode:strings(r.outcode,5),wokingStationMiles:wokingStation(r.nearestStations),nearestRailStation:nearestRailStation(r.nearestStations,coordinates(r)),images:photos,floorplans:links(r.floorplans??r.floorPlans,allMedia?Infinity:8),description:strings(r.description??r.summary,8000),features:features.map(x=>strings(x,300)).filter(Boolean).slice(0,24),tenure:strings(typeof r.tenure==="object"?r.tenure?.tenureType:r.tenure,80),agent:strings(r.agentName??r.branch?.displayName??r.branch?.brandName,150)});
  }
  if(rows.length&&!valid)throw Error("The listing source returned no recognisable property records.");
  return result.filter(p=>!unavailable.has(p.id));
 }
 return normalize;
})();
export { normalize };

const root="https://api.apify.com/v2";
export const LIMIT=500;
export const DAILY=Object.freeze({radiusMiles:5,minPrice:850000,maxPrice:1300000});
export function matchesDailyInput(input){
 const blank=v=>v===undefined||v===null||v===""||(Array.isArray(v)&&v.length===0);
 return !!input&&Array.isArray(input.locations)&&input.locations.length===1&&
  String(input.locations[0]).trim().toLowerCase()==="woking"&&
  input.listingType==="buy"&&Number(input.radiusMiles)===5&&
  input.minPrice===DAILY.minPrice&&input.maxPrice===DAILY.maxPrice&&
  input.maxItems===LIMIT&&input.maxItemsPerSearch===LIMIT&&
  input.includeDetails===true&&input.includeUnavailable===true&&input.sort==="newest"&&
  ["startUrls","propertyTypes","mustHave","dontShow","furnishTypes","addedWithinDays","maxBedrooms"].every(k=>blank(input[k]))&&
  (blank(input.minBedrooms)||input.minBedrooms===0);
}
function fail(status,message){return new ApiError(status,message);}

export function apifyToken(env){
 const token=typeof env.APIFY_API_TOKEN==="string"?env.APIFY_API_TOKEN.trim():"";
 if(!token)throw fail(503,"House Tinder is not connected to Apify yet. Check APIFY_API_TOKEN on the existing Worker.");
 if(!/^[\x21-\x7E]+$/.test(token))throw fail(503,"Apify token has invalid characters. Check the Worker secret.");
 return token;
}

// The daily feed can follow up to two redirects within the Apify API.
// On-demand runs and their datasets always use the original URL.
export function apifyReader(token,fetcher=fetch,{daily=false}={}){
 return async function get(path,stage){
   const controller=new AbortController();
   const timer=setTimeout(()=>controller.abort(),10000);
   try{
     let url=root+path,response;
     for(let hops=0;;hops++){
       try{
         response=await fetcher(url,{method:"GET",headers:{Authorization:"Bearer "+token,Accept:"application/json"},redirect:"manual",signal:controller.signal});
       }catch{
         if(controller.signal.aborted)throw fail(504,"Apify timed out while reading "+stage+". Your saved houses are unchanged.");
         throw fail(502,"Apify network request failed while reading "+stage+". Your saved houses are unchanged.");
       }
       if(response.status<300||response.status>=400)break;
       const location=response.headers.get("Location");
       let next;
       try{if(location)next=new URL(location,url);}catch{}
       if(!daily||hops>=2||!next||next.origin!=="https://api.apify.com"||next.username||next.password||!next.pathname.startsWith("/v2/"))throw fail(502,"Apify returned an unexpected redirect while reading "+stage+".");
       url=next.href;
     }
     if(response.status===401)throw fail(503,"Apify rejected the API token (401) while reading "+stage+". Check APIFY_API_TOKEN.");
     if(stage==="daily run input"&&(response.status===403||response.status===404))
       throw fail(503,"Apify could not read the daily run input ("+response.status+"). Check read access to the run’s default key-value store.");
     if(response.status===403)throw fail(503,"Apify denied read access (403) to "+stage+". Check the token's read permissions.");
     if(response.status===404&&!daily)throw fail(410,"This search is no longer available in Apify. Your saved homes are unchanged.");
     if(response.status===404)throw fail(503,stage==="task runs"?"Apify task not found (404). Check HOUSE_TINDER_TASK_ID and task access.":"Apify listing dataset not found (404). Check dataset read access.");
     if(response.status===402)throw fail(503,"Apify usage limit reached. Check Billing. Your saved houses are unchanged.");
     if(response.status===429)throw fail(503,"Apify rate limited the request (429). Try refreshing later.");
     if(!response.ok)throw fail(502,"Apify returned HTTP "+response.status+" while reading "+stage+".");
     try{return await response.json();}catch{
       if(controller.signal.aborted)throw fail(504,"Apify timed out while reading "+stage+". Your saved houses are unchanged.");
       throw fail(502,"Apify returned invalid JSON while reading "+stage+".");
     }
   }finally{clearTimeout(timer);}
 };
}

export async function houseTinderListings(env,fetcher=fetch){
 const task=typeof env.HOUSE_TINDER_TASK_ID==="string"?env.HOUSE_TINDER_TASK_ID.trim():"";
 if(!/^[A-Za-z0-9_~.-]{3,150}$/.test(task))throw fail(503,"House Tinder is not connected to Apify yet. Check APIFY_API_TOKEN and HOUSE_TINDER_TASK_ID on the existing Worker.");
 const get=apifyReader(apifyToken(env),fetcher,{daily:true});
 // Use the ordinary paginated task-runs endpoint instead of the last-run
 // convenience endpoint. This needs only task/run read access.
 const meta=await get("/actor-tasks/"+encodeURIComponent(task)+"/runs?status=SUCCEEDED&desc=1&limit=1","task runs");
 if(!Array.isArray(meta?.data?.items))throw fail(502,"Apify returned an unexpected task-runs response.");
 const run=meta.data.items[0];
 if(!run)throw fail(503,"No successful Apify task run was found. Complete the first run.");
 // Validate the completed run input, not today's mutable task settings.
 if(typeof run.id!=="string"||!/^[A-Za-z0-9_-]{1,100}$/.test(run.id))throw fail(502,"Missing daily run ID.");
 // The saved task has its own read permission. Use the same run's storage
 // IDs for both reads without assuming permission to list the entire Actor.
 const store=run.defaultKeyValueStoreId;
 if(store!=null&&(typeof store!=="string"||!/^[A-Za-z0-9_-]{1,100}$/.test(store)))throw fail(502,"Invalid daily input store ID.");
 const inputPath=store?"/key-value-stores/"+store:"/actor-runs/"+run.id+"/key-value-store";
 const input=await get(inputPath+"/records/INPUT","daily run input");
 if(!matchesDailyInput(input))throw fail(503,"Update and run the saved Woking task: 5 miles, £850k–£1.3m, 500 properties, include Sold STC.");
 return listingSnapshot(get,run,DAILY);
}

export async function listingSnapshot(get,run,search){
 if(run.status!=="SUCCEEDED"||typeof run.defaultDatasetId!=="string"||!/^[A-Za-z0-9_-]{1,100}$/.test(run.defaultDatasetId)||!Number.isFinite(Date.parse(run.finishedAt)))throw fail(502,"No valid completed listing run was found.");
 const fields="id,propertyId,listingId,url,propertyUrl,listingUrl,displayAddress,address,title,price,askingPrice,currency,listingType,channel,"+statusFields.join(",")+",propertySubType,propertyType,type,bedrooms,beds,bathrooms,baths,sizeSqFt,floorAreaSqFt,squareFeet,sizeSqM,floorAreaSqM,squareMeters,firstVisibleDate,addedOrReduced,latitude,longitude,postcode,outcode,nearestStations,images,photos,imageUrls,imageUrl,image,mainImage,floorplans,floorPlans,description,summary,keyFeatures,features,tenure,agentName,branch";
 const rows=await get("/datasets/"+encodeURIComponent(run.defaultDatasetId)+"/items?clean=true&limit="+LIMIT+"&fields="+encodeURIComponent(fields),"listing dataset");
 const unavailable=new Map();
 let listings;
 try{listings=normalize(Array.isArray(rows)?rows.slice(0,LIMIT):rows,search,unavailable);}catch{throw fail(502,"The Apify dataset has an unexpected format. Your previous feed is unchanged.");}
 return {listings,unavailable:Array.from(unavailable,([id,status])=>({id,status})),updatedAt:new Date(run.finishedAt).toISOString(),capped:rows.length>=LIMIT,rawCount:Math.min(rows.length,LIMIT),limit:LIMIT,search:search||DAILY};
}
