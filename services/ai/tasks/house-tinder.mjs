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
 const token=typeof env.APIFY_API_TOKEN==="string"?env.APIFY_API_TOKEN.trim():"";
 const task=typeof env.HOUSE_TINDER_TASK_ID==="string"?env.HOUSE_TINDER_TASK_ID.trim():"";
 if(!token||!/^[A-Za-z0-9_~.-]{3,150}$/.test(task))throw fail(503,"House Tinder is not connected to Apify yet. Check APIFY_API_TOKEN and HOUSE_TINDER_TASK_ID on the existing Worker.");
 if(!/^[\x21-\x7E]+$/.test(token))throw fail(503,"Apify token has invalid characters. Check the Worker secret.");
 // Only GET requests. Follow at most two redirects, exclusively to the same
 // HTTPS API origin and versioned API path. Never forward the token elsewhere.
 async function get(path,stage){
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
       if(hops>=2||!next||next.origin!=="https://api.apify.com"||next.username||next.password||!next.pathname.startsWith("/v2/"))throw fail(502,"Apify returned an unexpected redirect while reading "+stage+".");
       url=next.href;
     }
     if(response.status===401)throw fail(503,"Apify rejected the API token (401) while reading "+stage+". Check APIFY_API_TOKEN.");
     if(response.status===403)throw fail(503,"Apify denied read access (403) to "+stage+". Check the token's read permissions.");
     if(response.status===404)throw fail(503,stage==="task runs"?"Apify task not found (404). Check HOUSE_TINDER_TASK_ID and task access.":"Apify listing dataset not found (404). Check dataset read access.");
     if(response.status===429)throw fail(503,"Apify rate limited the request (429). Try refreshing later.");
     if(!response.ok)throw fail(502,"Apify returned HTTP "+response.status+" while reading "+stage+".");
     try{return await response.json();}catch{
       if(controller.signal.aborted)throw fail(504,"Apify timed out while reading "+stage+". Your saved houses are unchanged.");
       throw fail(502,"Apify returned invalid JSON while reading "+stage+".");
     }
   }finally{clearTimeout(timer);}
 }
 // Use the ordinary paginated task-runs endpoint instead of the last-run
 // convenience endpoint. This needs only task/run read access.
 const meta=await get("/actor-tasks/"+encodeURIComponent(task)+"/runs?status=SUCCEEDED&desc=1&limit=1","task runs");
 if(!Array.isArray(meta?.data?.items))throw fail(502,"Apify returned an unexpected task-runs response.");
 const run=meta.data.items[0];
 if(!run)throw fail(503,"No successful Apify task run was found. Complete the first run.");
 if(run.status!=="SUCCEEDED"||typeof run.defaultDatasetId!=="string"||!/^[A-Za-z0-9_-]{1,100}$/.test(run.defaultDatasetId)||!Number.isFinite(Date.parse(run.finishedAt)))throw fail(502,"No valid completed listing run was found.");
 const fields="id,propertyId,listingId,url,propertyUrl,listingUrl,displayAddress,address,title,price,askingPrice,currency,listingType,channel,status,displayStatus,isSoldStc,soldSTC,propertySubType,propertyType,type,bedrooms,beds,bathrooms,baths,sizeSqFt,floorAreaSqFt,squareFeet,images,photos,imageUrls,imageUrl,image,mainImage,floorplans,floorPlans,description,summary,keyFeatures,features,tenure,agentName,branch";
 const rows=await get("/datasets/"+encodeURIComponent(run.defaultDatasetId)+"/items?clean=true&limit="+LIMIT+"&fields="+encodeURIComponent(fields),"listing dataset");
 let listings;
 try{listings=normalize(rows);}catch{throw fail(502,"The Apify dataset has an unexpected format. Your previous feed is unchanged.");}
 return {listings,updatedAt:new Date(run.finishedAt).toISOString(),capped:rows.length>=LIMIT};
}
