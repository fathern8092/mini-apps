const normalize = (function normalizeFactory(){
 const strings=(v,max=250)=>typeof v==="string"?v.trim().slice(0,max):"";
 const num=v=>typeof v==="number"&&Number.isFinite(v)?v:typeof v==="string"&&/^\d+(\.\d+)?$/.test(v.trim())?Number(v):null;
 function safeURL(v){if(typeof v!=="string"||v.length>1500)return "";try{const u=new URL(v);return u.protocol==="https:"&&!u.username&&!u.password?u.href:"";}catch{return "";}}
 function links(v,max){return [...new Set((Array.isArray(v)?v:[]).map(x=>safeURL(typeof x==="string"?x:x?.url??x?.src??x?.originalUrl)).filter(Boolean))].slice(0,max);}
 function normalize(rows){
  if(!Array.isArray(rows))throw Error("Invalid listing dataset");
  const seen=new Set(),result=[];let valid=0;
  for(const r of rows){
    if(!r||typeof r!=="object")continue;
    const url=safeURL(r.url??r.propertyUrl??r.listingUrl);
    const id=String(r.id??r.propertyId??r.listingId??"").slice(0,150);
    const address=strings(r.displayAddress??r.address??r.title,240);
    const price=num(typeof r.price==="object"&&r.price!==null?r.price.amount??r.price.value:r.price??r.askingPrice);
    if(!id||!url||!address||price===null)continue;
    valid++;
    if(price<850000||price>1300000||r.currency&&String(r.currency).toUpperCase()!=="GBP"||["rent","student","lettings"].includes(String(r.listingType??r.channel??"").toLowerCase())||r.isSoldStc===true||r.soldSTC===true||/sold stc|let agreed|under offer/i.test(String(r.status??r.displayStatus??"")))continue;
    const key=new URL(url).hostname.toLowerCase()+":"+id;if(seen.has(key))continue;seen.add(key);
    let photos=links(r.images??r.photos??r.imageUrls,36);if(!photos.length){const first=safeURL(r.imageUrl??r.image??r.mainImage);if(first)photos=[first];}
    const features=Array.isArray(r.keyFeatures)?r.keyFeatures:Array.isArray(r.features)?r.features:[];
    const size=num(r.sizeSqFt??r.floorAreaSqFt??r.squareFeet);
    result.push({id:key,url,address,price,type:strings(r.propertySubType??r.propertyType??r.type,70),bedrooms:num(r.bedrooms??r.beds),bathrooms:num(r.bathrooms??r.baths),sizeSqFt:size&&size>0?Math.round(size):null,images:photos,floorplans:links(r.floorplans??r.floorPlans,8),description:strings(r.description??r.summary,8000),features:features.map(x=>strings(x,300)).filter(Boolean).slice(0,24),tenure:strings(typeof r.tenure==="object"?r.tenure?.tenureType:r.tenure,80),agent:strings(r.agentName??r.branch?.displayName??r.branch?.brandName,150)});
  }
  if(rows.length&&!valid)throw Error("The listing source returned no recognisable property records.");
  return result;
 }
 return normalize;
})();
export { normalize };

const root="https://api.apify.com/v2";
const LIMIT=250;
function fail(status,message){return Object.assign(new Error(message),{status});}
export async function houseTinderListings(env,fetcher=fetch){
 const token=env.APIFY_API_TOKEN,task=env.HOUSE_TINDER_TASK_ID;
 if(typeof token!=="string"||!token||typeof task!=="string"||!/^[A-Za-z0-9_~.-]{3,150}$/.test(task))throw fail(503,"House Tinder is not connected to Apify yet. Set APIFY_API_TOKEN and HOUSE_TINDER_TASK_ID on the existing Worker.");
 async function get(path){
   let response;
   try{response=await fetcher(root+path,{method:"GET",headers:{Authorization:"Bearer "+token,Accept:"application/json"},redirect:"error",signal:AbortSignal.timeout(10000)});}catch{throw fail(502,"Apify could not be reached. Your saved houses are unchanged.");}
   if(response.status===404)throw fail(503,"No successful Apify task run was found. Check the task ID and complete its first run.");
   if(response.status===401||response.status===403)throw fail(503,"Apify credentials or task access were rejected. Check the Worker secrets.");
   if(!response.ok)throw fail(502,"Apify returned an error. Your saved houses are unchanged.");
   try{return await response.json();}catch{throw fail(502,"Apify returned invalid JSON.");}
 }
 const meta=await get("/actor-tasks/"+encodeURIComponent(task)+"/runs/last?status=SUCCEEDED");
 const run=meta?.data;
 if(run?.status!=="SUCCEEDED"||!run.defaultDatasetId||!/^[A-Za-z0-9_-]{1,100}$/.test(run.defaultDatasetId)||!Number.isFinite(Date.parse(run.finishedAt)))throw fail(502,"No valid completed listing run was found.");
 const fields="id,propertyId,listingId,url,propertyUrl,listingUrl,displayAddress,address,title,price,askingPrice,currency,listingType,channel,status,displayStatus,isSoldStc,soldSTC,propertySubType,propertyType,type,bedrooms,beds,bathrooms,baths,sizeSqFt,floorAreaSqFt,squareFeet,images,photos,imageUrls,imageUrl,image,mainImage,floorplans,floorPlans,description,summary,keyFeatures,features,tenure,agentName,branch";
 const rows=await get("/datasets/"+encodeURIComponent(run.defaultDatasetId)+"/items?clean=true&limit="+LIMIT+"&fields="+encodeURIComponent(fields));
 let listings;
 try{listings=normalize(rows);}catch{throw fail(502,"The Apify dataset has an unexpected format. Your previous feed is unchanged.");}
 return {listings,updatedAt:new Date(run.finishedAt).toISOString(),capped:rows.length>=LIMIT};
}
