"use strict";
window.HouseTinderDemo = [{"id":"demo-1","price":995000,"address":"Horsell · Example property","type":"Detached","bedrooms":4,"bathrooms":2,"sizeSqFt":1850,"images":["demo-1.svg","demo-2.svg"],"floorplans":[],"description":"Fictional example of a four-bedroom family home. The artwork and details are illustrative, not a real listing.","features":["Illustrative garden","Illustrative open-plan living"],"latitude":51.333,"longitude":-0.572,"firstListedDate":"2026-12-04","tenure":"Freehold"},{"id":"demo-2","price":1150000,"address":"Pyrford · Example property","type":"Detached","bedrooms":5,"bathrooms":3,"sizeSqFt":2450,"images":["demo-2.svg"],"floorplans":[],"description":"Fictional example for testing the shortlist. No real property is represented.","features":["Illustrative driveway"],"latitude":51.303,"longitude":-0.501,"firstListedDate":"2026-11-27","tenure":"Freehold"},{"id":"demo-3","price":875000,"address":"West Byfleet · Example property","type":"Semi-detached","bedrooms":3,"bathrooms":2,"sizeSqFt":1400,"images":["demo-3.svg"],"floorplans":[],"description":"Fictional example. Connect an authorised listing feed to see actual houses.","features":[],"latitude":51.337,"longitude":-0.505,"firstListedDate":"2026-12-09","tenure":"Freehold"}];
(function appBootstrap(){
 const C=window.HouseTinderCore,main=document.getElementById("main"),ctx=document.getElementById("context"),dialog=document.getElementById("details"),toast=document.getElementById("toast");
 let geodata=null, locating=true;
 const demoRows=window.HouseTinderDemo;const format=new Intl.NumberFormat("en-GB",{style:"currency",currency:"GBP",maximumFractionDigits:0});
 let data={live:C.empty(),demo:C.feed(C.empty(),demoRows,null),mode:"live"},screen="discover",photo=0,loading=false,message="",lastFetch=0,db=null,storageOK=true,ready=false,toastTimer,swipe=null,detailsId=null,saveChain=Promise.resolve();
 const mode=()=>data.mode, S=()=>data[mode()], isDemo=()=>mode()==="demo";
 const radius=()=>C.radiusMiles(S().radiusMiles);
 const miles=n=>n+(n===1?" mile":" miles");
 function pending(){
   const homes=C.unseen(S()),limit=radius();
   return limit===C.MAX_RADIUS?homes:homes.filter(p=>C.inRadius(p,limit,geodata));
 }
 // A postcode match may arrive during a gesture. Act on the card that's on screen.
 const current=()=>lookup(main.querySelector("#swipe-card")?.dataset.id);
 const esc=x=>String(x??"").replace(/[&<>"']/g,c=>({"&":"&amp;","<":"&lt;",">":"&gt;",'"':"&quot;","'":"&#39;"}[c]));
 const money=n=>Number.isFinite(n)?format.format(n):"Price unavailable";
 function safeURL(x,allowDemo=false){if(typeof x!=="string")return "";if(allowDemo&&/^demo-[123]\.svg$/.test(x))return x;try{const u=new URL(x);return u.protocol==="https:"&&!u.username&&!u.password?u.href:"";}catch{return "";}}
 const pics=(p,field="images")=>Array.isArray(p?.[field])?p[field].map(x=>safeURL(x,isDemo())).filter(Boolean):[];
 const active=p=>S().listings.some(x=>x.id===p.id);
 function notify(t){toast.textContent=t;toast.hidden=false;clearTimeout(toastTimer);toastTimer=setTimeout(()=>toast.hidden=true,2500);}
 function setState(s){data[mode()]=s;persist();}
 async function initDB(){
   try{
    db=await new Promise((resolve,reject)=>{const req=indexedDB.open("house-tinder-v1",1);req.onupgradeneeded=()=>req.result.createObjectStore("state");req.onsuccess=()=>resolve(req.result);req.onerror=()=>reject(req.error);req.onblocked=()=>reject(Error("Storage blocked"));});
    const stored=await new Promise((resolve,reject)=>{const tx=db.transaction("state","readonly"),r=tx.objectStore("state").get("app");r.onsuccess=()=>resolve(r.result);r.onerror=()=>reject(r.error);});
    if(stored?.live&&Array.isArray(stored.live.listings)&&Array.isArray(stored.live.decisions))data.live=stored.live;
    if(stored?.demo&&Array.isArray(stored.demo.decisions))data.demo=C.feed(stored.demo,demoRows,null);
    if(stored?.mode==="demo")data.mode="demo";
   }catch{storageOK=false;}
 }
 function persist(){
   if(!db){storageOK=false;return;}
   const copy=JSON.parse(JSON.stringify(data));saveChain=saveChain.catch(()=>{}).then(()=>new Promise((resolve,reject)=>{const tx=db.transaction("state","readwrite");tx.objectStore("state").put(copy,"app");tx.oncomplete=resolve;tx.onerror=()=>reject(tx.error);tx.onabort=()=>reject(tx.error); })).catch(()=>{storageOK=false;render();notify("Could not save on this device.");});
 }
 function facts(p){return [Number.isFinite(p.bedrooms)?p.bedrooms+" bed"+(p.bedrooms===1?"":"s"):null,Number.isFinite(p.bathrooms)?p.bathrooms+" bath"+(p.bathrooms===1?"":"s"):null,Number.isFinite(p.sizeSqFt)&&p.sizeSqFt>0?new Intl.NumberFormat("en-GB").format(p.sizeSqFt)+" sq ft":null].filter(Boolean).map(x=>"<span>"+esc(x)+"</span>").join("")||"<span>Room and size details not supplied</span>";}
 function metricIcon(name){
   const paths={pin:'<path d="M20 10c0 5-8 11-8 11S4 15 4 10a8 8 0 1 1 16 0Z"/><circle cx="12" cy="10" r="2.5"/>',bed:'<path d="M3 18v3m18-3v3M3 18h18V9a2 2 0 0 0-2-2h-2m-14 11V5m0 9h18M7 7h5a2 2 0 0 1 2 2v5H5V9a2 2 0 0 1 2-2Z"/>',bath:'<path d="M3 12h18v2a5 5 0 0 1-5 5H8a5 5 0 0 1-5-5v-2Zm2 0V5a3 3 0 0 1 6 0M9 6h4M7 19l-1 2m11-2 1 2"/>',ruler:'<path d="m3 16 13-13 5 5L8 21l-5-5Zm6-6 3 3m0-6 2 2m1-5 3 3M6 13l2 2"/>'};
   return '<svg class="metric-icon" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="1.65" stroke-linecap="round" stroke-linejoin="round" aria-hidden="true">'+paths[name]+'</svg>';
 }
 function cardMetrics(p){
   const age=C.listingAge(p.firstListedDate),dist=C.stationDistance(p,geodata),ppf=C.pricePerSqFt(p);
   const size=Number.isFinite(p.sizeSqFt)&&p.sizeSqFt>0?new Intl.NumberFormat("en-GB",{maximumFractionDigits:0}).format(p.sizeSqFt)+" sq ft":null;
   const tile=(icon,value,missing)=>'<div class="metric">'+metricIcon(icon)+'<strong'+(!value?' class="metric-missing"':'')+'>'+esc(value||missing)+'</strong></div>';
   const count=(n,unit)=>Number.isFinite(n)&&n>=0?n+" "+unit+(n===1?"":"s"):null;
   return '<div class="price-date"><div class="price">'+esc(money(p.price))+'</div><div class="listing-date">'+(age?'<span>Listed '+esc(age.date)+'</span><strong>'+esc(age.relative)+'</strong>':'<span>Listing date</span><strong>Not supplied</strong>')+'</div></div>'+
     '<div class="card-address">'+esc(p.type||"Property")+' · '+esc(p.address)+'</div>'+
     '<div class="station-distance">'+metricIcon("pin")+'<span>'+(dist===null?'Distance to Woking station unavailable':(dist.source==="listing coordinates"?"":"≈ ")+esc(dist.source==="street range"?dist.minMiles.toFixed(1)+"–"+dist.maxMiles.toFixed(1):dist.miles.toFixed(1))+' miles from Woking station <span class="distance-qualifier">('+esc(dist.source==="listing coordinates"?"straight-line":dist.source==="listing station distance"?"listing estimate":dist.source==="postcode"?"postcode estimate":dist.source)+')</span>')+'</span></div>'+
     '<div class="card-metrics">'+tile("bed",count(p.bedrooms,"bed"),"Beds unknown")+tile("bath",count(p.bathrooms,"bath"),"Baths unknown")+tile("ruler",size,"Size unknown")+'</div>'+
     '<div class="value-line">'+(ppf===null?'Price per sq ft unavailable':esc(money(ppf))+' per sq ft')+(p.tenure?' · '+esc(p.tenure):'')+'</div>';
 }
 function imageTag(src,alt,lazy=false){return src?'<img src="'+esc(src)+'" alt="'+esc(alt)+'" '+(lazy?'loading="lazy" ':"")+'referrerpolicy="no-referrer" draggable="false">':"";}
 function dateLabel(d){if(!d)return "No live feed yet";try{return "Updated "+new Intl.DateTimeFormat("en-GB",{dateStyle:"medium",timeStyle:"short",timeZone:"Europe/London"}).format(new Date(d))+" UK";}catch{return "Last update unknown";}}
 function renderContext(){
   let status=message||(!isDemo()&&S().updatedAt?dateLabel(S().updatedAt):"");
   if(!isDemo()&&S().updatedAt&&Date.now()-Date.parse(S().updatedAt)>36*3600000)status+=" · Feed older than 36 hours.";
   if(!isDemo()&&S().capped)status+=" · Feed reached the result limit.";
   if(!storageOK)status+=" · Device storage unavailable; changes may not persist.";
   ctx.innerHTML='<strong>Woking + '+miles(radius())+'</strong><span>£850k – £1.3m</span>'+(isDemo()?'<span class="demo-label">Demo · fictional listings</span>':"")+(status?'<div class="status'+(message||!storageOK?" warn":"")+'">'+esc(status.trim())+'</div>':"");
   document.querySelector('[data-action="refresh"]').disabled=loading||isDemo()||!ready;
   document.querySelectorAll("nav button").forEach(x=>{if(x.dataset.value===screen)x.setAttribute("aria-current","page");else x.removeAttribute("aria-current");});
   document.getElementById("count").textContent=C.likes(S()).length;
 }
 function empty(title,copy,buttons){return '<div class="empty"><div class="empty-mark" aria-hidden="true">⌂</div><h2>'+esc(title)+'</h2><p class="muted">'+esc(copy)+'</p>'+buttons+'</div>';}
 const button=(action,text,cls="secondary",value="")=>'<button class="'+cls+'" data-action="'+action+'" data-value="'+esc(value)+'">'+esc(text)+'</button>';
 function discover(){
   const listings=pending(),p=listings[0];if(!p){
     if(!isDemo()&&!S().updatedAt)return empty(loading?"Getting your houses…":"Your next dream home awaits",loading?"Reading the latest saved listings.":"Connect your property feed in Settings, or try the demo first.",button("screen","Connection & setup","primary","settings")+button("demo","Try the demo"));
     if(!S().listings.length)return empty("No matching properties","The latest feed has no matching homes. Check the source search or wait for the next daily run.",button("refresh","Check for updates","primary")+button("screen","Shortlist","secondary","shortlist"));
     if(radius()<C.MAX_RADIUS&&C.unseen(S()).length){
       const waiting=locating&&!isDemo();
       return empty(waiting?"Checking distances…":"No more homes within "+miles(radius()),
         waiting?"Looking up postcodes and streets around Woking.":"A wider search includes more homes. At "+miles(C.MAX_RADIUS)+", you’ll also see homes with unknown distances.",
         button("full-radius","Widen to "+miles(C.MAX_RADIUS),"primary")+(S().decisions.length?button("undo","Undo last swipe"):""));
     }
     return empty("You’re all caught up!",C.likes(S()).length+" liked · "+S().decisions.filter(d=>d.choice==="pass").length+" passed. New listings will appear after the next feed refresh.",button("screen","View your shortlist","primary","shortlist")+(S().decisions.length?button("undo","Undo last swipe"):"")+button("reset-passes","Review passed homes"));
   }
   return '<div class="swipe-glow glow-pass" aria-hidden="true"></div><div class="swipe-glow glow-like" aria-hidden="true"></div>'+
     '<div class="deck">'+propertyCard(p,photo,false)+(listings[1]?propertyCard(listings[1],0,true):"")+'</div>'+
     '<div class="actions"><button class="action pass" data-action="pass" aria-label="Pass"><span aria-hidden="true">×</span><span>Pass</span></button><button class="action undo" data-action="undo" '+(!S().decisions.length?'disabled':'')+' aria-label="Undo last swipe"><span aria-hidden="true">↶</span><span>Undo</span></button><button class="action like" data-action="like" aria-label="Like"><span aria-hidden="true">♥</span><span>Like</span></button></div><p class="helper">'+listings.length+' to discover · Swipe left or right</p>';
 }
 function propertyCard(p,index,under){
   const images=pics(p);
   index=Math.min(index,Math.max(0,images.length-1));
   const attributes=under?'class="card under-card" inert aria-hidden="true"':'class="card" id="swipe-card"';
   return '<article '+attributes+' data-id="'+esc(p.id)+'" aria-label="Property card: '+esc(p.address)+'">'+
     '<div class="photo"><span class="no-photo" aria-hidden="true">⌂</span>'+imageTag(images[index],"Property photo "+(index+1))+
     '<button class="photo-open" data-action="detail" aria-label="Open property details"></button>'+
     (images.length?'<span class="photo-count">'+(index+1)+' / '+images.length+'</span>':"")+
     (isDemo()?'<span class="photo-tag">Illustration</span>':"")+
     (images.length>1?'<div class="photo-nav"><button data-action="prev-photo" aria-label="Previous photo" '+(index===0?'disabled':'')+'>‹</button><button data-action="next-photo" aria-label="Next photo" '+(index===images.length-1?'disabled':'')+'>›</button></div>':"")+
     '</div><div class="card-copy">'+cardMetrics(p)+'<button class="details-link" data-action="detail">View property details <span aria-hidden="true">›</span></button></div>'+
     '<span class="swipe-stamp" aria-hidden="true"></span></article>';
 }
 function shortlist(){
   const list=C.likes(S());if(!list.length)return empty("Nothing shortlisted yet","Swipe right on a house you like and it will appear here.",button("screen","Discover houses","primary","discover"));
   return '<div class="section-head"><h1>Your shortlist</h1><span class="muted">'+list.length+' saved</span></div><div class="shortlist">'+list.map(p=>'<article class="saved"><button class="saved-thumb" data-action="detail" data-value="'+esc(p.id)+'" aria-label="View '+esc(p.address)+'">⌂'+imageTag(pics(p)[0],"Property photo",true)+'</button><div class="saved-copy"><div class="price">'+esc(money(p.price))+'</div><div class="address">'+esc(p.address)+'</div><div class="facts">'+facts(p)+'</div>'+(!active(p)&&!isDemo()?'<p class="muted">Not in latest feed</p>':"")+'<button data-action="detail" data-value="'+esc(p.id)+'">Details</button> <button data-action="remove" data-value="'+esc(p.id)+'">Remove</button></div></article>').join("")+'</div>';
 }
 function radiusSetting(){
   const selected=radius();
   const options=Array.from({length:C.MAX_RADIUS},(_,i)=>{
     const n=i+1;
     return '<option value="'+n+'"'+(n===selected?' selected':'')+'>'+miles(n)+'</option>';
   }).join("");
   return '<div class="setting-row radius-row"><label for="radius">Radius from Woking</label>'+
     '<select id="radius" aria-describedby="radius-help">'+options+'</select></div>'+
     '<p id="radius-help" class="muted">'+(isDemo()?'This setting applies to the demo only. ':'')+
     'At '+miles(C.MAX_RADIUS)+' you see the full search. Choose less to show only homes we can place within that distance of Woking station.</p>';
 }
 function setRadius(value){
   const radiusMiles=C.radiusMiles(value);
   if(radiusMiles===radius())return;
   photo=0;
   setState({...S(),radiusMiles});
   if(screen==="settings"){
     renderContext();
     if(S().listings.length&&(!locating||isDemo()||radiusMiles===C.MAX_RADIUS)){
       const count=pending().length;
       notify(count+(count===1?" home":" homes")+" left to discover");
     }
   }else render();
 }
 document.addEventListener("change",e=>{
   if(ready&&screen==="settings"&&e.target.id==="radius")setRadius(Number(e.target.value));
 });
 function settings(){
   const connected=!!window.MiniAppsConnection?.available();
   return '<div class="section-head"><h1>Settings</h1></div><section class="settings-card"><h3>Search criteria</h3>'+radiusSetting()+
     '<div class="setting-row"><span>Price</span><strong>£850k–£1.3m</strong></div><div class="setting-row"><span>Bedrooms / property type</span><strong>Any</strong></div><div class="setting-row"><span>Listing type</span><strong>For sale</strong></div><p class="muted">Changes apply to Discover on this device. Your shortlist stays intact.</p></section>'+
     '<section class="settings-card"><h3>Live property feed</h3><p class="muted">'+(connected?'Mini Apps connection available. Refresh reads the latest daily search without starting a new run.':'Connect your existing Mini Apps service to read the private feed.')+'</p><a class="secondary" href="../launcher/settings.html">Mini Apps connection settings</a><a class="secondary" href="https://console.apify.com/" target="_blank" rel="noopener noreferrer">Open Apify Console ↗</a><p class="muted">Setup instructions are in the <a href="https://github.com/fathern8092/mini-apps/blob/main/house-tinder/README.md" target="_blank" rel="noopener noreferrer">app’s GitHub README</a>. No API token goes in this app.</p><p class="muted">Distances are straight-line estimates, not walking distances. Street and postcode estimates use OS Open Names. Contains OS data © Crown copyright and database rights 2026. <a href="https://www.nationalarchives.gov.uk/doc/open-government-licence/version/3/" target="_blank" rel="noopener noreferrer">Open Government Licence</a>.</p>'+button("live","Use live feed","primary")+button("demo","Try fictional demo")+'</section><section class="settings-card"><h3>Swipe history</h3><p class="muted">Shortlists and passes are saved on this browser. Demo history is separate. Couples mode and sync are not in this version.</p>'+button("reset-passes","Review passed properties")+button("clear","Clear all "+(isDemo()?"demo":"live")+" decisions","danger")+'</section>';
 }
 function render(){swipe?.destroy();swipe=null;renderContext();main.innerHTML=screen==="discover"?discover():screen==="shortlist"?shortlist():settings();if(screen==="discover")attachSwipe();}
 function lookup(id){return S().listings.find(p=>p.id===id)||C.likes(S()).find(p=>p.id===id);}
 function showDetails(p){if(!p)return;detailsId=p.id;const images=pics(p),plans=pics(p,"floorplans"),url=safeURL(p.url),features=Array.isArray(p.features)?p.features:[];dialog.innerHTML='<div class="detail-header"><strong>Property details</strong><button class="icon-button" data-action="close-detail" aria-label="Close details">×</button></div><div class="detail-content"><div><div class="price">'+esc(money(p.price))+'</div><div class="type">'+esc(p.type||"Property")+'</div><div class="address">'+esc(p.address)+'</div><div class="facts">'+facts(p)+'</div></div>'+(isDemo()?'<p class="demo-label">Fictional example · not a real listing</p>':"")+(images.length?'<h3>Photos · '+images.length+'</h3><div class="detail-images">'+images.map((src,i)=>'<a href="'+esc(src)+'" target="_blank" rel="noopener noreferrer" aria-label="Open photo '+(i+1)+'">'+imageTag(src,"Property photo "+(i+1),i>0)+'</a>').join("")+'</div>':"")+(plans.length?'<h3>Floorplans</h3><div class="detail-images">'+plans.map((src,i)=>'<a href="'+esc(src)+'" target="_blank" rel="noopener noreferrer">'+imageTag(src,"Floorplan "+(i+1),true)+'</a>').join("")+'</div>':"")+(features.length?'<h3>Key features</h3><ul>'+features.map(x=>'<li>'+esc(x)+'</li>').join("")+'</ul>':"")+(p.description?'<h3>Description</h3><div class="description">'+esc(p.description)+'</div>':"")+(p.tenure?'<p class="muted">Tenure: '+esc(p.tenure)+'</p>':"")+(p.agent?'<p class="muted">Listed by '+esc(p.agent)+'</p>':"")+(url?'<a class="primary" href="'+esc(url)+'" target="_blank" rel="noopener noreferrer">Open original listing ↗</a>':"")+'</div>';if(!dialog.open)dialog.showModal();dialog.scrollTop=0;}
 function attachSwipe(){
   const card=main.querySelector("#swipe-card");
   if(!card)return;
   const under=main.querySelector(".under-card");
   swipe=window.HouseSwipe(card,under,{
     commit(choice){
       setState(C.decide(S(),current(),choice));
       photo=0;
       renderContext();
       notify(choice==="like"?"Added to your shortlist":"Passed");
     },
     advance(){
       const listings=pending();
       if(!under||under.dataset.id!==listings[0]?.id){render();return;}
       swipe.destroy();
       card.remove();
       under.classList.remove("under-card");
       under.removeAttribute("aria-hidden");
       under.inert=false;
       under.id="swipe-card";
       if(listings[1])under.insertAdjacentHTML("afterend",propertyCard(listings[1],0,true));
       main.querySelector(".action.undo").disabled=false;
       main.querySelector(".helper").textContent=listings.length+" to discover · Swipe left or right";
       attachSwipe();
     }
   });
 }
 async function readJSON(response){const maximum=8*1024*1024;if(Number(response.headers.get("Content-Length"))>maximum)throw Error("Listing feed too large.");const reader=response.body?.getReader();if(!reader)return response.json();const chunks=[];let size=0;try{for(;;){const {done,value}=await reader.read();if(done)break;size+=value.byteLength;if(size>maximum){await reader.cancel();throw Error("Listing feed too large.");}chunks.push(value);}}finally{reader.releaseLock();}const out=new Uint8Array(size);let off=0;for(const chunk of chunks){out.set(chunk,off);off+=chunk.byteLength;}return JSON.parse(new TextDecoder().decode(out));}
 async function refresh(force=false){if(!ready||loading||isDemo()||(!force&&Date.now()-lastFetch<900000))return;const conn=window.MiniAppsConnection?.read();if(!conn){message="Connect Mini Apps in Settings to enable the live feed.";renderContext();return;}loading=true;message="Checking latest completed listing feed…";lastFetch=Date.now();render();const controller=new AbortController(),timer=setTimeout(()=>controller.abort(),25000);
  try{const r=await fetch(conn.url+"/house-tinder/listings",{method:"GET",headers:{Authorization:"Bearer "+conn.token},signal:controller.signal,cache:"no-store",credentials:"omit",redirect:"error",referrerPolicy:"no-referrer"});const body=await readJSON(r);if(!r.ok)throw Error(r.status===404?"House Tinder feed is not deployed yet.":body?.error||"Could not read the listing feed.");if(!Array.isArray(body.listings)||!Number.isFinite(Date.parse(body.updatedAt))||body.listings.some(p=>!p||typeof p.id!=="string"||typeof p.address!=="string"||!Number.isFinite(p.price)))throw Error("Invalid listing feed. Your previous data is unchanged.");data.live=C.feed(data.live,body.listings,body.updatedAt,body.capped===true);persist();if(!isDemo())photo=0;message="";
  }catch(e){message=e.name==="AbortError"?"Listing feed timed out. Last successful data kept.":String(e.message||"Feed unavailable. Last successful data kept.").slice(0,220);lastFetch=0;}finally{clearTimeout(timer);loading=false;render();}
 }
 function switchMode(next){data.mode=next;photo=0;message="";screen="discover";persist();render();if(next==="live")refresh(true);}
 document.addEventListener("click",e=>{const el=e.target.closest("[data-action]");if(!el||!ready)return;const a=el.dataset.action,v=el.dataset.value||"";if(swipe?.exiting && el.closest("#swipe-card"))return;switch(a){case"full-radius":setRadius(C.MAX_RADIUS);break;case"screen":screen=v;photo=0;render();break;case"refresh":refresh(true);break;case"detail":showDetails(v?lookup(v):current());break;case"close-detail":dialog.close();detailsId=null;break;case"prev-photo":photo=Math.max(0,photo-1);render();break;case"next-photo":photo=Math.min(pics(current()).length-1,photo+1);render();break;case"like":case"pass":swipe?.choose(a);break;case"undo":if(S().decisions.length){setState(C.undo(S()));photo=0;render();notify("Last swipe undone");}break;case"remove":setState(C.remove(S(),v));render();notify("Removed from shortlist");break;case"reset-passes":if(confirm("Show passed properties again? Your likes will be kept.")){setState(C.resetPasses(S()));photo=0;screen="discover";render();}break;case"clear":if(confirm("Clear all "+(isDemo()?"demo":"live")+" likes and passes on this device?")){setState({...S(),decisions:[]});photo=0;render();notify("Swipe history cleared");}break;case"demo":switchMode("demo");break;case"live":switchMode("live");break;}});
 document.addEventListener("keydown",e=>{if(!ready||dialog.open||screen!=="discover"||e.target.closest("button,a,input,textarea"))return;if(e.key==="ArrowLeft"||e.key==="ArrowRight"){e.preventDefault();if(!e.repeat)swipe?.choose(e.key==="ArrowRight"?"like":"pass");}});
 document.addEventListener("error",e=>{if(e.target instanceof HTMLImageElement&&!e.target.closest("header")){e.target.hidden=true;}},true);
 document.addEventListener("visibilitychange",()=>{if(!document.hidden)refresh();});
 window.MiniAppsConnection?.onChange(()=>{if(!isDemo())refresh(true);});
 async function loadGeodata(){
  try{
    const r=await fetch("woking-geodata.json",{cache:"no-cache",credentials:"omit",signal:globalThis.AbortSignal?.timeout?.(15000)});
    if(!r.ok)return;
    const d=await r.json();
    if(d?.version!==1||!d.roads||!d.postcodes||Object.keys(d.roads).length<100)return;
    geodata=d;
  }catch{ /* Listings with their own distances still work without the index. */ }
  finally{
    locating=false;
    if(ready&&screen==="discover"&&!isDemo()&&!dialog.open&&!swipe?.busy){
      if(current()?.id!==pending()[0]?.id)photo=0;
      render();
    }
  }
 }
 initDB().then(()=>{ready=true;render();if(!isDemo())refresh(true);});
 loadGeodata();
})();
