"use strict";
window.HouseTinderCore = (function coreFactory(){
  const empty=()=>({listings:[],decisions:[],updatedAt:null,capped:false});
  const marketNames = Object.freeze({
    sold:"Sold", sold_stc:"Sold STC", under_offer:"Under offer", withdrawn:"Withdrawn",
    reserved:"Reserved", let_agreed:"Let agreed", off_market:"Off market", missing:"Not in latest results"
  });
  const validUnavailable = rows => rows === undefined || (Array.isArray(rows) && rows.length<=500 &&
    rows.every(x=>typeof x?.id==="string" && x.id && typeof x.status==="string" &&
      x.status!=="missing" && Object.hasOwn(marketNames,x.status)));
  const marked = (s,id) => !!s.offMarket?.some(p=>p.id===id);
  function markOffMarket(s,p){
    if(!p || marked(s,p.id))return s;
    return {...s,offMarket:[...(s.offMarket||[]),{id:p.id,address:p.address,price:p.price}]};
  }
  function clearMark(s,id){
    return {...s,offMarket:(s.offMarket||[]).filter(p=>p.id!==id)};
  }
  function marketLabel(p,s){
    const status=s.market?.[p.id]?.status;
    if(status && status!=="missing")return marketNames[status]||"";
    return marked(s,p.id) ? marketNames.off_market : marketNames[status]||"";
  }
  // A completed search can give positive evidence, or only tell us that a
  // saved ID is missing. Compare with the original search, never local filters.
  function feed(s, listings, updatedAt, capped=false, {unavailable=[],source=DAILY,keepDeck=false}={}){
    const time=Date.parse(updatedAt)||0;
    const previousSource=s.custom||DAILY;
    const previousTime=Date.parse(s.updatedAt)||0;
    const sameSource=sameSearch(source,previousSource);
    if(time && time<previousTime && (sameSource||keepDeck))return s;
    const market=new Map(Object.entries(s.market||{}));
    const fresh=new Map(listings.map(x=>[x.id,x]));
    const saved=new Map(s.decisions.filter(d=>d.choice==="like").map(d=>[d.id,d]));
    const previous=new Set(s.listings.map(p=>p.id));
    const fromDaily=new Set(s.dailyIds||[]);
    const lastSeen=id=>Math.max(saved.get(id)?.seenAt||0,previous.has(id)?previousTime:0);
    for(const [id,record] of market){
      // Only a newer active result can reverse a confirmed closure.
      if(time>record.time && (fresh.has(id) || (record.status==="missing" && !saved.has(id) && !previous.has(id))))market.delete(id);
    }
    for(const {id,status} of unavailable){
      if(time>=lastSeen(id) && time>=(market.get(id)?.time||0))market.set(id,{status,time});
    }
    for(const id of market.keys())fresh.delete(id);
    function noteAbsence(p,seenSearch){
      if(!updatedAt || fresh.has(p.id) || market.has(p.id) || time<lastSeen(p.id))return;
      // A wider search can actually include fewer of the original homes
      // when capped. Only compare like-for-like searches or known daily IDs.
      const comparable=seenSearch ? sameSearch(source,seenSearch) :
        source===DAILY && (distanceMiles(p)??previousSource.radiusMiles)<=DAILY.radiusMiles;
      if((comparable || (source===DAILY && fromDaily.has(p.id))) &&
         p.price>=source.minPrice && p.price<=source.maxPrice)
        market.set(p.id,{status:"missing",time});
    }
    // Cover recently removed Likes (Undo), passes and pending cards too.
    for(const p of s.listings)if(!saved.has(p.id))noteAbsence(p,previousSource);
    const decisions=s.decisions.map(d=>{
      if(d.choice!=="like" || !d.property || time<lastSeen(d.id))return d;
      if(fresh.has(d.id))return {...d,property:fresh.get(d.id),seenAt:time,seenSearch:source};
      noteAbsence(d.property,d.seenSearch || (previous.has(d.id) ? previousSource : null));
      return d;
    });
    // Keep a one-off search separate. The daily run can still retire reported
    // closures and refresh matching likes without launching another Actor.
    let deck=keepDeck?s.listings:listings;
    if(market.size)deck=deck.filter(p=>!market.has(p.id));
    const snapshot=keepDeck?{}:{updatedAt,capped};
    const daily=source===DAILY && updatedAt ? {dailyIds:[...fresh.keys()]} : {};
    return {...s,...snapshot,...daily,listings:deck,decisions,market:Object.fromEntries(market)};
  }
  const unseen=s=>{
    const seen=new Set(s.decisions.map(x=>x.id));
    for(const home of s.offMarket||[])seen.add(home.id);
    return s.listings.filter(x=>!seen.has(x.id)&&!s.market?.[x.id]);
  };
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
    if (decision.choice==="like") {
      decision.property=p;
      decision.seenSearch=s.custom||DAILY;
      decision.seenAt=Date.parse(s.updatedAt)||0;
    }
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
  const ukClock=new Intl.DateTimeFormat("en-GB",{timeZone:"Europe/London",hourCycle:"h23",hour:"2-digit",minute:"2-digit"});
  function dailyDue(latest,now=Date.now()){
    if(ukClock.format(now)<"07:05")return false;
    const completed=Date.parse(latest);
    return !Number.isFinite(completed) || dayFormatter.format(now)!==dayFormatter.format(completed) || ukClock.format(completed)<"07:00";
  }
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
  const DAILY=Object.freeze({radiusMiles:5,minPrice:900000,maxPrice:1250000});
  const RADII=Object.freeze([1,2,3,4,5]);
  const sourceRadii=[1,3,5];
  const radiusMiles=value=>RADII.includes(value)?value:DAILY.radiusMiles;
  function validSearch(s){
    return RADII.includes(s?.radiusMiles)&&Number.isInteger(s.minPrice)&&Number.isInteger(s.maxPrice)
      &&s.minPrice>=DAILY.minPrice&&s.minPrice<=s.maxPrice&&s.maxPrice<=DAILY.maxPrice;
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
  // The cutover discards both old search histories, retaining only preferences.
  function resetSearchData(previous,defaults){
    const next={...defaults,live:empty(),demo:feed(empty(),defaults.demo.listings,null),mode:"live"};
    for(const k of ["destinations","cardDestinations","driveTo"])if(previous?.[k]!==undefined)next[k]=previous[k];
    return next;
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
  return {cardLocation,mapLocation,empty,feed,resetSearchData,dailyDue,validUnavailable,marketLabel,marked,markOffMarket,clearMark,unseen,likes,decide,starSaved,keepNewerAwards,undo,remove,resetPasses,listingAge,distanceMiles,stationDistance,pricePerSqFt,DAILY,RADII,radiusMiles,inRadius,filters,validSearch,priceInput,covers,sameSearch,sourceSearch,matches};
})();
