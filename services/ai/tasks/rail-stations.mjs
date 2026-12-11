import points from "./rail-stations-data.mjs";

// DfT NaPTAN, active RLY access points, OGL v3. Resolve route targets
// to public station coordinates rather than ambiguous station names.
const byId=new Map(points.map(([id,name,latitude,longitude])=>[id,{id,name,latitude,longitude}]));
const rad=x=>x*Math.PI/180;
function distance(a,b){
 const h=Math.sin(rad(b.latitude-a.latitude)/2)**2+Math.cos(rad(a.latitude))*Math.cos(rad(b.latitude))*Math.sin(rad(b.longitude-a.longitude)/2)**2;
 return 3958.7613*2*Math.asin(Math.sqrt(Math.max(0,Math.min(1,h))));
}
const validPin=p=>Number.isFinite(p?.latitude)&&Number.isFinite(p?.longitude)&&Math.hypot((p.latitude-51.318469)*69,(p.longitude+.556960)*43.2)<=45;
const norm=s=>String(s??"").toLowerCase().replace(/\s+(?:(?:railway|rail|train)\s+)?station$/i,"").replace(/&/g," and ").replace(/['’]/g,"").replace(/[^a-z0-9]+/g," ").trim();
const names=new Map();
for(const s of byId.values()){
 for(const key of new Set([norm(s.name),norm(s.name.replace(/\s*\([^)]*\)\s*$/,""))])){
  if(!names.has(key))names.set(key,[]);
  names.get(key).push(s);
 }
}
export function railStationById(id){return typeof id==="string"?byId.get(id)||null:null;}
export function nearestRailStation(stations,pin){
 const point=validPin(pin)?pin:null;
 const candidates=(Array.isArray(stations)?stations:[]).filter(s=>s&&Array.isArray(s.types)&&s.types.includes("NATIONAL_TRAIN")&&typeof s.name==="string"&&s.name.length<=120&&s.distanceMiles!==null&&s.distanceMiles!==""&&["number","string"].includes(typeof s.distanceMiles)&&Number.isFinite(Number(s.distanceMiles))&&Number(s.distanceMiles)>=0&&Number(s.distanceMiles)<=45).sort((a,b)=>Number(a.distanceMiles)-Number(b.distanceMiles));
 const nearest=candidates[0];
 if(nearest){
  const found=names.get(norm(nearest.name))||[];
  const ordered=point?[...found].sort((a,b)=>distance(point,a)-distance(point,b)):found;
  // Do not guess between identical names without a property location.
  const s=ordered.length===1||point&&ordered.length?ordered[0]:null;
  if(s&&(!point||distance(point,s)<=Math.max(2,Number(nearest.distanceMiles)+2))){
   return {id:s.id,name:s.name,source:"listing"};
  }
 }
 if(!point)return null;
 let best=null,min=Infinity;
 for(const s of byId.values()){
  const d=distance(point,s);
  if(d<min){best=s;min=d;}
 }
 return best?{id:best.id,name:best.name,source:"naptan"}:null;
}
