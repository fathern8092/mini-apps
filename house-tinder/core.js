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
  return {empty,feed,unseen,likes,decide,undo,remove,resetPasses};
})();
