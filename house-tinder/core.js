"use strict";
window.HouseTinderCore = (function coreFactory(){
  const empty=()=>({listings:[],decisions:[],updatedAt:null,capped:false});
  function feed(s, listings, updatedAt, capped=false){
    const fresh=new Map(listings.map(x=>[x.id,x]));
    return {...s,listings,updatedAt,capped,decisions:s.decisions.map(d=>d.choice==="like"&&fresh.has(d.id)?{...d,property:fresh.get(d.id)}:d)};
  }
  const unseen=s=>{const seen=new Set(s.decisions.map(x=>x.id));return s.listings.filter(x=>!seen.has(x.id));};
  const likes=s=>s.decisions.filter(x=>x.choice==="like").slice().reverse().map(x=>x.property);
  function decide(s,p,choice){if(!p||!["pass","like"].includes(choice)||s.decisions.some(d=>d.id===p.id))return s;return {...s,decisions:[...s.decisions,{id:p.id,choice,at:new Date().toISOString(),...(choice==="like"?{property:p}:{})}]};}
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
  function distanceMiles(p){
    const {latitude:lat,longitude:lon}=p;
    if(!Number.isFinite(lat)||!Number.isFinite(lon)||Math.abs(lat)>90||Math.abs(lon)>180||(lat===0&&lon===0))return null;
    const rad=x=>x*Math.PI/180;
    const a=Math.sin(rad(lat-STATION.lat)/2)**2+Math.cos(rad(STATION.lat))*Math.cos(rad(lat))*Math.sin(rad(lon-STATION.lon)/2)**2;
    return 3958.7613*2*Math.asin(Math.sqrt(Math.max(0,Math.min(1,a))));
  }
  const pricePerSqFt=p=>Number.isFinite(p.price)&&p.price>0&&Number.isFinite(p.sizeSqFt)&&p.sizeSqFt>0?p.price/p.sizeSqFt:null;
  return {empty,feed,unseen,likes,decide,undo,remove,resetPasses,listingAge,distanceMiles,pricePerSqFt};
})();
