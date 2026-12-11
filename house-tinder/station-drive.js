"use strict";
// Discover, Likes and Property Details share the same live route format.
// Route results are view state, never a listing, persistent cache or saved history.
window.StationDrive = (function () {
  function origin(p) {
    const miles = window.HouseTinderCore.distanceMiles(p);
    if (miles !== null && miles <= 45) return {latitude:p.latitude,longitude:p.longitude};
    const text = value => typeof value === "string" ? value.trim() : "";
    const address = text(p.address), postcode = text(p.postcode), outcode = text(p.outcode);
    return address || postcode ? {address,postcode,outcode} : null;
  }
  function describe(route) {
    const {distanceMeters:m, durationSeconds:s, source} = route || {};
    if (!Number.isSafeInteger(m) || m < 0 || m > 300000 ||
        !Number.isFinite(s) || s < 0 || s > 86400 ||
        !["pin","street","postcode"].includes(source)) return null;
    const miles = m < 81 && m > 0 ? "<0.1" : (m / 1609.344).toFixed(1);
    const minutes = s < 30 && s > 0 ? "<1" : Math.round(s / 60);
    const location = source === "pin" ? "Listing pin" : source === "postcode" ? "Postcode estimate" : "Street estimate";
    return {miles,minutes,location,distanceMeters:m};
  }
  // Preserve the two existing private destinations. The third default is a public business address.
  const DEFAULT_DESTINATIONS=[{label:"Nonna & Poppa",address:""},{label:"Toadhall",address:""},{label:"Datapharm",address:"Cassini Court, Randalls Way, Leatherhead, Surrey, KT22 7TW, United Kingdom"}];
  function cardDestinations(saved) {
    return DEFAULT_DESTINATIONS.map((d,i) => {
      const row=Array.isArray(saved)?saved[i]:null;
      const text=(s,max)=>typeof s==="string"?s.trim().slice(0,max):"";
      return {label:text(row?.label,28)||d.label,address:typeof row?.address==="string"?text(row.address,240):d.address};
    });
  }
  // Older saved feed/like snapshots predate nearestRailStation. Identify
  // the station from the existing listing pin and bundled public NaPTAN
  // index, without starting another Apify run or changing stored listings.
  // Only station metadata (not Google route data) is memoised per object.
  const stationMemo=new WeakMap();
  const validRail=s=>s&&typeof s.name==="string"&&s.name.trim()&&s.name.length<=120&&typeof s.id==="string"&&/^910[A-Z0-9]{4,12}$/.test(s.id);
  function railStation(p) {
    if(!p||typeof p!=="object")return null;
    if(validRail(p.nearestRailStation))return p.nearestRailStation;
    const {latitude,longitude}=p;
    const localMiles=window.HouseTinderCore.distanceMiles(p);
    const points=window.HouseTinderRailStations;
    if(localMiles===null||localMiles>45||!Array.isArray(points)||!points.length)return null;
    const cached=stationMemo.get(p);
    if(cached&&cached.latitude===latitude&&cached.longitude===longitude&&cached.points===points)return cached.station;
    const rad=x=>x*Math.PI/180;
    const cos=Math.cos(rad(latitude));
    let min=Infinity,station=null;
    for(const row of points){
      if(!Array.isArray(row)||row.length!==4)continue;
      const [id,name,lat,lon]=row;
      if(!validRail({id,name})||!Number.isFinite(lat)||!Number.isFinite(lon)||Math.abs(lat)>90||Math.abs(lon)>180)continue;
      // Haversine's intermediate value is monotonic in great-circle distance.
      const h=Math.sin(rad(lat-latitude)/2)**2+cos*Math.cos(rad(lat))*Math.sin(rad(lon-longitude)/2)**2;
      if(h<min){min=h;station={id,name,source:"naptan"};}
    }
    stationMemo.set(p,{latitude,longitude,points,station});
    return station;
  }
  function railLabel(p) {
    const s=railStation(p);
    return s?s.name.replace(/\s+(?:(?:railway|rail|train)\s+)?station$/i,"")+" station":"Nearest station";
  }
  function extraPayload(p, addresses) {
    const location=p&&origin(p);
    const station=railStation(p);
    if(!location||!Array.isArray(addresses)||(!addresses.length&&!station)||addresses.length>3)return null;
    return {origin:location,destinations:addresses.slice(),...(station?{stationId:station.id}:{})};
  }
  function describeExtras(body,payload) {
    if(!Array.isArray(body?.routes)||body.routes.length!==payload.destinations.length+(payload.stationId?1:0))return null;
    return body.routes.map(describe);
  }
  function create(request, update, delay = 180, options = {}) {
    const makePayload=options.payload||origin,decode=options.decode||describe;
    const isFailed=options.failed|| (r=>r===null);
    let active;
    function reset() {
      if (!active) return;
      clearTimeout(active.timer);
      active.controller.abort();
      active = null;
    }
    function show(p, addresses) {
      const payload = p && makePayload(p,addresses);
      const id = payload && JSON.stringify([p.id,payload]);
      if (!id) { reset(); update(null); return; }
      if (active?.id === id) { update(active.result); return; }
      reset();
      const entry = active = {id,controller:new AbortController()};
      update(undefined);
      // Skip passing cards and repeated repaints while the feed settles.
      entry.timer = setTimeout(async () => {
        let result = null;
        try { result = decode(await request(payload, entry.controller),payload); }
        catch { /* Keep swipes usable even when the route is unavailable. */ }
        if (active !== entry) return;
        entry.result = result;
        update(result);
      }, delay);
    }
    return {show,reset,failed:()=>!!active&&isFailed(active.result)};
  }
  function createExtras(request,update,delay=180) {
    return create(request,update,delay,{payload:extraPayload,decode:describeExtras,failed:r=>r===null||(Array.isArray(r)&&r.some(x=>x===null))});
  }
  // Keep each request with its rendered card. Promotion must not restart
  // a route. Discard state when a card leaves the live deck.
  function createDeck(request,update,behindDelay=150) {
    const entries=new Map();
    const keyFor=(p,addresses)=>{
      const payload=p&&extraPayload(p,addresses);
      return payload?{key:JSON.stringify([p.id,payload]),payload}:null;
    };
    function discard(key,entry) {
      clearTimeout(entry.timer);
      entries.delete(key);
      entry.controller.abort();
    }
    function reset() {
      for(const [key,entry] of entries)discard(key,entry);
    }
    function result(p,addresses) {
      const info=keyFor(p,addresses);
      return info?entries.get(info.key)?.result:null;
    }
    function start(entry) {
      if(entry.started||entries.get(entry.key)!==entry)return;
      clearTimeout(entry.timer);
      entry.started=true;
      (async()=>{
        let value=null;
        try{value=describeExtras(await request(entry.payload,entry.controller),entry.payload);}
        catch{/* Route errors must not block swiping. */}
        if(entries.get(entry.key)!==entry)return;
        entry.result=value;
        update(entry.property,value);
      })();
    }
    function show(properties,addresses) {
      const wanted=[];
      for(const p of (Array.isArray(properties)?properties:[]).filter(Boolean).slice(0,2)){
        const info=keyFor(p,addresses);
        if(!info){update(p,null);continue;}
        if(!wanted.some(x=>x.key===info.key))wanted.push({...info,property:p});
      }
      for(const [key,entry] of entries)if(!wanted.some(x=>x.key===key))discard(key,entry);
      for(const item of wanted){
        if(!entries.has(item.key))entries.set(item.key,{...item,controller:new AbortController(),started:false,result:undefined});
      }
      for(const [i,item] of wanted.entries()){
        const entry=entries.get(item.key);
        update(item.property,entry.result);
        if(entry.started)continue;
        if(i===0)start(entry);
        else if(entry.timer===undefined)entry.timer=setTimeout(()=>start(entry),behindDelay);
      }
    }
    const unsuccessful=entry=>entry.result===null||(Array.isArray(entry.result)&&entry.result.some(x=>x===null));
    function retryFailed() {
      for(const [key,entry] of entries)if(unsuccessful(entry))discard(key,entry);
    }
    return {show,result,reset,retryFailed,failed:()=>[...entries.values()].some(unsuccessful)};
  }
  // Likes shares a route between its list, matrix and detail view for one visit.
  function createShortlist(request, update) {
    const results = new Map();
    let wanted = [], active = null, blocked = false;
    function info(property, addresses) {
      const payload = extraPayload(property, addresses);
      return payload && {property, payload, key:JSON.stringify([property.id,payload])};
    }
    function result(property, addresses) {
      const item = info(property,addresses);
      if (!item) return null;
      return results.has(item.key) ? results.get(item.key) : blocked ? null : undefined;
    }
    async function next() {
      if (active || blocked) return;
      const item = wanted.find(item => !results.has(item.key));
      if (!item) return;
      const controller = active = new AbortController();
      let value = null;
      try {
        value = describeExtras(await request(item.payload,controller),item.payload);
      } catch (error) {
        if (controller !== active) return;
        // An account or quota failure affects every remaining home.
        blocked = [401,403,404,429,503].includes(error.status) || error instanceof TypeError;
      }
      if (controller !== active) return;
      results.set(item.key,value);
      active = null;
      update(item.property);
      next();
    }
    function show(properties, addresses) {
      wanted = properties.map(p=>info(p,addresses)).filter(Boolean);
      next();
    }
    function reset() {
      wanted = [];
      active?.abort();
      active = null;
      blocked = false;
      results.clear();
    }
    return {show,result,reset};
  }
  return {create,createExtras,createDeck,createShortlist,origin,describe,cardDestinations,extraPayload,describeExtras,railStation,railLabel};
})();
