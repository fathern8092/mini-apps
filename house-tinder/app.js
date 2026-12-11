"use strict";
window.HouseTinderDemo = [{"id":"demo-1","price":995000,"address":"Horsell · Example property","type":"Detached","bedrooms":4,"bathrooms":2,"sizeSqFt":1850,"images":["demo-1.svg","demo-2.svg"],"floorplans":[],"description":"Fictional example of a four-bedroom family home. The artwork and details are illustrative, not a real listing.","features":["Illustrative garden","Illustrative open-plan living"],"latitude":51.333,"longitude":-0.572,"firstListedDate":"2026-12-04","tenure":"Freehold","nearestRailStation":{"id":"9100WOKING","name":"Woking","source":"naptan"}},{"id":"demo-2","price":1150000,"address":"Pyrford · Example property","type":"Detached","bedrooms":5,"bathrooms":3,"sizeSqFt":2450,"images":["demo-2.svg"],"floorplans":[],"description":"Fictional example for testing Likes. No real property is represented.","features":["Illustrative driveway"],"latitude":51.303,"longitude":-0.501,"firstListedDate":"2026-11-27","tenure":"Freehold","nearestRailStation":{"id":"9100WBYFLET","name":"West Byfleet","source":"naptan"}},{"id":"demo-3","price":925000,"address":"West Byfleet · Example property","type":"Semi-detached","bedrooms":3,"bathrooms":2,"sizeSqFt":1400,"images":["demo-3.svg"],"floorplans":[],"description":"Fictional example. Connect an authorised listing feed to see actual houses.","features":[],"latitude":51.337,"longitude":-0.505,"firstListedDate":"2026-12-09","tenure":"Freehold","nearestRailStation":{"id":"9100WBYFLET","name":"West Byfleet","source":"naptan"}}];
(function appBootstrap(){
 const C=window.HouseTinderCore,main=document.getElementById("main"),ctx=document.getElementById("context"),dialog=document.getElementById("details"),toast=document.getElementById("toast");
 const view = document.getElementById("view");
 const scroller = document.getElementById("scroll-content");
 const decisionStatus = document.getElementById("decision-status");
 const actions = main.querySelector(".actions");
 const undoButton = actions.querySelector(".undo");
 const localities = new Set();
 const noConnection = "Mini Apps is disconnected.";
 let geodata=null, locating=true, feedRequest=null, draft=null, destinationDraft=null, cardDestinationDraft=null;
 const demoRows=window.HouseTinderDemo;const format=new Intl.NumberFormat("en-GB",{style:"currency",currency:"GBP",maximumFractionDigits:0});
 let data=C.freshState(demoRows,window.StationDrive.cardDestinations()),screen="discover",photo=0,loading=false,message="",lastFetch=0,db=null,storageOK=true,ready=false,toastTimer,swipe=null,saveChain=Promise.resolve();
 const mode=()=>data.mode, S=()=>data[mode()], isDemo=()=>mode()==="demo";
 const radius=()=>C.filters(S()).radiusMiles;
 const miles=n=>n+(n===1?" mile":" miles");
 function pending(){
   const f=C.filters(S()),source=activeSource();
   return C.unseen(S()).filter(p=>C.matches(p,f,source,geodata));
 }
 // A postcode match may arrive during a gesture. Act on the card that's on screen.
 const current=()=>lookup(main.querySelector("#swipe-card")?.dataset.id);
 const esc=x=>String(x??"").replace(/[&<>"']/g,c=>({"&":"&amp;","<":"&lt;",">":"&gt;",'"':"&quot;","'":"&#39;"}[c]));
 const money=n=>Number.isFinite(n)?format.format(n):"Price unavailable";
 function safeURL(x,allowDemo=false){if(typeof x!=="string")return "";if(allowDemo&&/^demo-[123]\.svg$/.test(x))return x;try{const u=new URL(x);return u.protocol==="https:"&&!u.username&&!u.password?u.href:"";}catch{return "";}}
 const pics=(p,field="images")=>Array.isArray(p?.[field])?p[field].map(x=>safeURL(x,isDemo())).filter(Boolean):[];
 function notify(t){toast.textContent=t;toast.hidden=false;clearTimeout(toastTimer);toastTimer=setTimeout(()=>toast.hidden=true,2500);}
 function setState(s){data[mode()]=s;persist();}
 // New keys isolate the one-time reset from still-open older app versions.
 const appKey="app-v2",allowanceKey="super-like-allowance-v2";
 const legacyKeys=["app","super-like-allowance","app-5mi-500-v1","super-like-allowance-5mi-500-v1"];
 async function initDB(){
   try{
    db=await new Promise((resolve,reject)=>{const req=indexedDB.open("house-tinder-v1",1);req.onupgradeneeded=()=>req.result.createObjectStore("state");req.onsuccess=()=>resolve(req.result);req.onerror=()=>reject(req.error);req.onblocked=()=>reject(Error("Storage blocked"));});
    const stored=await new Promise((resolve,reject)=>{
      const tx=db.transaction("state","readwrite"),store=tx.objectStore("state");
      let snapshot;
      const current=store.get(appKey);
      current.onsuccess=()=>{
        // Remove prior snapshots and cooldowns atomically. A tab running old
        // code can still write legacy keys, but we never import them again.
        for(const key of legacyKeys)store.delete(key);
        snapshot=current.result??data;
        if(!current.result)store.put(snapshot,appKey);
      };
      tx.oncomplete=()=>resolve(snapshot);
      tx.onabort=()=>reject(tx.error);
    });
    if(stored?.live&&Array.isArray(stored.live.listings)&&Array.isArray(stored.live.decisions))data.live=stored.live;
    if(stored?.demo&&Array.isArray(stored.demo.decisions))data.demo=C.feed(stored.demo,demoRows,null);
    if(stored?.mode==="demo")data.mode="demo";
    if(Array.isArray(stored?.destinations)) data.destinations=destinationList(stored.destinations);
    data.cardDestinations=window.StationDrive.cardDestinations(stored?.cardDestinations);
    if(stored?.driveTo===stationName || mapDestinations().includes(stored?.driveTo)) data.driveTo=stored.driveTo;
    data.swipeHintSeen = stored?.swipeHintSeen === true || !!(data.live.decisions.length || data.demo.decisions.length);
   }catch{storageOK=false;}
 }
 
 function persist(){
   if(!db){storageOK=false;return;}
   const copy=structuredClone(data);
   saveChain=saveChain.then(()=>new Promise((resolve,reject)=>{
     const tx=db.transaction("state","readwrite"), store=tx.objectStore("state");
     const limits=store.get(allowanceKey);
     limits.onsuccess=()=>{
       const sources=["live","demo"].filter(source=>limits.result?.[source] > (copy[source].nextSuperLikeAt || 0));
       if (!sources.length) {store.put(copy,appKey);return;}
       const read=store.get(appKey);
       read.onsuccess=()=>{
         for (const source of sources) copy[source]=C.keepNewerAwards(copy[source],read.result?.[source]);
         store.put(copy,appKey);
       };
     };
     tx.oncomplete=resolve;
     tx.onabort=()=>reject(tx.error);
   })).catch(()=>{storageOK=false;render();notify("Could not save on this device.");});
 }
 let starPending=false, warningTimer;
 function clearStarWarning() {
   clearTimeout(warningTimer);
   document.querySelector(".super-like-warning")?.remove();
 }
 function warnSuperLike(text) {
   clearStarWarning();
   const warning=document.createElement("p");
   warning.className="super-like-warning";
   warning.setAttribute("role","alert");
   warning.textContent=text;
   const sheet=document.getElementById("likes-menu");
   if (dialog.open) dialog.insertBefore(warning,dialog.querySelector(".detail-decisions"));
   else if (sheet.open) sheet.append(warning);
   else actions.before(warning);
   warningTimer=setTimeout(()=>warning.remove(),6500);
 }
 function warnCooldown(until) {
   const minutes=Math.max(1,Math.ceil((until-Date.now())/60000));
   const hours=Math.floor(minutes/60), rest=minutes%60;
   const wait=[hours && hours+"h",rest && rest+"m"].filter(Boolean).join(" ");
   warnSuperLike("One Super Like every 24 hours. Try again in "+wait+".");
 }
 async function awardSuperLike(property, fromLikes=false) {
   if (!property || starPending) return false;
   const source=mode(), origin=screen, inDetails=dialog.open;
   const here=()=>mode()===source && screen===origin && dialog.open===inDetails &&
     (fromLikes ? document.getElementById("likes-menu").open : current()?.id===property.id);
   // Keep the allowance independent of the app snapshot. A stale tab, Undo or a history reset
   // cannot rewind it. Save the star and the allowance together, or neither on a write failure.
   starPending=true;
   try {
     const write=saveChain.then(()=>new Promise((resolve,reject)=>{
       if (!here()) {resolve(false);return;}
       if (!db) {reject(Error("Storage unavailable"));return;}
       const tx=db.transaction("state","readwrite"), store=tx.objectStore("state");
       const limits=store.get(allowanceKey);
       let next=null, blockedUntil=0;
       limits.onsuccess=()=>{
         if (!here()) return;
         const until=limits.result?.[source] || 0;
         if (Date.now()<until) {blockedUntil=until;return;}
         const snapshot=store.get(appKey);
         snapshot.onsuccess=()=>{
           if (!here()) return;
           const app=snapshot.result || data, state=app[source] || data[source];
           const now=Date.now();
           if (now<state.nextSuperLikeAt) {blockedUntil=state.nextSuperLikeAt;return;}
           const result=fromLikes ? C.starSaved(state,property.id,now) : C.decide(state,property,"super-like",now);
           if (result===state) return;
           next=result;
           store.put({...app,[source]:next},appKey);
           store.put({...limits.result,[source]:next.nextSuperLikeAt},allowanceKey);
         };
       };
       tx.oncomplete=()=>{
         if (next) data[source]={...data[source],decisions:next.decisions,nextSuperLikeAt:next.nextSuperLikeAt};
         if (blockedUntil && here()) warnCooldown(blockedUntil);
         resolve(!!next);
       };
       tx.onabort=()=>reject(tx.error);
     }));
     saveChain=write.catch(()=>{});
     return await write;
   } catch {
     if (here()) warnSuperLike("Couldn’t save your Super Like. Check browser storage and try again.");
     return false;
   } finally {starPending=false;}
 }
 function icon(name) {
   return '<svg class="icon" aria-hidden="true"><use href="icons.svg?v=7#'+name+'"></use></svg>';
 }
 const stationName = "Woking Railway Station, Woking, Surrey, UK";
 const requestDrives = (payload,controller)=>service("extra-drives",payload,controller);
 const extraDrive = window.StationDrive.createDeck(requestDrives,paintExtras);
 const extraDestinations=()=>data.cardDestinations.filter(d=>d.address);
 const mapDestinations=()=>destinationList([...data.destinations,...extraDestinations().map(d=>d.address)]);
 function destinationIcon(label) {
   const name=String(label??"").trim().toLowerCase().replace(/\s+/g," ");
   switch(name){
     case "nonna & poppa": case "nonna and poppa": return "heart";
     case "toadhall": case "toad hall": return "graduation-cap";
     case "datapharm": return "briefcase";
     default: return "car";
   }
 }
 function extraText(property,routes, detailed=false) {
   const destinations=extraDestinations();
   const hasRoutes=!isDemo()&&Array.isArray(routes)&&routes.some(Boolean);
   const credit=hasRoutes?'<span class="station-source route-credit" translate="no">Google Maps</span>':"";
   const station=window.StationDrive.railStation(property);
   const route=routes?.[destinations.length];
   const railValue=!station?"Unavailable":isDemo()?"Demo":routes===undefined?"Calculating…":route?route.miles+" mi · "+route.minutes+" min":"Unavailable";
   const railRow='<span class="station-name" title="Nearest National Rail station by direct distance">'+icon("train")+'<span>'+esc(window.StationDrive.railLabel(property))+'</span></span><strong class="station-value">'+esc(railValue)+'</strong>';
   return credit+railRow+destinations.map((d,i)=>{
     const route=Array.isArray(routes)?routes[i]:null;
     const value=isDemo()?"Demo":routes===undefined?"Calculating…":route?route.miles+" mi · "+route.minutes+" min":"Unavailable";
     return '<span class="station-name">'+icon(destinationIcon(d.label))+'<span>'+esc(d.label)+'</span></span><strong class="station-value">'+esc(value)+'</strong>';
   }).join("")+(detailed?(isDemo()?'<span class="station-note">Illustrative destinations</span>':hasRoutes?'<span class="station-note">'+esc("Driving times exclude live traffic. "+routes.find(Boolean).location+" may be approximate.")+'</span>':""):"");
 }
 const driveAddresses=()=>extraDestinations().map(d=>d.address);
 function paintExtras(property,routes) {
   if(!property)return;
   // Match the DOM property, not whichever house is currently at the front.
   const html=extraText(property,routes);
   for(const card of view.querySelectorAll(".deck .card[data-id]")){
     if(card.dataset.id!==property.id)continue;
     const el=card.querySelector(".extra-drives");
     if(el&&el.innerHTML!==html)el.innerHTML=html;
   }
   if(dialog.open&&detailOrigin?.id===property.id){
     const el=dialog.querySelector(".extra-drives");
     const detailHTML=extraText(property,routes,true);
     if(el&&el.innerHTML!==detailHTML)el.innerHTML=detailHTML;
   }
 }
 function driveTargets() {
   const cards=Array.from(view.querySelectorAll(".deck .card[data-id]"),el=>lookup(el.dataset.id)).filter(Boolean);
   const detail=dialog.open?lookup(detailOrigin?.id):null;
   return detail?[detail,...cards.filter(p=>p.id!==detail.id)].slice(0,2):cards.slice(0,2);
 }
 function syncDrive() {
   if (screen === "shortlist") {
     extraDrive.reset();
     likesPage.syncRoutes(dialog.open ? lookup(detailOrigin?.id) : null);
     return;
   }
   const targets=driveTargets();
   if (!targets.length || isDemo() || !window.MiniAppsConnection?.available() || document.hidden) {
     extraDrive.reset();
     for(const p of targets)paintExtras(p,null);
   } else {
     extraDrive.show(targets,driveAddresses());
   }
 }
 function cardSummary(p, interactive = true) {
   const value = C.pricePerSqFt(p);
   const [area, street] = String(p.address ?? "").split(" · ");
   const location = isDemo() ? {area,street} : C.cardLocation(p.address,localities);
   const type = (p.type || "").replace(/^semi[- ]detached(?: house)?$/i,"Semi").replace(/^detached house$/i,"Detached");
   const size = Number.isFinite(p.sizeSqFt) && p.sizeSqFt > 0 ? pounds(Math.round(p.sizeSqFt))+" sq ft" : "";
   const count = n => Number.isFinite(n) && n >= 0 ? n : null;
   const spec = (symbol,label,text) => '<span class="spec" title="'+esc(label)+'">'+icon(symbol)+
     '<span class="sr-only">'+esc(label)+': </span>'+(text == null ? '<span aria-hidden="true">—</span><span class="sr-only">Unavailable</span>' : esc(text))+'</span>';
   const propertyType = spec("home","Property type",type || null);
   const floorArea = spec("ruler","Floor area",size || null);
   return '<div class="card-copy"><div class="price-row"><strong class="price">'+esc(money(p.price))+'</strong>'+
     (value === null ? "" : '<span class="price-value">'+esc(money(value))+'/sq ft</span>')+'</div>'+
     '<div class="card-location"><span><strong>'+esc(location.area)+'</strong>'+
     (location.street?' <span class="street">· '+esc(location.street)+'</span>':"")+'</span>'+(interactive?icon("next"):"")+'</div>'+
     '<div class="spec-strip">'+spec("bed","Bedrooms",count(p.bedrooms))+spec("bath","Bathrooms",count(p.bathrooms))+
     (interactive?propertyType+floorArea:floorArea+propertyType)+'</div>'+

     '<div class="extra-drives" aria-live="polite" aria-atomic="true">'+extraText(p,extraDrive.result(p,driveAddresses()),!interactive)+'</div>'+
     (interactive?'<button class="summary-open" data-action="detail" aria-label="View property details for '+esc(p.address)+'"></button>':"")+'</div>';
 }
 function imageTag(src,alt,lazy=false){return src?'<img src="'+esc(src)+'" alt="'+esc(alt)+'" '+(lazy?'loading="lazy" ':"")+'referrerpolicy="no-referrer" draggable="false">':"";}
 function dateLabel(d){if(!d)return "No live feed yet";try{return "Updated "+new Intl.DateTimeFormat("en-GB",{dateStyle:"medium",timeStyle:"short",timeZone:"Europe/London"}).format(new Date(d))+" UK";}catch{return "Last update unknown";}}
 function feedStatus() {
   const state = S(), notes = [];
   if (!isDemo()) {
     if (state.custom) notes.push("One-off search ·");
     if (message && message !== noConnection && !(loading && !state.updatedAt && screen==="discover")) notes.push(message);
     else if (state.updatedAt) notes.push(dateLabel(state.updatedAt));
     if (message === noConnection && state.updatedAt) notes.push(noConnection);
     if (Date.now() - Date.parse(state.updatedAt) > 36 * 3600000) notes.push("Feed older than 36 hours.");
     if (Number.isInteger(state.rawCount)) notes.push(state.rawCount+" of 500 collected · "+state.listings.length+" available in feed");
      if (state.capped) notes.push("500-property cap reached; some matching homes may be missing.");
   }
   return notes.join(" ");
 }
 function renderContext() {
   const discoverScreen = screen === "discover";
   document.getElementById("demo-mode").hidden = !isDemo() || screen === "settings";
   const feedError = discoverScreen && !isDemo() && !loading && message && (message !== noConnection || S().updatedAt);
   const stale = discoverScreen && !isDemo() && !loading && Date.now()-Date.parse(S().updatedAt)>36*3600000;
   const warning = feedError ? message : stale ? (S().custom ? "One-off search" : "Daily feed")+" is over 36 hours old. Availability may have changed." : "";
   const update = warning ? '<p class="status warn">'+esc(warning)+'</p>' : "";
   const storage = storageOK ? "" : '<p class="status warn">Device storage unavailable. Changes may not persist.</p>';
   ctx.innerHTML = update + storage;
   ctx.hidden = !ctx.childElementCount;
   const remaining = document.getElementById("remaining");
   remaining.hidden = !discoverScreen || !S().listings.length;
   if (!remaining.hidden) remaining.textContent = pending().length+" left";
   const refreshButton = document.querySelector(".app-header [data-action=refresh]");
   refreshButton.hidden = !discoverScreen || isDemo() || !window.MiniAppsConnection?.available();
   refreshButton.disabled = loading || !ready;
   refreshButton.title = S().job ? "Check search results" : S().custom ? "Open search settings" : "Refresh listings";
   refreshButton.setAttribute("aria-label",refreshButton.title);
   document.querySelectorAll("nav button").forEach(tab => {
     if (tab.dataset.value === screen) tab.setAttribute("aria-current", "page");
     else tab.removeAttribute("aria-current");
   });
   const count = document.getElementById("count");
   const saved = C.likes(S()).length;
   count.textContent = saved;
   count.hidden = saved === 0;
   count.closest("button").setAttribute("aria-label",saved ? "Likes, "+saved+" saved" : "Likes");
 }
 function empty(title, copy, buttons = "") {
   return '<section class="empty"><h1>'+esc(title)+'</h1><p class="muted">'+esc(copy)+'</p>'+
     (buttons ? '<div class="choices">'+buttons+'</div>' : "")+'</section>';
 }
 const button=(action,text,cls="secondary",value="")=>'<button class="'+cls+'" data-action="'+action+'" data-value="'+esc(value)+'">'+esc(text)+'</button>';
 function discover() {
   const listings = pending(), p = listings[0];
   if (!p) {
     if (!isDemo() && !S().updatedAt) {
       if (S().job) return empty("Searching Rightmove", "You can come back later. The app will check your search automatically.",button("screen","Search progress","primary","settings"));
       if (loading) return empty("Loading properties", "Reading the latest saved listings.");
       if (window.MiniAppsConnection?.available()) return empty("Listings unavailable", "Try refreshing the feed.", button("refresh","Try again","primary")+button("screen","Feed settings","secondary","settings"));
       return empty("Connect your property feed", "Connect Mini Apps to see homes for sale around Woking.", button("screen","Connection settings","primary","settings")+button("demo","Try the demo"));
     }
     if(!S().listings.length)return empty("No matching properties","Try changing the price range or search radius.",button("screen","Edit search","primary","settings")+button("screen","Likes","secondary","shortlist"));
     if(C.unseen(S()).length){
       const source=activeSource(),narrow=radius()<source.radiusMiles;
       const waiting=locating&&!isDemo()&&narrow;
       const priceChanged=S().minPrice!==undefined&&(S().minPrice!==source.minPrice||S().maxPrice!==source.maxPrice);
       return empty(waiting?"Checking distances…":priceChanged?"No more homes match your filters":"No more homes within "+miles(radius()),
         waiting?"Looking up postcodes and streets around Woking.":"You can change your filters or show all the homes in these results.",
         button("full-radius",narrow&&!priceChanged?"Widen to "+miles(source.radiusMiles):"Clear filters","primary")+
         button("screen","Edit search","secondary","settings")+(S().decisions.length?button("undo","Undo last decision"):""));
     }
     const passed = S().decisions.filter(d => d.choice === "pass").length;
     const summary = C.likes(S()).length+" liked · "+passed+" passed. ";
     return empty(isDemo() ? "End of the demo" : "All homes reviewed",
       summary+(isDemo() ? "You’ve reviewed all the fictional listings." : S().custom ? "Choose a new search in Settings." : "Check back after the next feed update."),
       button("screen","View likes","primary","shortlist")+button("undo","Undo last decision")+(passed ? button("reset-passes","Review passed homes") : ""));
   }
   return '<div class="swipe-glow glow-pass" aria-hidden="true"></div><div class="swipe-glow glow-like" aria-hidden="true"></div><div class="swipe-glow glow-super" aria-hidden="true"></div>'+
     '<div class="deck">'+propertyCard(p,photo,false)+(listings[1]?propertyCard(listings[1],0,true):"")+'</div>';
 }
 function photoContent(p, index) {
   const images = pics(p);
   index = Math.max(0,Math.min(index, images.length-1));
   const age = C.listingAge(p.firstListedDate);
   const freshness = age && (age.days === 0 ? "New today" : "Added "+age.days+"d ago");
   const tenure = String(p.tenure || "").trim();
   const ageBadge = freshness ? '<span class="freshness-badge'+(age.days <= 7 ? ' fresh' : '')+'" title="Listed '+esc(age.date)+'">'+esc(freshness)+'</span>' : "";
   const tenureBadge = tenure && !/^free[\s-]*hold$/i.test(tenure) ? '<span class="tenure-badge">'+esc(tenure)+'</span>' : "";
   const badges = ageBadge || tenureBadge ? '<div class="photo-badges">'+ageBadge+tenureBadge+'</div>' : "";
   const tap = (action, label, unavailable) => '<button data-action="'+action+'" aria-label="'+label+'"'+
     (unavailable ? ' aria-disabled="true" tabindex="-1"' : "")+'></button>';
   const gallery = images.length > 1 ? '<div class="photo-segments" aria-hidden="true">'+
     images.map((_,i)=>'<i'+(i<=index?' class="viewed"':"")+'></i>').join("")+'</div>'+
     '<div class="photo-taps" role="group" aria-label="Photo '+(index+1)+' of '+images.length+'">'+
     tap("prev-photo","Previous photo",index===0)+tap("next-photo","Next photo",index===images.length-1)+'</div>' :
     '<button class="photo-open" data-action="detail" aria-label="Open property details"></button>';
   return '<span class="no-photo">'+icon("photo")+'Photo unavailable</span>'+imageTag(images[index],"Property photo "+(index+1))+
     gallery+badges;
 }
 function propertyCard(p,index,under) {
   const attributes = under ? 'class="card under-card" inert aria-hidden="true"' : 'class="card" id="swipe-card"';
   return '<article '+attributes+' data-id="'+esc(p.id)+'" aria-label="Property card: '+esc(p.address)+'">'+
     '<div class="photo">'+photoContent(p,index)+'</div>'+cardSummary(p)+'<span class="swipe-stamp" aria-hidden="true"></span></article>';
 }
 const likesPage = window.createHouseTinderLikes({view, getState:S, setState, awardSuperLike, getDestinations:()=>data.cardDestinations,
   requestDrives, destinationIcon, paintExtras,
   localities, mode, esc, money, pics, imageTag, safeURL, icon, updateBadge:renderContext});
 const pounds=n=>n.toLocaleString("en-GB");
 const compactPrice=n=>n>=1000000&&n%10000===0?"£"+n/1000000+"m":n>=1000&&n%1000===0?"£"+n/1000+"k":money(n);
 const priceBand=f=>compactPrice(f.minPrice)+" – "+compactPrice(f.maxPrice);
 const fullCriteria=f=>miles(f.radiusMiles)+" · "+priceBand(f);
 const activeSource=()=>C.validSearch(S().custom)?S().custom:C.DAILY;
 function formValues(){
   const f=C.filters(S());
   return draft||{radiusMiles:f.radiusMiles,minPrice:pounds(f.minPrice),maxPrice:pounds(f.maxPrice)};
 }
 function plan(){
   const values=formValues();
   const f={radiusMiles:values.radiusMiles,minPrice:C.priceInput(values.minPrice),maxPrice:C.priceInput(values.maxPrice)};
   if(!C.validSearch(f))return {error:f.minPrice!==null&&f.maxPrice!==null&&f.minPrice>f.maxPrice?
     "Minimum price must be no higher than maximum price.":"Enter both prices between £850,000 and £1,300,000 in whole pounds."};
   if(isDemo()||C.covers(activeSource(),f))return {f,kind:"local"};
   return {f,kind:C.covers(C.DAILY,f)?"daily":"run"};
 }
 function actionText(p){
   if(p.error)return [p.error,"Apply filters"];
   if(isDemo())return ["Demo only. Filters apply to the fictional homes.","Apply filters"];
   if(p.kind==="run"){
     const native=C.sourceSearch(p.f);
     const shorter=native.radiusMiles!==p.f.radiusMiles?" We’ll search "+miles(native.radiusMiles)+" and filter to "+miles(p.f.radiusMiles)+" from Woking station.":"";
     return ["One-off Rightmove search · up to $0.35 of Apify credit and 500 homes. Your daily search stays the same."+shorter,"Search Rightmove"];
   }
   if(p.kind==="daily")return ["These filters fit the daily search. No extra Apify cost.","Use daily results"];
   return [p.f.radiusMiles<activeSource().radiusMiles?"Filters by straight-line distance from Woking station. Homes without a reliable distance are hidden.":"Filters these results on this device. No extra Apify cost.","Apply filters"];
 }
 function searchControls(){
   const job=!isDemo()&&data.live.job;
   if(job)return '<p class="muted">Searching Woking · '+esc(fullCriteria(job.filters))+'</p>'+
     '<p class="muted">You can keep browsing your previous results while Apify works.</p>'+
     (loading?'':button("refresh","Check results","primary")+button("dismiss-job","Stop checking"));
   const values=formValues(),p=plan(),[help,action]=actionText(p);
   const disabled=!isDemo()&&loading?" disabled":"";
   const reset=!S().custom&&p.f&&C.sameSearch(p.f,C.DAILY)&&C.sameSearch(C.filters(S()),C.DAILY);
   const options=C.RADII.map(n=>'<option value="'+n+'"'+(n===values.radiusMiles?' selected':'')+'>'+miles(n)+'</option>').join("");
   const input=(id,label,value)=>'<label for="'+id+'">'+label+'<span class="pounds"><span aria-hidden="true">£</span>'+
     '<input id="'+id+'" aria-describedby="search-help" type="text" inputmode="numeric" maxlength="14" autocomplete="off" value="'+esc(value)+'"'+disabled+'></span></label>';
   return '<div class="setting-row radius-row"><label for="radius">Radius from Woking</label>'+
     '<select id="radius" aria-describedby="search-help"'+disabled+'>'+options+'</select></div>'+
     '<div class="price-inputs">'+input("min-price","Min price",values.minPrice)+input("max-price","Max price",values.maxPrice)+'</div>'+
     '<p id="search-help" role="status" class="muted'+(p.error?' invalid':'')+'">'+esc(help)+'</p>'+
     '<button class="primary" data-action="apply-search" id="apply-search"'+(disabled||p.error?' disabled':'')+'>'+action+'</button>'+
     (isDemo()?"":'<div class="search-actions">'+
       '<button class="secondary" data-action="daily" id="daily-search"'+disabled+(reset?' hidden':'')+'>Back to daily search</button>'+
       (S().custom||S().capped?'<button class="secondary" data-action="new-run" id="new-run"'+(disabled||p.error?' disabled':'')+(p.kind==="run"?' hidden':'')+'>New search · up to $0.35</button>':"")+
       '</div><p class="muted">Daily · '+fullCriteria(C.DAILY)+' · 7am UK</p>');
 }
 function editCriteria(e){
   if(!ready||screen!=="settings"||!["radius","min-price","max-price"].includes(e.target.id))return;
   const values=formValues();
   if(e.target.id==="radius")values.radiusMiles=C.radiusMiles(Number(e.target.value));
   else values[e.target.id==="min-price"?"minPrice":"maxPrice"]=e.target.value;
   draft=values;
   const p=plan(),[help,action]=actionText(p);
   const note=document.getElementById("search-help"),apply=document.getElementById("apply-search"),again=document.getElementById("new-run");
   note.textContent=help;
   note.className=p.error?"muted invalid":"muted";
   apply.textContent=action;
   apply.disabled=!!p.error;
   if(again){again.hidden=p.kind==="run";again.disabled=!!p.error;}
   const daily=document.getElementById("daily-search");
   if(daily)daily.hidden=!S().custom&&p.f&&C.sameSearch(p.f,C.DAILY)&&C.sameSearch(C.filters(S()),C.DAILY);
 }
 document.addEventListener("input",editCriteria);
 document.addEventListener("change",editCriteria);
 function showLocal(f){
   draft=null;
   setState({...S(),...f});
   navigateTo("discover");
 }
 function applyFilters(fresh=false){
   if((loading||data.live.job)&&!isDemo())return;
   const p=plan();
   if(p.error){notify(p.error);return;}
   if(isDemo()||(!fresh&&p.kind==="local"))return showLocal(p.f);
   if(!fresh&&p.kind==="daily")return readDaily(p.f);
   if(!window.MiniAppsConnection?.read()){notify("Connect Mini Apps to search Rightmove.");return;}
   const source=C.sourceSearch(p.f);
   if(!confirm("Search for homes within "+miles(source.radiusMiles)+" of Woking, "+money(source.minPrice)+" to "+money(source.maxPrice)+"?\n\nThis one-off search uses up to $0.35 of Apify credit for up to 500 listings. Your daily search stays unchanged."))return;
   return checkSearch(p.f);
 }
 function backToDaily(){
   if(isDemo()||data.live.job||loading)return;
   if(data.live.custom)return readDaily(C.DAILY);
   showLocal(C.DAILY);
   if(!data.live.updatedAt)refresh(true);
 }
 function destinationList(lines) {
   return [...new Set(lines.filter(line=>typeof line==="string").map(line=>line.trim()).filter(Boolean))];
 }
 view.addEventListener("input", event => {
   if (event.target.id === "drive-addresses") destinationDraft = event.target.value;
   const i=event.target.dataset.cardDestination,field=event.target.dataset.cardField;
   if((i==="0"||i==="1"||i==="2")&&(field==="label"||field==="address")){
     if(!cardDestinationDraft)cardDestinationDraft=data.cardDestinations.map(d=>({...d}));
     cardDestinationDraft[Number(i)][field]=event.target.value;
   }
 });
 function saveDestinations() {
   const field = view.querySelector("#drive-addresses");
   data.destinations = destinationList(field.value.split("\n"));
   if (data.driveTo !== stationName && !mapDestinations().includes(data.driveTo)) data.driveTo = "";
   destinationDraft = null;
   field.value = data.destinations.join("\n");
   persist();
   notify(storageOK ? "Driving destinations saved" : "Driving destinations updated for this session");
 }
 function cardDestinationSettings() {
   const rows=cardDestinationDraft||data.cardDestinations;
   return '<p class="muted">Add up to three UK destinations for driving miles and time on every property card. Addresses are saved on this device and sent to Google only when calculating a route. Use a full address or postcode for accuracy.</p>'+
     rows.map((d,i)=>'<div class="card-destination-fields"><label for="card-label-'+i+'">Display name</label><input type="text" id="card-label-'+i+'" data-card-destination="'+i+'" data-card-field="label" maxlength="28" value="'+esc(d.label)+'" autocomplete="off">'+
     '<label for="card-address-'+i+'">Address or postcode</label><textarea id="card-address-'+i+'" data-card-destination="'+i+'" data-card-field="address" maxlength="240" rows="2" placeholder="Full UK address or postcode">'+esc(d.address)+'</textarea></div>').join("")+
     '<p class="muted">Leave an address blank to hide its row. The nearest National Rail station is automatic. Each displayed driving route uses one Google Routes calculation for the visible home and the next rendered card.</p>'+
     button("save-card-destinations","Save card destinations");
 }
 function saveCardDestinations() {
   const rows=[0,1,2].map(i=>({label:view.querySelector("#card-label-"+i).value,address:view.querySelector("#card-address-"+i).value}));
   if(rows.some(d=>/[\x00-\x1f@<>:]/.test(d.address.trim())||d.address.trim().length>240||d.label.trim().length>28)){
     notify("Enter a UK address or postcode on one line.");return;
   }
   data.cardDestinations=window.StationDrive.cardDestinations(rows);
   if(data.driveTo!==stationName&&!mapDestinations().includes(data.driveTo))data.driveTo="";
   cardDestinationDraft=null;
   extraDrive.reset();
   persist();
   render();
   notify(storageOK?"Card destinations saved":"Card destinations updated for this session");
 }
 function markedHomes(){
   if(!S().offMarket?.length)return "";
   return '<section class="settings-section"><h2>Marked off market</h2>'+
     '<p class="muted">These homes stay out of Discover on this device. Clear a mark to follow the listing feed again.</p>'+
     S().offMarket.map(p=>'<div class="setting-row market-row"><span>'+esc(p.address)+'<br><small>'+money(p.price)+'</small></span>'+
       button("restore-market","Clear mark","secondary",p.id)+'</div>').join("")+'</section>';
 }
 function settings() {
   const connected = !!window.MiniAppsConnection?.available(), modeName = isDemo() ? "Fictional demo" : S().custom ? "One-off results" : "Daily feed";
   const connect = '<a class="'+(connected || isDemo() ? "secondary" : "primary")+'" href="../launcher/settings.html">Mini Apps connection settings</a>';
   const switchFeed = isDemo() ? button("live","Use live feed",connected ? "primary" : "secondary") : button("demo","Try fictional demo");
   const feedControls = isDemo() && connected ? switchFeed+connect : connect+switchFeed;
   const status = feedStatus();
   const criteria = [["Bedrooms / property type","Any"],["Listing type","For sale"]];
   return '<div class="section-head"><h1>Settings</h1></div>'+
     '<section class="settings-section"><h2>Property feed</h2><p><strong>'+modeName+'</strong> · Mini Apps '+(connected?"connected":"disconnected")+'</p>'+
     '<p class="muted">Woking + '+esc(fullCriteria(C.filters(S())))+'</p>'+
     (status?'<p class="muted">'+esc(status)+'</p>':"")+feedControls+'</section>'+
     '<section class="settings-section"><h2>Search criteria</h2>'+searchControls()+'<dl>'+criteria.map(([label,value])=>'<div class="setting-row"><dt>'+label+'</dt><dd>'+value+'</dd></div>').join("")+'</dl></section>'+
     '<section class="settings-section"><h2>Card destinations</h2>'+cardDestinationSettings()+'</section>'+
     '<section class="settings-section"><h2>Other map destinations</h2><label for="drive-addresses">One address or postcode per line</label>'+
     '<textarea id="drive-addresses" rows="3">'+esc(destinationDraft ?? data.destinations.join("\n"))+'</textarea>'+
     button("save-destinations","Save destinations")+'</section>'+
     markedHomes()+
     '<section class="settings-section"><h2>History</h2><p class="muted">Likes and passes are saved on this device. Live and demo histories are separate.</p>'+
     button("reset-passes","Review passed homes")+button("clear","Clear all "+(isDemo()?"demo":"live")+" decisions","danger")+'</section>'+
     '<section class="settings-section"><h2>Setup and data sources</h2><p class="muted">Apify runs daily at 7am UK time. Refresh reads the latest successful run. A missing home may have fallen outside the newest 500 results. Sold STC listings count towards the 500 but are excluded from Discover. One-off searches only get new listings when you run them again.</p>'+
     '<div class="setup-links"><a href="privacy.html" target="_blank" rel="noopener noreferrer">Privacy and terms '+icon("external")+'</a><a href="https://console.apify.com/" target="_blank" rel="noopener noreferrer">Apify Console '+icon("external")+'</a>'+
     '<a href="https://github.com/fathern8092/mini-apps/blob/main/house-tinder/README.md" target="_blank" rel="noopener noreferrer">Feed setup instructions '+icon("external")+'</a></div>'+
     '<p class="muted">The card shows drives to the geographically nearest National Rail station and your configured destinations from the listing pin, postcode or street. Station locations use DfT NaPTAN (Open Government Licence). Pins can be approximate. Times exclude live traffic. Search radius and straight-line estimates still use direct distance. Local estimates use OS Open Names. Contains OS data © Crown copyright and database rights 2026. <a href="https://www.nationalarchives.gov.uk/doc/open-government-licence/version/3/" target="_blank" rel="noopener noreferrer">Open Government Licence</a>.</p></section>';
 }
 function render() {
   swipe?.destroy();
   swipe = null;
   renderContext();
   if (screen === "shortlist") likesPage.mount();
   else {
     if (view.querySelector(".likes-screen")) likesPage.leave();
     view.innerHTML = screen === "discover" ? discover() : settings();
   }
   syncDrive();
   actions.hidden = screen !== "discover" || !current();
   undoButton.disabled = !S().decisions.length;
   if (!actions.hidden) {
     attachSwipe();
     if (!data.swipeHintSeen) {
       data.swipeHintSeen = true;
       persist();
       notify("Swipe left to pass, right to like, or up to Super Like.");
     }
   }
 }
 function lookup(id){
   if(!id)return;
   if(screen==="shortlist")return C.likes(S()).find(p=>p.id===id);
   return S().listings.find(p=>p.id===id)||C.likes(S()).find(p=>p.id===id);
 }
 function detailSection(title, content, count, action = "") {
   const total = count > 1 ? '<span class="detail-count">'+count+'</span>' : "";
   const heading = '<h2>'+title+total+'</h2>';
   const header = action ? '<div class="gallery-heading">'+heading+action+'</div>' : heading;
   return '<section class="detail-section">'+header+content+'</section>';
 }
 function gallery(title, label, urls) {
   if (!urls.length) return "";
   const photos = label === "photo";
   const cue = photos ? "" : '<span class="zoom-cue" aria-hidden="true">Tap to zoom</span>';
   const images = urls.map((src,i)=>
     '<a href="'+esc(src)+'" target="_blank" rel="noopener noreferrer" aria-label="Open '+label+' '+(i+1)+'">'+imageTag(src,label+" "+(i+1),i>0)+cue+'</a>'
   ).join("");
   if (!photos) return detailSection(title, '<div class="detail-images floorplans">'+images+'</div>', urls.length);
   const toggle = urls.length > 1 ? '<button class="gallery-toggle" data-action="photo-grid" aria-controls="detail-photos" aria-expanded="false"><span>See all</span>'+icon("next")+'</button>' : "";
   return detailSection(title, '<div id="detail-photos" class="detail-images photo-strip">'+images+'</div>', urls.length, toggle);
 }
 function locationMap(location, destination) {
   const query = encodeURIComponent(location.query);
   const base = "https://www.google.com/maps";
   const end = encodeURIComponent(destination);
   const map = destination ? base+"?output=embed&dirflg=d&hl=en-GB&units=imperial&saddr="+query+"&daddr="+end : base+"?output=embed&q="+query;
   const link = destination ? base+"/dir/?api=1&travelmode=driving&origin="+query+"&destination="+end : base+"/search/?api=1&query="+query;
   const title = destination ? "Driving distance and time to "+destination : "Listing location on Google Maps";
   return '<iframe class="location-map'+(destination?' driving-map':'')+'" title="'+esc(title)+'" loading="lazy" src="'+esc(map)+'" referrerpolicy="no-referrer"></iframe>'+
     '<a class="secondary map-link" href="'+esc(link)+'" target="_blank" rel="noopener noreferrer">'+(destination?"Open driving directions":"Open in Google Maps")+' '+icon("external")+'</a>';
 }
 function locationSection(p) {
   const location = C.mapLocation(p);
   if (!location) return "";
   const caption = isDemo() ? "Illustrative location for this demo." : location.approximate ? "Approximate location based on the listed address." : "";
   const selector = '<div class="drive-picker"><label for="drive-to">Driving distance</label><select id="drive-to">'+
     '<option value="">Show property pin</option><optgroup label="Drive to">'+[stationName,...mapDestinations().filter(x=>x!==stationName)].map(address=>
       '<option value="'+esc(address)+'"'+(address===data.driveTo?' selected':'')+'>'+esc(address===stationName?"Woking station":extraDestinations().find(d=>d.address===address)?.label||address)+'</option>').join("")+
     '</optgroup></select></div>';
   return detailSection("Location",
     (p.address?'<p class="map-address">'+esc(p.address)+'</p>':"")+
     (caption?'<p class="muted">'+caption+'</p>':"")+
     selector+'<div class="location-view">'+locationMap(location,data.driveTo)+'</div>');
 }
 dialog.addEventListener("change", event => {
   if (event.target.id !== "drive-to") return;
   const location = C.mapLocation(lookup(detailOrigin.id));
   data.driveTo = event.target.value;
   persist();
   dialog.querySelector(".location-view").innerHTML = locationMap(location,data.driveTo);
 });
 function descriptionSection(text) {
   if (!text) return "";
   if (text.length <= 300) return detailSection("Description", '<p class="description">'+esc(text)+'</p>');
   const preview = text.slice(0,240).replace(/\s+\S*$/, "");
   return detailSection("Description", '<p class="description">'+esc(preview)+'<span class="ellipsis">…</span>'+
     '<span id="description-rest" hidden>'+esc(text.slice(preview.length))+'</span></p>'+
     '<button class="read-more" data-action="description" aria-controls="description-rest" aria-expanded="false">Read more</button>');
 }
 function marketDetails(p){
   const label=C.marketLabel(p,S()), marked=C.marked(S(),p.id);
   const note=marked ? "You marked this home off market on this device." :
     label==="Not in latest results" ? "The price may have changed or the search may have reached its limit. Check the original listing for availability." : "";
   return (label?'<p class="market-status">'+esc(label)+'</p>':"")+
     (note?'<p class="muted">'+note+'</p>':"");
 }
 function changeMarketMark(id,hide){
   if(starPending || closingDetails)return;
   if(hide){
     const p=lookup(id);
     if(!p || !dialog.open || detailOrigin?.id!==id ||
        !confirm("Mark "+p.address+" off market? It will stay out of Discover until you clear the mark in Settings. Any like will be kept."))return;
     setState(C.markOffMarket(S(),p));
   }else setState(C.clearMark(S(),id));
   photo=0;
   render();
   if(dialog.open)closeDetails();
   notify(hide?"Marked off market":"Mark cleared");
 }
 function showDetails(p) {
   // A background refresh must not replace the card the Back control returns to.
   feedRequest?.abort("details-open");
   const url = safeURL(p.url), features = Array.isArray(p.features) ? p.features : [];
   const age = C.listingAge(p.firstListedDate);
   const metadata = [p.tenure, age && "Listed "+age.date+" ("+age.relative+")", isDemo() && "Fictional demo listing"].filter(Boolean);
   const floorplans = pics(p,"floorplans");
   dialog.innerHTML = '<header class="detail-header"><button class="icon-button" data-action="close-detail" aria-label="Back" title="Back" autofocus>'+icon("back")+'</button>'+
     '<h1 id="detail-title">Property details</h1>'+
     (url?'<a class="icon-button" href="'+esc(url)+'" target="_blank" rel="noopener noreferrer" aria-label="Open original listing" title="Open original listing">'+icon("external")+'</a>':"")+'</header>'+
     '<div class="detail-content"><div class="detail-overview">'+marketDetails(p)+cardSummary(p,false)+
     (metadata.length?'<p class="detail-metadata">'+metadata.map(esc).join(" · ")+'</p>':"")+'</div>'+
     gallery("Photos","photo",pics(p))+gallery(floorplans.length===1?"Floorplan":"Floorplans","floorplan",floorplans)+locationSection(p)+
     (features.length?detailSection("Key features",'<ul>'+features.map(x=>'<li>'+esc(x)+'</li>').join("")+'</ul>'):"")+
     descriptionSection(p.description)+(p.agent?'<p class="muted">Listed by '+esc(p.agent)+'</p>':"")+
     '<div class="market-controls">'+(C.marked(S(),p.id)?button("restore-market","Clear mark","secondary",p.id):
       button("mark-off-market","Mark off market","secondary",p.id))+'</div></div>';
   if (detailOrigin.screen === "discover") {
     const footer = document.createElement("footer");
     footer.className = "detail-decisions";
     footer.setAttribute("aria-label","Property decisions");
     for (const button of actions.querySelectorAll(".pass, .like, .super-like")) footer.append(button.cloneNode(true));
     dialog.append(footer);
   }
   if (!dialog.open) dialog.showModal();
   syncDrive();
 }
 // Keep only the return location in session history. Listing data stays in the app store.
 let detailOrigin = null, closingDetails = false;
 function openDetails(p, trigger) {
   if (!p || dialog.open) return;
   detailOrigin = {version:appKey, id:p.id, mode:mode(), screen, photo, top:scroller.scrollTop, trigger:trigger.className};
   history.pushState({...history.state, houseTinderDetail:detailOrigin}, "");
   showDetails(p);
 }
 function closeDetails() {
   if (closingDetails || !dialog.open) return;
   closingDetails = true;
   history.back();
 }
 function restoreOrigin(origin) {
   const property = lookup(origin.id);
   if (origin.mode !== mode() || !property) return false;
   const targetPhoto = origin.screen === "discover" && pending()[0]?.id === origin.id ? origin.photo : 0;
   if (screen !== origin.screen || photo !== targetPhoto) {
     screen = origin.screen;
     photo = targetPhoto;
     render();
   }
   let trigger;
   if (screen === "shortlist") trigger = Array.from(view.querySelectorAll(".saved-open")).find(el=>el.dataset.value===origin.id);
   else trigger = (origin.trigger === "photo-open" && view.querySelector("#swipe-card .photo-open")) || view.querySelector("#swipe-card .summary-open") || view.querySelector(".empty button");
   scroller.scrollTop = origin.top;
   trigger?.focus({preventScroll:true});
   return true;
 }
 function syncDetailHistory() {
   if (!ready) return;
   let next = history.state?.houseTinderDetail;
   if(next && next.version!==appKey){
     const state={...history.state};
     delete state.houseTinderDetail;
     history.replaceState(state,"");
     next=null;
   }
   closingDetails = false;
   if (dialog.open) {
     dialog.close();
     dialog.replaceChildren();
   }
   if (next && restoreOrigin(next) && (next.screen !== "discover" || current()?.id === next.id)) {
     detailOrigin = next;
     showDetails(lookup(next.id));
   } else {
     if (detailOrigin) restoreOrigin(detailOrigin);
     detailOrigin = null;
     syncDrive();
     if(!isDemo()&&data.live.job&&!loading&&!pollTimer) scheduleCheck();
   }
 }
 dialog.addEventListener("cancel", event => { event.preventDefault(); closeDetails(); });
 window.addEventListener("popstate", syncDetailHistory);
 async function commitDecision(property, choice) {
   if (choice==="super-like") {
     if (!await awardSuperLike(property)) return false;
   } else {
     if (starPending) return false;
     setState(C.decide(S(),property,choice));
   }
   clearStarWarning();
   photo = 0;
   renderContext();
   decisionStatus.textContent = {"like":"Saved to Likes", "pass":"Passed", "super-like":"Super Liked and saved to Likes"}[choice];
   return true;
 }
 async function decideFromDetails(choice) {
   const property = current();
   if (closingDetails || detailOrigin?.screen !== "discover" || !property || detailOrigin.id !== property.id) return;
   if (!await commitDecision(property,choice) || !dialog.open || detailOrigin?.id!==property.id) return;
   render();
   closeDetails();
 }
 function attachSwipe(){
   const card=main.querySelector("#swipe-card");
   if(!card)return;
   const under=main.querySelector(".under-card");
   swipe=window.HouseSwipe(card,under,{
     commit(choice){
       return commitDecision(current(),choice);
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
       syncDrive();
       undoButton.disabled=false;
       attachSwipe();
     }
   });
 }
 async function readJSON(response){const maximum=32*1024*1024;if(Number(response.headers.get("Content-Length"))>maximum)throw Error("Listing feed too large.");const reader=response.body?.getReader();if(!reader)return response.json();const chunks=[];let size=0;try{for(;;){const {done,value}=await reader.read();if(done)break;size+=value.byteLength;if(size>maximum){await reader.cancel();throw Error("Listing feed too large.");}chunks.push(value);}}finally{reader.releaseLock();}const out=new Uint8Array(size);let off=0;for(const chunk of chunks){out.set(chunk,off);off+=chunk.byteLength;}return JSON.parse(new TextDecoder().decode(out));}
 let pollTimer=null,checks=0;
 function validFeed(body){
   return Array.isArray(body?.listings)&&body.listings.length<=500&&body.limit===500&&Number.isInteger(body.rawCount)&&body.rawCount>=body.listings.length&&body.rawCount<=500&&C.validUnavailable(body.unavailable)&&Number.isFinite(Date.parse(body.updatedAt))&&
     body.listings.every(p=>p&&typeof p.id==="string"&&typeof p.address==="string"&&Number.isFinite(p.price));
 }
 async function service(path,payload,controller=new AbortController()){
   const conn=window.MiniAppsConnection?.read();
   if(!conn)throw Error("Connect Mini Apps in Settings to enable the live feed.");
   const timer=setTimeout(()=>controller.abort(),(path==="station-drive"||path==="extra-drives")?12000:30000);
   if(path==="listings"||path==="search/status")feedRequest=controller;
   try{
     const headers={Authorization:"Bearer "+conn.token};
     if(payload)headers["Content-Type"]="application/json";
     const r=await fetch(conn.url+"/house-tinder/"+path,{method:payload?"POST":"GET",headers,
       body:payload?JSON.stringify(payload):undefined,signal:controller.signal,cache:"no-store",credentials:"omit",redirect:"error",referrerPolicy:"no-referrer"});
     const body=await readJSON(r);
     controller.signal.throwIfAborted();
     if(!r.ok)throw Object.assign(Error(r.status===404?"House Tinder search service needs updating.":body?.error||"The property service is unavailable."),{status:r.status});
     return body;
   }catch(error){
     if(controller.signal.reason==="details-open")throw Error("details-open");
     throw error;
   }finally{
     clearTimeout(timer);
     if(feedRequest===controller)feedRequest=null;
   }
 }
 function refresh(force=false,manual=false){
   if(!ready||loading||isDemo()||dialog.open)return;
   if(data.live.job){
     if(force)checks=0;
     if(force||(!pollTimer&&checks<60))return checkSearch();
     return;
   }
   if(data.live.custom && manual){navigateTo("settings");notify("Choose New search to update one-off results.");return;}
   if(force||Date.now()-lastFetch>=900000)return readDaily(undefined,!!data.live.custom);
 }
 async function readDaily(filters,keepDeck=false){
   if(loading||isDemo()||data.live.job)return;
   if(!window.MiniAppsConnection?.read()){message=noConnection;render();return;}
   loading=true;message="Checking the daily search…";lastFetch=Date.now();render();
   try{
     const body=await service("listings");
     if(!validFeed(body)||!C.validSearch(body.search)||!C.sameSearch(body.search,C.DAILY))throw Error("Waiting for the new 5-mile, £850k–£1.3m, 500-property daily search. Previous data is unchanged.");
     if(swipe?.busy){message="Refresh again after swiping to see the latest homes.";lastFetch=0;return;}
     const previousId=current()?.id;
     if(Date.parse(body.updatedAt)<Date.parse(lastDaily()))
       throw Error("The daily feed is older than the saved results. Previous results kept.");
     const checked=C.feed(data.live,body.listings,body.updatedAt,body.capped===true,{unavailable:body.unavailable,keepDeck});
     data.live={...checked,...filters,rawCount:keepDeck?data.live.rawCount:body.rawCount,dailyAt:body.updatedAt,custom:keepDeck?data.live.custom:null};
     if(!isDemo()){
       if(filters||previousId!==pending()[0]?.id)photo=0;
       if(filters&&screen==="settings"){draft=null;screen="discover";scroller.scrollTop=0;}
     }
     persist();message="";
   }catch(e){
     message=e.message==="details-open"?"":e.name==="AbortError"?"Listing feed timed out. Previous results kept.":String(e.message||"Feed unavailable. Previous results kept.").slice(0,220);
     lastFetch=0;
   }finally{loading=false;finishUpdate();}
 }
 function finishUpdate(){
   if(dialog.open||swipe?.busy)renderContext();
   else render();
 }
 function scheduleCheck(){
   if(checks>=60){message="Still waiting. Tap Refresh to check this search again.";return;}
   if(document.hidden||isDemo())return;
   pollTimer=setTimeout(()=>{pollTimer=null;checkSearch();},5000);
 }
 async function checkSearch(requested){
   if(loading||isDemo()||dialog.open)return;
   if(requested?data.live.job:!data.live.job)return;
   clearTimeout(pollTimer);pollTimer=null;
   loading=true;message=requested?"Starting your one-off search…":"Checking your search…";
   if(requested||screen==="settings")render();
   else renderContext();
   let starting=!!requested;
   try{
     if(requested){
       const {ticket}=await service("search",{...C.sourceSearch(requested),confirmCharge:true});
       if(typeof ticket!=="string"||!ticket||ticket.length>512)throw Error("Missing search receipt.");
       data.live.job={ticket,filters:requested};
       checks=0;persist();starting=false;
     }
     if(dialog.open||isDemo()){message="Check your search when you return.";return;}
     const {ticket,filters}=data.live.job;
     checks++;
     const body=await service("search/status",{ticket});
     if(body?.status==="pending"||swipe?.busy){
       message="Searching Rightmove · "+fullCriteria(filters)+". Showing previous results.";
       scheduleCheck();
       return;
     }
     if(body?.status!=="ready"||!validFeed(body)||!C.validSearch(body.search)||!C.sameSearch(body.search,C.sourceSearch(filters)))
       throw Error("Unexpected results. Your previous search is unchanged.");
     const rows=body.listings.filter(p=>p.price>=filters.minPrice&&p.price<=filters.maxPrice);
     data.live={...C.feed(data.live,rows,body.updatedAt,body.capped===true,{unavailable:body.unavailable,source:body.search}),...filters,rawCount:body.rawCount,custom:body.search,job:null};
     if(!isDemo()){
       draft=null;photo=0;
       if(screen==="settings")screen="discover";
       if(screen==="discover")scroller.scrollTop=0;
     }
     persist();message="";
   }catch(e){
     if(e.message==="details-open"){message="Check your search when you return.";return;}
     if(!starting&&(e.status===410||e.status===400)){data.live.job=null;persist();}
     message=starting&&(!e.status||e.status===502||e.status===504)?"Start unconfirmed. Check Apify runs before starting another search.":
       String(e.name==="AbortError"?"Search check timed out.":e.message||"Search unavailable.").slice(0,200);
     if(data.live.job)message+=" Refresh checks again at no cost.";
   }finally{loading=false;finishUpdate();}
 }
 function dismissJob(){
   if(loading||isDemo()||!data.live.job||!confirm("Stop checking this search? The Apify run may still finish and use credit."))return;
   clearTimeout(pollTimer);pollTimer=null;
   data.live.job=null;message="";draft=null;persist();render();
 }
 function navigateTo(next) {
   clearStarWarning();
   draft=null;
   destinationDraft=null;
   screen = next;
   photo = 0;
   render();
   scroller.scrollTop = 0;
 }
 function switchMode(next) {
   clearTimeout(pollTimer);pollTimer=null;
   data.mode = next;
   message = "";
   persist();
   navigateTo("discover");
   if (next === "live") refresh(true);
 }
 function changePhoto(step, trigger) {
   const p = current();
   if (!p || trigger.getAttribute("aria-disabled") === "true") return;
   photo = Math.max(0, Math.min(photo+step, pics(p).length-1));
   const container = view.querySelector("#swipe-card .photo");
   const restoreFocus = trigger === document.activeElement;
   container.innerHTML = photoContent(p,photo);
   if (restoreFocus) {
     const enabled = 'button:not([aria-disabled="true"])';
     const target = container.querySelector(enabled+'[data-action="'+trigger.dataset.action+'"]') || container.querySelector(enabled);
     target?.focus({preventScroll:true});
   }
 }
 document.addEventListener("click", event => {
   const el = event.target.closest("[data-action]");
   if (!el || !ready || (swipe?.exiting && el.closest("#swipe-card"))) return;
   const action = el.dataset.action, value = el.dataset.value;
   switch (action) {
     case "full-radius": showLocal(activeSource()); break;
     case "apply-search": applyFilters(); break;
     case "save-destinations": saveDestinations(); break;
     case "save-card-destinations": saveCardDestinations(); break;
     case "new-run": applyFilters(true); break;
     case "daily": backToDaily(); break;
     case "dismiss-job": dismissJob(); break;
     case "screen": navigateTo(value); break;
     case "refresh":
       if (extraDrive.failed()) {extraDrive.retryFailed();syncDrive();}
       refresh(true,true); break;
     case "detail": openDetails(value ? lookup(value) : current(), el); break;
     case "mark-off-market": changeMarketMark(value,true); break;
     case "restore-market": changeMarketMark(value,false); break;
     case "close-detail": closeDetails(); break;
     case "photo-grid": {
       const photos = dialog.querySelector("#detail-photos");
       const expanded = photos.classList.toggle("photo-grid");
       photos.classList.toggle("photo-strip", !expanded);
       el.setAttribute("aria-expanded", String(expanded));
       el.querySelector("span").textContent = expanded ? "View strip" : "See all";
       break;
     }
     case "description": {
       const rest = dialog.querySelector("#description-rest");
       rest.hidden = !rest.hidden;
       dialog.querySelector(".ellipsis").hidden = !rest.hidden;
       el.setAttribute("aria-expanded",String(!rest.hidden));
       el.textContent = rest.hidden ? "Read more" : "Read less";
       break;
     }
     case "prev-photo": changePhoto(-1, el); break;
     case "next-photo": changePhoto(1, el); break;
     case "like":
     case "super-like":
     case "pass":
       if (dialog.open) decideFromDetails(action);
       else swipe?.choose(action);
       break;
     case "undo":
       if (S().decisions.length) {
         setState(C.undo(S()));
         photo = 0;
         render();
         decisionStatus.textContent = "Last swipe undone";
       }
       break;
     case "reset-passes":
       if (confirm("Show passed properties again? Your likes will be kept.")) {
         setState(C.resetPasses(S()));
         navigateTo("discover");
       }
       break;
     case "clear":
       if (confirm("Clear all "+(isDemo()?"demo":"live")+" likes and passes on this device?")) {
         setState({...S(), decisions:[]});
         photo = 0;
         render();
         decisionStatus.textContent = "Swipe history cleared";
       }
       break;
     case "demo": switchMode("demo"); break;
     case "live": switchMode("live"); break;
   }
 });
 // Full-size photos open in their own document and keep the browser's zoom controls.
 for (const type of ["gesturestart", "gesturechange"]) {
   document.addEventListener(type, event => event.preventDefault(), {passive:false});
 }
 document.addEventListener("wheel", event => {
   if (event.ctrlKey) event.preventDefault();
 }, {passive:false});
 document.addEventListener("keydown", event => {
   if ((event.ctrlKey || event.metaKey) && !event.altKey && ["+", "=", "-", "0"].includes(event.key)) {
     event.preventDefault();
   }
 });
 document.addEventListener("keydown",e=>{if(!ready||dialog.open||screen!=="discover"||e.target.closest("button,a,input,textarea"))return;if(e.key==="ArrowLeft"||e.key==="ArrowRight"){e.preventDefault();if(!e.repeat)swipe?.choose(e.key==="ArrowRight"?"like":"pass");}});
 document.addEventListener("error", event => {
   const img = event.target;
   if (!(img instanceof HTMLImageElement) || img.closest("header")) return;
   const link = img.closest(".detail-images a");
   if (link) {
     const fallback = document.createElement("p");
     fallback.className = "muted";
     fallback.textContent = img.alt+" unavailable";
     link.replaceWith(fallback);
   } else img.hidden = true;
 }, true);
 // A foreground session can span the UK morning run. Wait for it to finish
 // and check again if the latest *successful* dataset is still yesterday's.
 const lastDaily=()=>data.live.dailyAt || (data.live.custom ? null : data.live.updatedAt);
 function checkMorningRun(){
   if(!ready || document.hidden || isDemo() || loading || dialog.open || swipe?.busy || starPending ||
      screen==="settings" || data.live.job || !window.MiniAppsConnection?.available())return;
   if(C.dailyDue(lastDaily()))refresh();
 }
 setInterval(checkMorningRun,5*60000);
 document.addEventListener("visibilitychange",()=>{if(ready){syncDrive();if(!document.hidden)refresh();}});
 window.addEventListener("offline",()=>{
   if (ready && screen==="shortlist") {likesPage.resetRoutes();syncDrive();}
 });
 window.addEventListener("online",()=>{
   if (!ready) return;
   checkMorningRun();
   if (screen==="shortlist") {likesPage.resetRoutes();syncDrive();}
   else if (extraDrive.failed()) {extraDrive.retryFailed();syncDrive();}
 });
 window.MiniAppsConnection?.onChange(()=>{
   extraDrive.reset();
   likesPage.resetRoutes();
   if(ready && !isDemo()){syncDrive();refresh(true);}
 });
 async function loadGeodata(){
  try{
    const r=await fetch("woking-geodata.json",{cache:"no-cache",credentials:"omit",signal:globalThis.AbortSignal?.timeout?.(15000)});
    if(!r.ok)return;
    const d=await r.json();
    if(d?.version!==1||!d.roads||!d.postcodes||Object.keys(d.roads).length<100)return;
    geodata=d;
    for (const roads of Object.values(d.roads)) {
      for (const [,place] of roads) if (place) localities.add(place.toLowerCase());
    }
  }catch{ /* Listings with their own distances still work without the index. */ }
  finally{
    locating=false;
    if (ready && screen==="shortlist" && !dialog.open) likesPage.mount();
    if(ready&&screen==="discover"&&!isDemo()&&!dialog.open&&!swipe?.busy){
      if(current()?.id!==pending()[0]?.id)photo=0;
      render();
    }
  }
 }
 initDB().then(()=>{ready=true;render();syncDetailHistory();if(!isDemo())refresh(true);});
 loadGeodata();
})();
