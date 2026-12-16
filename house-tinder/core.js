"use strict";
(typeof window === "undefined" ? globalThis : window).HouseTinderCore = (function coreFactory(){
  const empty=()=>({listings:[],decisions:[],updatedAt:null,capped:false});
  const marketNames = Object.freeze({
    sold:"Sold", sold_stc:"Sold STC", under_offer:"Under offer", withdrawn:"Withdrawn",
    reserved:"Reserved", let_agreed:"Let agreed", off_market:"Off market", removed:"Off market", missing:"Availability unconfirmed"
  });
  const validId=id=>typeof id==="string"&&id.trim().length>0;
  function validUnavailable(rows,seen=new Set()){
    return Array.isArray(rows)&&rows.every(row=>{
      if(!validId(row?.id)||seen.has(row.id)||typeof row.status!=="string"||!Object.hasOwn(marketNames,row.status))return false;
      seen.add(row.id);
      return true;
    });
  }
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
  // The Worker merges the change log. Even when inventory is uncertain the
  // browser requires the entire deck, never an individual day's change list.
  const catalogueAgeLimit=36*3600000, previousAgeLimit=7*86400000;
  function recent(updatedAt,now=Date.now(),limit=catalogueAgeLimit){
    const age=now-Date.parse(updatedAt);
    return typeof updatedAt==="string"&&age>=-5*60000&&age<limit;
  }
  function catalogueSince(s,now=Date.now()){
    const fresh=s.previousFeed?recent(s.reconciliation?.verifiedAt??s.updatedAt,now,previousAgeLimit):recent(s.updatedAt,now);
    return s.source==="monitor" && s.capped===false && s.listings.length && fresh ? s.updatedAt : null;
  }
  function readCatalogue(s,body,now=Date.now(),since=null,allowPrevious=false){
    const previousFeed=body?.previousFeed===true;
    if(previousFeed&&!allowPrevious)throw Error("Could not verify the previous feed.");
    if(body?.warning)throw Error(typeof body.warning==="string"?body.warning.slice(0,220):"The latest property check failed.");
    if(body?.unchanged===true){
      // The same session must still hold the exact verified snapshot requested.
      // A confirmation never extends its freshness or replaces any decisions.
      if(!since||since!==catalogueSince(s,now)||body.updatedAt!==since||body.source!=="monitor"||
          previousFeed!==!!s.previousFeed||Object.keys(body).some(key=>!["unchanged","updatedAt","source","previousFeed"].includes(key)))
        throw Error("Could not verify the saved catalogue. Refresh to check again.");
      return s;
    }
    if(!validSearch(body?.search)||!sameSearch(body.search,DAILY))throw Error("Waiting for the complete Woking search.");
    const {updatedAt,baselineAt,rawCount,lastRunChanges,listings,unavailable,capped,reconciliation}=body;
    if(reconciliation!==undefined){
      const r=reconciliation;
      if(!previousFeed||!r||!recent(r.verifiedAt,now,previousAgeLimit)||
         Date.parse(r.verifiedAt)<Date.parse(baselineAt)||Date.parse(r.verifiedAt)>=Date.parse(updatedAt)||
         ![r.reported,r.entered,r.exited].every(n=>Number.isSafeInteger(n)&&n>=0)||
         !r.reported||r.reported>rawCount||r.entered>r.reported)
        throw Error("The last verified feed is too old or could not be confirmed.");
    }
    if(body.source!=="monitor"||body.complete!==(reconciliation===undefined)||capped!==false||body.limit!==null||
       typeof baselineAt!=="string"||!Number.isFinite(Date.parse(baselineAt))||Date.parse(baselineAt)>Date.parse(updatedAt)||
       !Number.isSafeInteger(lastRunChanges)||lastRunChanges<0){
      throw Error("The property check is incomplete. Please try again later.");
    }
    if(!recent(updatedAt,now,previousFeed?previousAgeLimit:catalogueAgeLimit))throw Error("The feed is out of date. Check again after the next update.");
    const lastSeen=s.dailyAt||(s.custom?null:s.updatedAt);
    if(Date.parse(updatedAt)<Date.parse(lastSeen))throw Error("The feed is older than the last successful check.");
    const seen=new Set();
    if(!Number.isSafeInteger(rawCount)||rawCount<=0||!Array.isArray(listings)||rawCount<listings.length||
       !listings.every(p=>{
         if(!validId(p?.id)||seen.has(p.id)||typeof p.address!=="string"||!p.address.trim()||
           !Number.isFinite(p.price)||p.price<DAILY.minPrice||p.price>DAILY.maxPrice)return false;
         seen.add(p.id);
         return true;
       })||!validUnavailable(unavailable,seen)||!seen.size)
      throw Error("The property feed is empty or invalid. Your saved homes are unchanged.");
    const {custom,job,dailyAt,dailyIds,...previous}=s;
    const state=feed({...previous,updatedAt:lastSeen},listings,updatedAt,capped,{unavailable});
    return {...state,source:"monitor",rawCount,baselineAt,lastRunChanges,reconciliation,previousFeed};
  }
  // The daily catalogue covers every local price and radius filter, including
  // homes originally saved from a narrower one-off search. Absence alone can
  // mean a price moved outside our range. Never infer a sale from that.
  function feed(s,listings,updatedAt,capped=false,{unavailable=[]}={}){
    const time=Date.parse(updatedAt)||0;
    if(time && time<Date.parse(s.updatedAt))return s;
    const market=new Map(unavailable.map(({id,status})=>[id,{status,time}]));
    const fresh=new Map(listings.filter(p=>!market.has(p.id)).map(p=>[p.id,p]));
    const decisions=s.decisions.map(d=>{
      if(d.choice!=="like"||!d.property)return d;
      if(fresh.has(d.id))return {...d,property:fresh.get(d.id),seenAt:time,seenSearch:DAILY};
      if(updatedAt&&!market.has(d.id))market.set(d.id,{status:"missing",time});
      return d;
    });
    return {...s,updatedAt,capped,listings:fresh.size===listings.length?listings:[...fresh.values()],decisions,market:Object.fromEntries(market)};
  }
  function priceMovement(p){
    const previous=p?.previousPrice;
    if(!Number.isFinite(previous)||previous<=0||!Number.isFinite(p.price)||p.price<=0)return null;
    const change=p.price-previous;
    if(change===0 || (p.priceChange!=null&&p.priceChange!==change))return null;
    return {previous,change,at:Number.isFinite(Date.parse(p.priceChangedAt))?p.priceChangedAt:null};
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
      decision.seenSearch=DAILY;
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
  function reconcileStars(before,after,now=Date.now()){
    if(before.decisions===after.decisions)return after;
    const expiry=d=>d.starredAt+superLikeInterval;
    const current=before.decisions.find(d=>d.starred && expiry(d)===before.nextSuperLikeAt);
    if(current&&!after.decisions.some(d=>d.id===current.id&&d.starred))
      return {...after,nextSuperLikeAt:0};
    // Undo a removal only if its allowance hasn't been spent elsewhere.
    const restored=after.decisions.find(d=>d.starred&&expiry(d)>now&&!before.decisions.some(old=>old.id===d.id));
    if(!restored)return after;
    if(before.nextSuperLikeAt>now)return unstar(after,restored.id);
    return {...after,nextSuperLikeAt:expiry(restored)};
  }
  function unstar(s,id){
    return {...s,decisions:s.decisions.map(d=>{
      if(d.id!==id)return d;
      const {starred,starId,starredAt,...like}=d;
      return like;
    })};
  }
  // Preserve rich local or catalogue fields when overlaying a compact server summary.
  function mergeProperty(base, summary) {
    if (!base || base.id !== summary?.id) return summary;
    const merged = {...base};
    for (const [key, value] of Object.entries(summary)) {
      if (value === null || value === undefined) continue;
      if (key === "images") {
        const incoming = Array.isArray(value) ? value.filter(Boolean) : [];
        const existing = Array.isArray(base.images) ? base.images.filter(Boolean) : [];
        if (existing.length > incoming.length && (!incoming.length || existing[0] === incoming[0])) continue;
        if (!incoming.length && existing.length) continue;
      }
      merged[key] = value;
    }
    return merged;
  }
  function undo(s){return s.decisions.length?{...s,decisions:s.decisions.slice(0,-1)}:s;}
  function undoTarget(s,criteria=filters(s),index=null,excludedIds=null){
    const last=s.decisions.at(-1);
    if(!last||excludedIds?.has(last.id)||s.market?.[last.id]||marked(s,last.id))return null;
    const listing=s.listings.find(p=>p.id===last.id);
    if(!listing||!matches(listing,criteria,DAILY,index))return null;
    return last;
  }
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
  // A count difference applies to the whole search. It says nothing about
  // any particular card, and can persist even after a successful update.
  const feedWarningAge=48*3600000;
  function feedNotice(state,now=Date.now()){
    if(!state.previousFeed)return null;
    const check=state.reconciliation;
    if(!recent(state.updatedAt,now,feedWarningAge)){
      return {delayed:true,title:"Update delayed",
        summary:"You’re browsing the last saved feed. Prices and availability may have changed. We’ll show new listings as soon as the update arrives."};
    }
    if(!check)return {delayed:false,title:"Saved feed",summary:"We’ll check for new listings automatically."};
    const gap=state.rawCount-check.reported;
    if(!gap)return {delayed:false,title:"Listing counts match again",
      summary:"The latest changes are in. Sunday’s full search will check that the two lists contain the same homes."};
    return {delayed:false,title:gap===1?"1 extra listing":gap.toLocaleString("en-GB")+" extra listings",
      summary:gap===1
        ?"The latest search found one fewer home than we have on file. It didn’t say which one, so we’ve kept it until Sunday’s full check."
        :"The latest search found fewer homes than we have on file. It didn’t say which ones dropped out, so we’ve kept them until Sunday’s full check."};
  }
  const displayDate=new Intl.DateTimeFormat("en-GB",{timeZone:"UTC",day:"numeric",month:"long",year:"numeric"});
  const shortDate=new Intl.DateTimeFormat("en-GB",{timeZone:"UTC",day:"numeric",month:"short"});
  function listingAge(value,now=new Date()){
    if(typeof value!=="string"||!/^\d{4}-\d{2}-\d{2}$/.test(value)||value<"1900-01-01")return null;
    const listed=Date.parse(value+"T00:00:00Z");
    if(!Number.isFinite(listed)||new Date(listed).toISOString().slice(0,10)!==value)return null;
    const p=Object.fromEntries(dayFormatter.formatToParts(now).map(x=>[x.type,x.value]));
    const today=Date.UTC(+p.year,+p.month-1,+p.day);
    const days=(today-listed)/86400000;
    if(days<0)return null;
    const short=shortDate.format(listed)+(value.slice(0,4)===p.year?"":" "+value.slice(0,4));
    return {date:displayDate.format(listed),short,days,relative:days===0?"Today":days===1?"1 day ago":days+" days ago"};
  }
  function listingDates(p,now=new Date()){
    // Only a dated reduction from the listing counts. priceChangedAt is when
    // the monitor observed a change and can be much later than the event.
    const reduced=listingAge(p.lastReducedDate,now);
    const listed=listingAge(p.firstListedDate,now);
    const bound=reduced&&(!listed||reduced.days>=listed.days);
    const age=bound?reduced:listed;
    const minimum=!!bound||p.listingDateIsMinimum===true;
    // A minimum of zero days tells us nothing about whether the home is new.
    if(!age||(minimum&&!age.days))return {age:null,reduced};
    const relative=minimum?age.days+"+ days ago":age.relative;
    const compact=minimum?relative:age.days?age.days+"d ago":"Today";
    const badge=minimum?"Listed "+relative:age.days?"Added "+compact:"New today";
    const label=(minimum?"Listed by ":"Listed ")+age.date;
    return {age:{...age,minimum,relative,compact,badge,label,fresh:!minimum&&age.days<=7},reduced};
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
  const DAILY=Object.freeze({radiusMiles:5,minPrice:850000,maxPrice:1300000});
  const RADII=Object.freeze([1,2,3,4,5]);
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
  function freshState(demoRows,cardDestinations){
    return {live:empty(),demo:feed(empty(),demoRows,null),mode:"live",
      destinations:[],driveTo:"",cardDestinations,swipeHintSeen:false};
  }
  const covers=(source,requested)=>requested.radiusMiles<=source.radiusMiles
    &&requested.minPrice>=source.minPrice&&requested.maxPrice<=source.maxPrice;
  const sameSearch=(a,b)=>covers(a,b)&&covers(b,a);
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
  // Repricing and editing a listing don't create a new match. A fresh mutual like does.
  function activityKey(row){
    return row.kind==="star"?"star:"+row.starId:JSON.stringify([row.property.id,row.matchedAt]);
  }
  function matchActivity(shared,announced,openedId){
    const known=new Set(announced),seen=[],pending=[];
    for(const row of shared){
      const key=activityKey(row);
      // Upgrade cached matches from versions that didn't include matchedAt.
      const existing=known.has(key)||(row.kind==="match"&&known.has(activityKey({property:row.property})));
      if(existing||row.property.id===openedId||row.property.catalogueStatus!=="available"){
        seen.push(key);
      }else pending.push(row);
      // Undoing a Like back mustn't re-announce the same recommendation.
      if(row.kind==="match"&&row.starId)seen.push("star:"+row.starId);
    }
    return {seen,pending};
  }
  function activityCopy(rows, partnerName = ""){
    const who = partnerName || "Your partner";
    const matches=rows.filter(row=>row.kind==="match").length,stars=rows.length-matches;
    if(matches){
      const title=matches===1?"It’s a match!":matches+" new matches!";
      let summary=matches===1?"You both liked this home.":"You both liked these homes.";
      if(stars)summary+=" "+who+" also sent "+(stars===1?"a Super Like.":stars+" Super Likes.");
      return {title,summary};
    }
    return stars===1?{title:"A Super Like!",summary:who+" Super Liked this home. Like it back to make a match."}:
      {title:stars+" Super Likes!",summary:who+" Super Liked these homes. See which ones you like too."};
  }
  return {reconcileStars,unstar,activityKey,matchActivity,activityCopy,cardLocation,mapLocation,empty,feed,readCatalogue,catalogueSince,recent,catalogueAgeLimit,previousAgeLimit,priceMovement,freshState,dailyDue,feedWarningAge,feedNotice,validUnavailable,marketLabel,marked,markOffMarket,clearMark,unseen,likes,decide,starSaved,keepNewerAwards,mergeProperty,undo,undoTarget,remove,resetPasses,listingAge,listingDates,distanceMiles,stationDistance,pricePerSqFt,DAILY,RADII,radiusMiles,inRadius,filters,validSearch,priceInput,covers,sameSearch,matches};
})();
