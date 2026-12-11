"use strict";
window.HouseTinderCore = (function coreFactory(){
  const empty=()=>({listings:[],decisions:[],updatedAt:null,capped:false});
  function feed(s, listings, updatedAt, capped=false){
    const fresh=new Map(listings.map(x=>[x.id,x]));
    return {...s,listings,updatedAt,capped,decisions:s.decisions.map(d=>d.choice==="like"&&fresh.has(d.id)?{...d,property:fresh.get(d.id)}:d)};
  }
  const unseen=s=>{const seen=new Set(s.decisions.map(x=>x.id));return s.listings.filter(x=>!seen.has(x.id));};
  const likes=s=>s.decisions.filter(x=>x.choice==="like").slice().reverse().map(x=>x.property);
  const superLikeInterval = 24 * 60 * 60 * 1000;
  function withSuperLike(s,decisions,now){
    if (now < s.nextSuperLikeAt) return s;
    return {...s,decisions,nextSuperLikeAt:now+superLikeInterval};
  }
  function starSaved(s,id,now=Date.now()){
    const liked=s.decisions.find(d=>d.id===id && d.choice==="like");
    if (!liked || liked.starred) return s;
    return withSuperLike(s,s.decisions.map(d=>d===liked ? {...d,starred:true,starredAt:now} : d),now);
  }
  function decide(s,p,choice,now=Date.now()){
    if (!p || !["pass","like","super-like"].includes(choice) || s.decisions.some(d=>d.id===p.id)) return s;
    const decision = {id:p.id, choice:choice==="pass" ? "pass" : "like", at:new Date(now).toISOString()};
    if (decision.choice==="like") decision.property=p;
    if (choice==="super-like") return withSuperLike(s,[...s.decisions,{...decision,starred:true,starredAt:now}],now);
    return {...s,decisions:[...s.decisions,decision]};
  }
  // A background tab may still be saving an older feed or filter snapshot.
  // Retain awards made since that tab last saw the allowance.
  function keepNewerAwards(local,stored){
    const known=local.nextSuperLikeAt || 0;
    if (!stored || !(stored.nextSuperLikeAt > known)) return local;
    const awards=new Map(stored.decisions.filter(d=>Number.isFinite(d.starredAt) && d.starredAt+superLikeInterval > known).map(d=>[d.id,d]));
    const decisions=local.decisions.map(d=>{
      const newer=awards.get(d.id);
      awards.delete(d.id);
      return newer || d;
    });
    return {...local,nextSuperLikeAt:stored.nextSuperLikeAt,decisions:[...decisions,...awards.values()]};
  }
  function undo(s){return s.decisions.length?{...s,decisions:s.decisions.slice(0,-1)}:s;}
  function remove(s,id){return {...s,decisions:s.decisions.filter(d=>d.id!==id||d.choice!=="like")};}
  function resetPasses(s){return {...s,decisions:s.decisions.filter(d=>d.choice==="like")};}
  // Woking railway station (NaPTAN/UK Passenger Transport WOK), WGS84.
  const STATION={lat:51.318469,lon:-0.556960};
  const dayFormatter=new Intl.DateTimeFormat("en-GB",{timeZone:"Europe/London",year:"numeric",month:"2-digit",day:"2-digit"});
  const displayDate=new Intl.DateTimeFormat("en-GB",{timeZone:"UTC",day:"numeric",month:"short",year:"numeric"});
  function listingAge(value,now=new Date()){
    if(typeof value!=="string"||!/^\d{4}-\d{2}-\d{2}$/.test(value))return null;
    const listed=Date.parse(value+"T00:00:00Z");
    if(!Number.isFinite(listed)||new Date(listed).toISOString().slice(0,10)!==value)return null;
    const p=Object.fromEntries(dayFormatter.formatToParts(now).map(x=>[x.type,x.value]));
    const today=Date.UTC(+p.year,+p.month-1,+p.day);
    const days=(today-listed)/86400000;
    if(days<0)return null;
    return {date:displayDate.format(new Date(listed)),days,relative:days===0?"Today":days===1?"1 day ago":days+" days ago"};
  }
  function hasCoordinates({latitude,longitude}){
    return Number.isFinite(latitude)&&Number.isFinite(longitude)&&Math.abs(latitude)<=90&&Math.abs(longitude)<=180&&(latitude!==0||longitude!==0);
  }
  function mapLocation(p){
    if(hasCoordinates(p))return {query:p.latitude+","+p.longitude,approximate:false};
    const address=String(p.address??"").trim();
    const postal=String(p.postcode||p.outcode||"").trim();
    const compact=s=>s.toUpperCase().replace(/\s/g,"");
    const parts=[address];
    if(postal&&!compact(address).includes(compact(postal)))parts.push(postal);
    const location=parts.filter(Boolean).join(", ");
    return location?{query:location+", UK",approximate:true}:null;
  }
  function distanceMiles(p){
    if(!hasCoordinates(p))return null;
    const {latitude:lat,longitude:lon}=p;
    const rad=x=>x*Math.PI/180;
    const a=Math.sin(rad(lat-STATION.lat)/2)**2+Math.cos(rad(STATION.lat))*Math.cos(rad(lat))*Math.sin(rad(lon-STATION.lon)/2)**2;
    return 3958.7613*2*Math.asin(Math.sqrt(Math.max(0,Math.min(1,a))));
  }
  const norm=s=>String(s??"").normalize("NFKD").replace(/[\u0300-\u036f]/g,"").toLowerCase().replace(/['’]/g,"").replace(/[^a-z0-9]+/g," ").trim();
  function cardLocation(address, localities, compactFallback = false) {
    const full = String(address ?? "").trim();
    const county = /^(?:Surrey|Hampshire|Berkshire|Kent|(?:West |East )?Sussex|Greater London|Buckinghamshire|Oxfordshire|Hertfordshire|Middlesex|England|UK|United Kingdom)$/i;
    const parts = full.split(/[,;]/).map(part=>part.replace(/\b[A-Z]{1,2}\d[A-Z\d]?(?:\s*\d[A-Z]{2})?\s*$/i,"").trim()).filter(part=>part && !county.test(part));
    const fallback = compactFallback ? parts.join(", ") : full;
    if (parts.length < 2) return {area:fallback, street:""};
    const known = parts.findIndex(part=>localities.has(part.toLowerCase()));
    const i = known < 0 ? parts.length - 1 : known;
    if (known < 0 && /\d|\b(?:road|street|lane|avenue|close|drive|way|terrace|crescent)$/i.test(parts[i])) return {area:fallback,street:""};
    const street = i === 0 ? parts.slice(1).filter(part=>!localities.has(part.toLowerCase())) : parts.slice(0,i);
    return {area:parts[i], street:street.join(", ")};
  }
  const fullPostcode=s=>String(s??"").toUpperCase().match(/\b[A-Z]{1,2}\d[A-Z\d]?\s*\d[A-Z]{2}\b/)?.[0].replace(/\s/g,"")||"";
  const validMiles=n=>Number.isFinite(n)&&n>=0&&n<=45;
  function stationDistance(p,index){
    const native=distanceMiles(p);
    if(validMiles(native))return {miles:native,source:"listing coordinates"};
    const postcode=fullPostcode(p.postcode)||fullPostcode(p.address);
    if(postcode&&index?.postcodes&&Object.hasOwn(index.postcodes,postcode)){
      const m=index.postcodes[postcode];if(validMiles(m))return {miles:m,source:"postcode"};
    }
    if(validMiles(p.wokingStationMiles))return {miles:p.wokingStationMiles,source:"listing station distance"};
    const segments=String(p.address??"").split(/[,;·]/).map(s=>norm(s.replace(/^\s*\d+[a-z]?(?:\s*[-–]\s*\d+[a-z]?)?\s+/i,"").replace(/\b[A-Z]{1,2}\d[A-Z\d]?\s*\d[A-Z]{2}\b/gi,""))).filter(Boolean);
    const context=new Set(segments);
    const district=String(p.outcode||postcode.slice(0,-3)||"").toUpperCase().replace(/\s/g,"");
    for(const street of segments){
      if(!index?.roads||!Object.hasOwn(index.roads,street))continue;
      const all=index.roads[street].filter(r=>Array.isArray(r)&&validMiles(r[0]));
      const local=all.filter(r=>r[1]&&context.has(norm(r[1])));
      const byDistrict=all.filter(r=>district&&r[2]===district);
      const intersection=local.filter(r=>district&&r[2]===district);
      const chosen=intersection.length?intersection:local.length&&byDistrict.length?[]:local.length?local:byDistrict.length?byDistrict:district?[]:all;
      if(!chosen.length)continue;
      const vals=chosen.map(r=>r[0]),min=Math.min(...vals),max=Math.max(...vals);
      // Do not choose the nearest of several roads with the same name.
      if(max-min<=0.35)return {miles:(min+max)/2,source:"street estimate"};
      // Multiple candidate street points in a matching locality/district: show
      // their approximate distance span, not a fabricated midpoint.
      if((local.length||byDistrict.length)&&max-min<=3)return {miles:null,minMiles:min,maxMiles:max,source:"street range"};
    }
    return null;
  }
  const DAILY=Object.freeze({radiusMiles:10,minPrice:850000,maxPrice:1300000});
  const RADII=Object.freeze([1,2,3,4,5,6,7,8,9,10,15,20,30,40]);
  const sourceRadii=[1,3,5,10,15,20,30,40];
  const radiusMiles=value=>RADII.includes(value)?value:DAILY.radiusMiles;
  function validSearch(s){
    return RADII.includes(s?.radiusMiles)&&Number.isInteger(s.minPrice)&&Number.isInteger(s.maxPrice)
      &&s.minPrice>=0&&s.maxPrice>0&&s.minPrice<=s.maxPrice&&s.maxPrice<=100000000;
  }
  function priceInput(value){
    const text=String(value??"").trim().replace(/^£\s*/,"");
    if(!/^(?:\d+|\d{1,3}(?:,\d{3})+)$/.test(text))return null;
    const price=Number(text.replaceAll(",",""));
    return Number.isInteger(price)&&price<=100000000?price:null;
  }
  function filters(s){
    if(validSearch(s))return {radiusMiles:s.radiusMiles,minPrice:s.minPrice,maxPrice:s.maxPrice};
    // Older snapshots stored only the local radius.
    return {...DAILY,radiusMiles:Math.min(DAILY.radiusMiles,radiusMiles(s?.radiusMiles))};
  }
  const covers=(source,requested)=>requested.radiusMiles<=source.radiusMiles
    &&requested.minPrice>=source.minPrice&&requested.maxPrice<=source.maxPrice;
  const sameSearch=(a,b)=>covers(a,b)&&covers(b,a);
  function sourceSearch(requested){
    if(!validSearch(requested))throw Error("Invalid search.");
    return {...requested,radiusMiles:sourceRadii.find(r=>r>=requested.radiusMiles)};
  }
  function inRadius(p,radius,index,sourceRadius=DAILY.radiusMiles){
    const limit=radiusMiles(radius);
    // Keep the source's full result set even when some distances are missing.
    if(limit===sourceRadius)return true;
    const distance=stationDistance(p,index);
    return distance!==null&&(distance.maxMiles??distance.miles)<=limit;
  }
  function matches(p,criteria,source,index){
    return p.price>=criteria.minPrice&&p.price<=criteria.maxPrice
      &&inRadius(p,criteria.radiusMiles,index,source.radiusMiles);
  }
  const pricePerSqFt=p=>Number.isFinite(p.price)&&p.price>0&&Number.isFinite(p.sizeSqFt)&&p.sizeSqFt>0?p.price/p.sizeSqFt:null;
  return {cardLocation,mapLocation,empty,feed,unseen,likes,decide,starSaved,keepNewerAwards,undo,remove,resetPasses,listingAge,distanceMiles,stationDistance,pricePerSqFt,DAILY,RADII,radiusMiles,inRadius,filters,validSearch,priceInput,covers,sameSearch,sourceSearch,matches};
})();
