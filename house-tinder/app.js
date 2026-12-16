"use strict";
window.HouseTinderDemo = [{"id":"demo-1","price":995000,"address":"Horsell · Example property","type":"Detached","bedrooms":4,"bathrooms":2,"sizeSqFt":1850,"images":["demo-1.svg","demo-2.svg"],"floorplans":[],"description":"Fictional example of a four-bedroom family home. The artwork and details are illustrative, not a real listing.","features":["Illustrative garden","Illustrative open-plan living"],"latitude":51.333,"longitude":-0.572,"firstListedDate":"2026-12-04","listingDateIsMinimum":true,"lastReducedDate":"2026-12-04","tenure":"Freehold","nearestRailStation":{"id":"9100WOKING","name":"Woking","source":"naptan"}},{"id":"demo-2","price":1150000,"address":"Pyrford · Example property","type":"Detached","bedrooms":5,"bathrooms":3,"sizeSqFt":2450,"images":["demo-2.svg"],"floorplans":[],"description":"Fictional example for testing Likes. No real property is represented.","features":["Illustrative driveway"],"latitude":51.303,"longitude":-0.501,"firstListedDate":"2026-11-27","tenure":"Freehold","nearestRailStation":{"id":"9100WBYFLET","name":"West Byfleet","source":"naptan"}},{"id":"demo-3","price":925000,"address":"West Byfleet · Example property","type":"Semi-detached","bedrooms":3,"bathrooms":2,"sizeSqFt":1400,"images":["demo-3.svg"],"floorplans":[],"description":"Fictional example. Connect an authorised listing feed to see actual houses.","features":[],"latitude":51.337,"longitude":-0.505,"firstListedDate":"2026-12-09","tenure":"Freehold","nearestRailStation":{"id":"9100WBYFLET","name":"West Byfleet","source":"naptan"}}];
(function appBootstrap(){
 const C=window.HouseTinderCore,main=document.getElementById("main"),ctx=document.getElementById("context"),dialog=document.getElementById("details"),toast=document.getElementById("toast");
 const accounts=window.HouseAccounts;
 const signedOut=()=>!accounts.session && !isDemo();
 let householdReady=false;
 const profile=()=>accounts.snapshot?.profile||null;
 const isPaired=()=>!!profile()?.paired;
 const myName=()=>profile()?.name||accounts.session?.name||"";
 const partnerLabel=(fallback="your partner")=>profile()?.partnerName||fallback;
 const partnerTitle=()=>profile()?.partnerName||"Your partner";
 const joinStorageKey="house-tinder.pending-join";
 let pendingJoinCode="", invitePreview=null, invitePreviewCode="", invitePreviewError="", loadingInvite=false, openingPairScreen=false, editingName=false;
 try{pendingJoinCode=sessionStorage.getItem(joinStorageKey)||"";}catch{}
 const formatCode=code=>code&&code.length===8?code.slice(0,4)+"-"+code.slice(4):code||"";
 const cleanJoinCode=value=>String(value??"").toUpperCase().replace(/[\s-]+/g,"");
 function setPendingJoin(code){
   const clean=cleanJoinCode(code);
   pendingJoinCode=/^[23456789ABCDEFGHJKLMNPQRSTUVWXYZ]{8}$/.test(clean)?clean:"";
   invitePreview=null;invitePreviewCode="";invitePreviewError="";
   try{
     if(pendingJoinCode)sessionStorage.setItem(joinStorageKey,pendingJoinCode);
     else sessionStorage.removeItem(joinStorageKey);
   }catch{}
 }
 const view = document.getElementById("view");
 const scroller = document.getElementById("scroll-content");
 const decisionStatus = document.getElementById("decision-status");
 const actions = main.querySelector(".actions");
 const undoButton = actions.querySelector(".undo");
 const localities = new Set();
 const noConnection = "Mini Apps is disconnected.";
 let geodata=null, locating=true, feedRequest=null, draft=null, settingsPage="main";
 const demoRows=window.HouseTinderDemo;const format=new Intl.NumberFormat("en-GB",{style:"currency",currency:"GBP",maximumFractionDigits:0});
 let data=C.freshState(demoRows,window.StationDrive.cardDestinations()),screen="discover",photo=0,loading=false,message="",lastFetch=0,db=null,storageOK=true,ready=false,toastTimer,swipe=null,saveChain=Promise.resolve();
 const mode=()=>data.mode, S=()=>data[mode()], isDemo=()=>mode()==="demo";
 const radius=()=>C.filters(S()).radiusMiles;
 const miles=n=>n+(n===1?" mile":" miles");
 let catalogueReady=false,expiryTimer,previousFeed=false;
 const verifiedAt=()=>data.live.reconciliation?.verifiedAt??data.live.updatedAt;
 const feedAgeLimit=()=>previousFeed?C.previousAgeLimit:C.catalogueAgeLimit;
 const verified=()=>isDemo() || (householdReady && catalogueReady && C.recent(verifiedAt(),Date.now(),feedAgeLimit()));
 function marketLabel(p){
   if(C.marked(S(),p.id))return C.marketLabel(p,S());
   if(!isDemo()&&p.catalogueStatus && !(Date.parse(data.live.updatedAt)>Date.parse(p.checkedAt))){
     if(p.catalogueStatus==="available")return C.recent(p.checkedAt)?"":"Availability unconfirmed";
     return C.marketLabel(p,{market:{[p.id]:{status:p.catalogueStatus}}});
   }
   if(!verified()&&!C.marked(S(),p.id))return "Availability unconfirmed";
   return C.marketLabel(p,S());
 }
 let priorityHomes;
 const matchDecisionIds=new Set();
 function canUndoDiscover(){
   return !!C.undoTarget(S(),C.filters(S()),geodata,isDemo()?null:matchDecisionIds);
 }
 function pending(){
   if(!verified())return [];
   const f=C.filters(S()),source=C.DAILY;
   const homes=C.unseen(S()).filter(p=>C.matches(p,f,source,geodata));
   if(!priorityHomes||isDemo())return homes;
   return homes.sort((a,b)=>Number(priorityHomes.has(b.id))-Number(priorityHomes.has(a.id)));
 }
 // A postcode match may arrive during a gesture. Act on the card that's on screen.
 const current=()=>lookup(main.querySelector("#swipe-card")?.dataset.id);
 const esc=x=>String(x??"").replace(/[&<>"']/g,c=>({"&":"&amp;","<":"&lt;",">":"&gt;",'"':"&quot;","'":"&#39;"}[c]));
 const money=n=>Number.isFinite(n)?format.format(n):"Price unavailable";
 function safeURL(x,allowDemo=false){if(typeof x!=="string")return "";if(allowDemo&&/^demo-[123]\.svg$/.test(x))return x;try{const u=new URL(x);return u.protocol==="https:"&&!u.username&&!u.password?u.href:"";}catch{return "";}}
 const pics=(p,field="images")=>Array.isArray(p?.[field])?p[field].map(x=>safeURL(x,isDemo())).filter(Boolean):[];
 function notify(t){toast.textContent=t;toast.hidden=false;clearTimeout(toastTimer);toastTimer=setTimeout(()=>toast.hidden=true,2500);}
 function setState(s,extraCommands=[]){
   const before=S(), key=mode();
   s=C.reconcileStars(before,s);
   const saved=!isDemo() && accounts.session ? accounts.changed(before.decisions,s.decisions,extraCommands) : null;
   data[key]=s;persist(isDemo()&&before.nextSuperLikeAt!==s.nextSuperLikeAt?before.nextSuperLikeAt||0:null);
   return saved?saved.then(()=>true,()=>{
     if(data[key]===s){data[key]=before;persist();render();}
     notify("Could not save this decision on your phone.");return false;
   }):true;
 }
 // The first open of database version 2 deliberately starts fresh. The upgrade
 // is exclusive, so older open tabs cannot put their decisions back afterwards.
 const appKey="app-v3",allowanceKey="super-like-allowance-v3";
 const detailVersion=()=>appKey+":"+(accounts.session?.owner||"guest");
 async function initDB(){
    db=await new Promise((resolve,reject)=>{
      const req=indexedDB.open(accounts.session?"house-tinder-profile-"+accounts.session.owner:"house-tinder-guest",2);
      req.onupgradeneeded=event=>{
        const store=req.result.objectStoreNames.contains("state")
          ? req.transaction.objectStore("state") : req.result.createObjectStore("state");
        // This store belongs solely to timber. Never repeat this reset
        // when adding future database versions, or if a snapshot is missing.
        if(event.oldVersion<2){
          store.clear();
          store.put(data,appKey);
        }
      };
      req.onblocked=()=>{
        view.innerHTML=empty("Close other timber tabs",
          "This update will continue automatically once you close the other open copies of timber.");
      };
      req.onerror=()=>reject(req.error);
      req.onsuccess=()=>{
        const connection=req.result;
        connection.onversionchange=event=>{connection.close();if(event.newVersion===null){ready=false;view.textContent="timber data was erased. Reopen the app.";}else location.reload();};
        resolve(connection);
      };
    });
    const stored=await new Promise((resolve,reject)=>{
      const tx=db.transaction("state","readwrite"),store=tx.objectStore("state");
      let snapshot;
      const current=store.get(appKey);
      current.onsuccess=()=>{
        snapshot=current.result??data;
        if(!current.result)store.put(snapshot,appKey);
      };
      tx.oncomplete=()=>resolve(snapshot);
      tx.onabort=()=>reject(tx.error);
    });
    if(stored?.live&&Array.isArray(stored.live.listings)&&Array.isArray(stored.live.decisions))data.live=stored.live;
    if(stored?.demo&&Array.isArray(stored.demo.decisions))data.demo=C.feed(stored.demo,demoRows,null);
    if(stored?.mode==="demo")data.mode="demo";
    data.savedDestinations=normalizeDestinations(stored);
    data.destinationVersion=stored?.destinationVersion;
    data.destinationNotice=stored?.destinationNotice;
    data.browseSolo=stored?.browseSolo===true;
    data.viewedMatches=stored?.viewedMatches||[];
    data.announced=stored?.announced??accounts.snapshot?.shared.map(C.activityKey)??[];
    if(stored?.driveTo===stationName || mapDestinations().includes(stored?.driveTo)) data.driveTo=stored.driveTo.toLowerCase()===stationName.toLowerCase()?stationName:stored.driveTo;
    data.swipeHintSeen = stored?.swipeHintSeen === true || !!(data.live.decisions.length || data.demo.decisions.length);
 }
 
 function persist(previousDemoLimit=null){
   if(!db){storageOK=false;return;}
   // Discover requires verification on every launch. Save full Like records
   // but avoid rewriting the entire catalogue to IndexedDB on every swipe.
   const copy=structuredClone({...data,live:{...data.live,listings:[]}});
   saveChain=saveChain.then(()=>new Promise((resolve,reject)=>{
     const tx=db.transaction("state","readwrite"), store=tx.objectStore("state");
     const limits=store.get(allowanceKey);
     limits.onsuccess=()=>{
       if(previousDemoLimit!==null && (limits.result?.demo||0)===previousDemoLimit){
         const updated={...limits.result,demo:copy.demo.nextSuperLikeAt};
         store.put(updated,allowanceKey);
         store.put(copy,appKey);return;
       }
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
 const cooldownDialog=document.getElementById("super-like-cooldown");
 function clearStarWarning() {
   clearTimeout(warningTimer);
   document.querySelector(".super-like-warning")?.remove();
   if(cooldownDialog.open)cooldownDialog.close();
 }
 function warnSuperLike(text) {
   clearStarWarning();
   const warning=document.createElement("p");
   warning.className="super-like-warning";
   warning.setAttribute("role","alert");
   warning.textContent=text;
   if (dialog.open) dialog.insertBefore(warning,dialog.querySelector(".detail-decisions"));
   else actions.before(warning);
   warningTimer=setTimeout(()=>warning.remove(),6500);
 }
 function warnCooldown(until) {
   const minutes=Math.max(1,Math.ceil((until-Date.now())/60000));
   const hours=Math.floor(minutes/60), rest=minutes%60;
   const wait=[hours && hours+"h",rest && rest+"m"].filter(Boolean).join(" ");
   clearStarWarning();
   cooldownDialog.querySelector("#cooldown-message").textContent="You get one Super Like every 24 hours. Try again in "+wait+".";
   cooldownDialog.showModal();
 }
 async function takeBack(id){
   const state=S(),saved=state.decisions.find(d=>d.id===id&&d.starred);
   if(!saved)return;
   const written=setState(C.unstar(state,id));
   const refunded=state.nextSuperLikeAt>Date.now()&&!S().nextSuperLikeAt;
   if(dialog.open)closeDetails();
   render();
   if(await written)notify(refunded?"Super Like returned. Still in Likes.":"Super Like removed. Still in Likes.");
 }
 async function awardSuperLike(property, fromLikes=false) {
   if (!property || starPending) return false;
   if(accounts.session && !isDemo()){
     starPending=true;
     try{
       const {starId,nextSuperLikeAt}=await accounts.immediate("super-like",property.id);
       const live={...data.live,nextSuperLikeAt:0};
       const now=nextSuperLikeAt-86400000;
       const next=fromLikes?C.starSaved(live,property.id,now):C.decide(live,property,"super-like",now);
       // The receipt is authoritative. Save the star locally while the rest of the household state refreshes.
       data.live={...next,nextSuperLikeAt,decisions:next.decisions.map(d=>d.id===property.id&&d.starred?{...d,starId}:d)};
       persist();
       return true;
     }
     catch(e){
       if(e.nextSuperLikeAt>Date.now()){warnCooldown(e.nextSuperLikeAt);return false;}
       warnSuperLike(e.message);
       if(e.status===409){
         const retry=()=>{if(swipe?.busy||starPending)setTimeout(retry,100);else refresh(true);};
         setTimeout(retry,100);
       }
       return false;
     }
     finally{starPending=false;}
   }
   const source=mode(), origin=screen, inDetails=dialog.open;
   const here=()=>mode()===source && screen===origin && dialog.open===inDetails &&
     (fromLikes ? dialog.open && detailOrigin?.id===property.id : verified() && current()?.id===property.id);
   // Keep the allowance independent of the app snapshot. A stale tab or a history reset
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
 const destinationIcons=["car","heart","graduation-cap","briefcase","home","pin","train","star"];
 const savedDestinations=()=>data.savedDestinations||[];
 const extraDestinations=()=>savedDestinations().filter(d=>d.pinned);
 const mapDestinations=()=>savedDestinations().map(d=>d.address);
 function destinationIcon(d) {
   if(destinationIcons.includes(d?.icon))return d.icon;
   const label=typeof d==="string"?d:d?.label;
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
   const driveValue=route=>{
     if(isDemo())return "Demo";
     if(routes===undefined)return "Calculating…";
     if(!route)return "Unavailable";
     return (detailed?route.miles+" mi · ":"")+route.minutes+" min";
   };
   const railValue=station?driveValue(routes?.[destinations.length]):"Unavailable";
   const railRow='<span class="station-name" title="Nearest National Rail station by direct distance">'+icon("train")+'<span>'+esc(window.StationDrive.railLabel(property))+'</span></span><strong class="station-value">'+esc(railValue)+'</strong>';
   return credit+railRow+destinations.map((d,i)=>{
     const value=driveValue(routes?.[i]);
     return '<span class="station-name">'+icon(destinationIcon(d))+'<span>'+esc(d.label)+'</span></span><strong class="station-value">'+esc(value)+'</strong>';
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
   if (screen === "shortlist" || screen==="matches") {
     extraDrive.reset();
     likesPage.syncRoutes(dialog.open ? lookup(detailOrigin?.id) : null);
     return;
   }
   const targets=driveTargets();
   if (!targets.length || isDemo() || !accounts.connection() || document.hidden) {
     extraDrive.reset();
     for(const p of targets)paintExtras(p,null);
   } else {
     extraDrive.show(targets,driveAddresses());
   }
 }
 function priceChange(p,detail=false){
   const movement=C.priceMovement(p);
   if(!movement)return "";
   const down=movement.change<0;
   const change=(down?"Down ":"Up ")+money(Math.abs(movement.change));
   const date=detail&&movement.at?new Intl.DateTimeFormat("en-GB",{dateStyle:"medium",timeZone:"Europe/London"}).format(new Date(movement.at)):"";
   const previous=detail?" from "+money(movement.previous)+(date?" · Seen "+date:""):"";
   return '<span class="price-change '+(down?"decrease":"increase")+'">'+esc(change+previous)+'</span>';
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
     (interactive?"":priceChange(p,true))+
     '<div class="card-location"><span><strong>'+esc(location.area)+'</strong>'+
     (location.street?' <span class="street">· '+esc(location.street)+'</span>':"")+'</span>'+(interactive?icon("next"):"")+'</div>'+
     '<div class="spec-strip">'+spec("bed","Bedrooms",count(p.bedrooms))+spec("bath","Bathrooms",count(p.bathrooms))+
     (interactive?propertyType+floorArea:floorArea+propertyType)+'</div>'+

     '<div class="extra-drives" aria-live="polite" aria-atomic="true">'+extraText(p,extraDrive.result(p,driveAddresses()),!interactive)+'</div>'+
     (interactive?'<button class="summary-open" data-action="detail" aria-label="View property details for '+esc(p.address)+'"></button>':"")+'</div>';
 }
 function imageTag(src,alt,lazy=false){return src?'<img src="'+esc(src)+'" alt="'+esc(alt)+'" '+(lazy?'loading="lazy" ':"")+'referrerpolicy="no-referrer" draggable="false">':"";}
 function feedTime(d){
   if(!d)return "";
   try{
     const date=new Date(d),day=new Intl.DateTimeFormat("en-GB",{timeZone:"Europe/London",dateStyle:"short"});
     const time=new Intl.DateTimeFormat("en-GB",{timeZone:"Europe/London",hour:"2-digit",minute:"2-digit",hourCycle:"h23"}).format(date);
     if(day.format(date)===day.format(new Date()))return "Today, "+time+" UK";
     return new Intl.DateTimeFormat("en-GB",{timeZone:"Europe/London",day:"numeric",month:"short"}).format(date)+", "+time+" UK";
   }catch{return "Unknown";}
 }
 const feedInfo=document.getElementById("feed-info");
 const feedSheet=document.getElementById("feed-sheet");
 function renderFeedInfo(browsing,open=false){
   const notice=browsing&&!isDemo()&&verified()&&C.feedNotice(data.live);
   feedInfo.hidden=!notice;
   if(!notice){
     if(feedSheet.open)feedSheet.close();
     return;
   }
   feedInfo.querySelector("span").hidden=!notice.delayed;
   feedInfo.setAttribute("aria-label","Property feed · "+notice.title);
   if(open||feedSheet.open){
     document.getElementById("feed-time").textContent="Last update · "+feedTime(data.live.updatedAt);
     document.getElementById("feed-title").textContent=notice.title;
     document.getElementById("feed-message").textContent=notice.summary;
     if(!feedSheet.open)feedSheet.showModal();
   }
 }
 function renderContext() {
   const discoverScreen = screen === "discover" && !onboardingStep();
   document.getElementById("demo-mode").hidden = !isDemo() || screen === "settings";
   renderFeedInfo(discoverScreen||screen==="shortlist"||screen==="matches");
   const storage = storageOK ? "" : '<p class="status warn">Device storage unavailable. Changes may not persist.</p>';
   ctx.innerHTML = storage+(accounts.status&&!isDemo()?'<p class="status warn">'+esc(accounts.status)+'</p>':"");
   ctx.hidden = !ctx.childElementCount;
   const remaining = document.getElementById("remaining");
   remaining.hidden = !discoverScreen || !verified() || !S().listings.length;
   if (!remaining.hidden) remaining.textContent = pending().length+" left";
   const refreshButton = document.querySelector(".app-header [data-action=refresh]");
   refreshButton.hidden = signedOut() || !discoverScreen || isDemo() || !accounts.connection();
   refreshButton.disabled = loading || !ready;
   refreshButton.title = "Refresh listings";
   refreshButton.setAttribute("aria-label",refreshButton.title);
   document.querySelectorAll("nav button").forEach(tab => {
     if (tab.dataset.value === screen) tab.setAttribute("aria-current", "page");
     else tab.removeAttribute("aria-current");
   });
   const saved = signedOut()?0:C.likes(S()).length;
   const {mutual,stars}=matchGroups();
   const keys=mutual.map(C.activityKey);
   const viewed=new Set(data.viewedMatches);
   const unseen=keys.filter(key=>!viewed.has(key)).length;
   if(screen==="matches"&&!isDemo()&&accounts.snapshot&&JSON.stringify(keys)!==JSON.stringify(data.viewedMatches)){
     data.viewedMatches=keys;
     persist();
   }
   updateCount("count",saved,"Likes","saved");
   const badge=document.getElementById("match-count");
   const newMatches=screen==="matches"?0:unseen;
   updateCount("match-count",stars.length||newMatches,"Matches",stars.length?"partner Super Likes":"new matches");
   badge.classList.toggle("unseen-dot",!stars.length&&!!newMatches);
 }
 function updateCount(id,total,label,description){
   const badge=document.getElementById(id);
   badge.textContent=total;
   badge.hidden=total===0;
   badge.closest("button").setAttribute("aria-label",total?label+", "+total+" "+description:label);
 }
 window.addEventListener("house-account-status",()=>{if(ready)renderContext();});
 function empty(title, copy, buttons = "") {
   return '<section class="empty"><h1>'+esc(title)+'</h1><p class="muted">'+esc(copy)+'</p>'+
     (buttons ? '<div class="choices">'+buttons+'</div>' : "")+'</section>';
 }
 const button=(action,text,cls="secondary",value="")=>'<button class="'+cls+'" data-action="'+action+'" data-value="'+esc(value)+'">'+esc(text)+'</button>';
 function caughtUp(title,copy,buttons,recap=""){
   return '<section class="caught-up"><img src="caught-up.svg" alt="" width="360" height="242">'+
     '<h1>'+esc(title)+'</h1><p>'+esc(copy)+'</p>'+recap+'<div>'+buttons+'</div></section>';
 }
 function discover() {
   const listings = pending(), p = listings[0];
   if (!p) {
     if (!verified()) {
       if (loading) return empty("Loading properties", "Checking the latest listings around Woking.");
       if (accounts.connection()) return empty("Discover paused", message || "Waiting for a complete, up-to-date property check.",
         button("refresh","Try again","primary")+button("screen","View likes","secondary","shortlist"));
       return empty("Connect your property feed", "Connect Mini Apps to see homes for sale around Woking.", button("settings-feed","Connection settings","primary")+button("demo","Try the demo"));
     }
     if(!S().listings.length)return caughtUp("No matching properties","Try changing the price range or search radius.",button("screen","Edit search","primary","settings")+button("screen","Likes","secondary","shortlist"));
     if(C.unseen(S()).length){
       const source=C.DAILY,narrow=radius()<source.radiusMiles;
       const waiting=locating&&!isDemo()&&narrow;
       const priceChanged=S().minPrice!==undefined&&(S().minPrice!==source.minPrice||S().maxPrice!==source.maxPrice);
       if(waiting)return empty("Checking distances…","Looking up postcodes and streets around Woking.");
       return caughtUp(priceChanged?"No more homes match your filters":"No more homes within "+miles(radius()),
         "Widen your search to see more homes.",
         button("full-radius",narrow&&!priceChanged?"Widen to "+miles(source.radiusMiles):"Clear filters","primary")+
         button("screen","Edit search","secondary","settings")+(canUndoDiscover()?button("undo","Undo last decision"):""));
     }
     const passed = S().decisions.filter(d => d.choice === "pass").length;
     const liked=C.likes(S()).length;
     const recap='<div class="recap"><span>'+icon("heart")+liked+' liked</span><span>'+icon("pass")+passed+' passed</span></div>';
     return caughtUp(isDemo()?"Demo complete":"You’re all caught up!",
       isDemo()?"You’ve seen every home in the demo.":"You’ve seen every home in your feed. New listings will appear here.",
       (liked?button("screen","View likes","primary","shortlist"):"")+
       (passed?button("reset-passes","Review passed homes",liked?"secondary":"primary"):"")+
       (canUndoDiscover()?button("undo","Undo last decision","undo-last"):button("screen","Edit search","primary","settings")),recap);
   }
   return '<div class="swipe-glow glow-pass" aria-hidden="true"></div><div class="swipe-glow glow-like" aria-hidden="true"></div><div class="swipe-glow glow-super" aria-hidden="true"></div>'+
     '<div class="deck">'+propertyCard(p,photo,false)+(listings[1]?propertyCard(listings[1],0,true):"")+'</div>';
 }
 function photoContent(p, index) {
   const images = pics(p);
   index = Math.max(0,Math.min(index, images.length-1));
   const {age,reduced} = C.listingDates(p);
   const tenure = String(p.tenure || "").trim();
   const ageBadge = age ? '<span class="freshness-badge'+(age.fresh ? ' fresh' : '')+'" title="'+esc(age.label)+'">'+esc(age.badge)+'</span>' : "";
   const reductionBadge = reduced ? '<span class="reduction-badge" title="Reduced '+esc(reduced.date)+'">Reduced '+esc(reduced.short)+'</span>' : "";
   const tenureBadge = tenure && !/^free[\s-]*hold$/i.test(tenure) ? '<span class="tenure-badge">'+esc(tenure)+'</span>' : "";
   const newBuild = p.isNewBuild === true || (Array.isArray(p.features) && p.features.some(feature => /^new[\s-]+(?:build|home)$/i.test(String(feature).trim())));
   const newBuildBadge = newBuild ? '<span class="new-build-badge">New build</span>' : "";
   const labels = ageBadge+reductionBadge+priceChange(p)+tenureBadge+newBuildBadge;
   const badges = labels ? '<div class="photo-badges">'+labels+'</div>' : "";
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
 const likesPage = window.createHouseTinderLikes({view, getState:S, setState, getDestinations:extraDestinations,
   requestDrives, propertyCard, destinationIcon, paintExtras, priceChange, marketLabel,
   localities, mode, esc, money, pics, imageTag, icon, updateBadge:renderContext});
 const pounds=n=>n.toLocaleString("en-GB");
 const compactPrice=n=>n>=1000000&&n%10000===0?"£"+n/1000000+"m":n>=1000&&n%1000===0?"£"+n/1000+"k":money(n);
 const priceBand=f=>compactPrice(f.minPrice)+" – "+compactPrice(f.maxPrice);
 const fullCriteria=f=>miles(f.radiusMiles)+" · "+money(f.minPrice)+" – "+money(f.maxPrice);
 function formValues(){
   const f=C.filters(S());
   return draft||{radiusMiles:f.radiusMiles,minPrice:pounds(f.minPrice),maxPrice:pounds(f.maxPrice)};
 }
 function plan(){
   const values=formValues();
   const f={radiusMiles:values.radiusMiles,minPrice:C.priceInput(values.minPrice),maxPrice:C.priceInput(values.maxPrice)};
   if(!C.validSearch(f))return {error:f.minPrice!==null&&f.maxPrice!==null&&f.minPrice>f.maxPrice?
     "Minimum price must be no higher than maximum price.":"Enter both prices between £850,000 and £1,300,000 in whole pounds."};
   return {f};
 }
 function searchDirty(p){return !!draft&&(!p.f||!C.sameSearch(p.f,C.filters(S())));}
 function searchControls(){
   const v=formValues(),p=plan(),disabled=!isDemo()&&loading?" disabled":"";
   const input=(id,label,value)=>'<label for="'+id+'">'+label+'<span class="pounds"><span aria-hidden="true">£</span><input id="'+id+'" type="text" inputmode="numeric" maxlength="14" value="'+esc(value)+'"'+disabled+'></span></label>';
   return '<div class="filter-body"><div class="setting-row radius-row"><label for="radius">Radius from Woking</label><select id="radius"'+disabled+'>'+C.RADII.map(n=>'<option value="'+n+'"'+(n===v.radiusMiles?' selected':'')+'>'+miles(n)+'</option>').join("")+'</select></div>'+
     '<div class="price-inputs">'+input("min-price","Min price",v.minPrice)+input("max-price","Max price",v.maxPrice)+'</div>'+
     '<p id="search-help" role="status" class="muted invalid"'+(p.error?'':' hidden')+'>'+esc(p.error||"")+'</p>'+
     '<div class="filter-actions"><button class="primary" data-action="apply-search" id="apply-search"'+(!searchDirty(p)||disabled||p.error?' disabled':'')+'>'+(isDemo()||!isPaired()?"Apply filters":"Apply for both of us")+'</button><button class="settings-text" data-action="daily"'+disabled+(C.sameSearch(C.filters(S()),C.DAILY)?' hidden':'')+'>Reset filters</button></div></div>';
 }
 function editCriteria(e){
   if(!ready||screen!=="settings"||settingsPage!=="main"||!["radius","min-price","max-price"].includes(e.target.id))return;
   const v=formValues();
   if(!draft)v.version=accounts.snapshot?.search?.version;
   if(e.target.id==="radius")v.radiusMiles=C.radiusMiles(Number(e.target.value));
   else v[e.target.id==="min-price"?"minPrice":"maxPrice"]=e.target.value;
   draft=v;
   const p=plan(),note=document.getElementById("search-help"),apply=document.getElementById("apply-search");
   note.textContent=p.error||"";note.hidden=!p.error;apply.disabled=!searchDirty(p)||!!p.error||(!isDemo()&&loading);
 }
 document.addEventListener("input",editCriteria);
 document.addEventListener("change",editCriteria);
 async function showLocal(f){
   if(!isDemo()&&accounts.session){
     const version=draft?.version??accounts.snapshot?.search?.version;
     try{await accounts.configure("search",{...f,version});}
     catch(e){
       if(e.status===409&&draft){draft.version=accounts.snapshot?.search?.version;render();}
       notify(e.status===409?e.message:"Connect to save the shared search.");return;
     }
   }
   draft=null;
   if(isDemo()||!accounts.session)setState({...S(),...f});
   navigateTo("discover");
 }
 function applyFilters(){
   const p=plan();
   if(!searchDirty(p))return;
   if(p.error){notify(p.error);return;}
   showLocal(p.f);
 }
 // Migrate legacy card and map destinations without resetting device data.
 function normalizeDestinations(stored){
   const result=[],seen=new Set(),clean=(s,max)=>typeof s==="string"?s.trim().slice(0,max):"";
   const add=(row,pinned)=>{
     const address=clean(row?.address,240),key=address.toLowerCase();
     if(!address||seen.has(key))return;
     seen.add(key);
     const label=clean(row?.label,28)||address.slice(0,28);
     result.push({label,address,pinned:!!pinned&&result.filter(d=>d.pinned).length<3,icon:destinationIcon({label,icon:row?.icon})});
   };
   if(Array.isArray(stored?.savedDestinations))stored.savedDestinations.forEach(d=>add(d,d.pinned));
   else{
     window.StationDrive.cardDestinations(stored?.cardDestinations).forEach(d=>add(d,true));
     if(Array.isArray(stored?.destinations))stored.destinations.forEach(address=>add({address},false));
   }
   return result;
 }
 function replaceDestinations(rows){
   data.savedDestinations=rows;
   data.cardDestinations=extraDestinations().map(({label,address})=>({label,address}));
   data.destinations=rows.filter(d=>!d.pinned).map(d=>d.address);
   if(data.driveTo!==stationName&&!mapDestinations().includes(data.driveTo))data.driveTo="";
   extraDrive.reset();
   likesPage.resetRoutes();
 }
 const destinationNotice=document.getElementById("destination-notice");
 function showDestinationNotice(){
   destinationNotice.querySelector("span").textContent=partnerTitle()+" updated your shared destinations.";
   destinationNotice.hidden=!accounts.session||!isPaired()||!data.destinationNotice;
 }
 let importingPlaces=false;
 function receiveDestinations(shared){
   if(!shared||shared.version<=data.destinationVersion)return;
   if(data.destinationVersion===undefined&&savedDestinations().length){
     // Import this profile once, preserving shared labels and the three existing pin slots.
     const merged=normalizeDestinations({savedDestinations:[...shared.places,...savedDestinations()]});
     if(merged.length>shared.places.length){
       if(!importingPlaces){
         importingPlaces=true;
         accounts.configure("destinations",{version:shared.version,places:merged})
           .catch(error=>notify(error.status===409?"Destinations changed. Retrying sync.":"Connect to sync saved destinations."))
           .finally(()=>{importingPlaces=false;});
       }
       if(shared.editor&&shared.editor!==accounts.session.owner)data.destinationNotice=true;
       return;
     }
   }
   if(shared.editor&&shared.editor!==accounts.session.owner)data.destinationNotice=true;
   data.destinationVersion=shared.version;
   replaceDestinations(shared.places);
   if(destinationSheet.open&&!savingPlace&&editVersion!==undefined){
     destinationSheet.close();
     notify("Destinations changed. Review the latest list and try again.");
   }
   const section=dialog.open&&dialog.querySelector(".drive-picker")?.closest("section");
   const property=section&&lookup(detailOrigin?.id);
   if(property)section.outerHTML=locationSection(property);
   showDestinationNotice();
 }
 let editVersion,savingPlace=false;
 async function commitDestinations(rows){
   if(savingPlace)return;
   savingPlace=true;
   const error=destinationSheet.querySelector("#destination-error");
   try{
     if(accounts.session){
       if(editVersion===undefined)throw Error("Wait for household sync, then reopen this destination.");
       await accounts.configure("destinations",{version:editVersion,places:rows});
     }else{
       replaceDestinations(rows);
       persist();
     }
     destinationSheet.close();
     render();
     notify(accounts.session?(isPaired()?(profile()?.partnerName?"Destinations saved for you and "+profile().partnerName+".":savedMessage):"Destinations saved."):"Destinations saved on this phone.");
   }catch(e){
     if(e.status===409){
       destinationSheet.close();
       render();
       notify(e.message);
     }else{
       error.textContent=e.status===400||editVersion===undefined?e.message:"Connect to save destinations and try again.";
       error.hidden=false;
     }
   }finally{savingPlace=false;}

 }
 const destinationSheet=document.createElement("dialog");
 destinationSheet.id="destination-sheet";
 destinationSheet.setAttribute("aria-labelledby","destination-title");
 document.body.append(destinationSheet);
 const iconLabels={car:"Car",heart:"Family","graduation-cap":"School",briefcase:"Work",home:"Home",pin:"Place",train:"Station",star:"Favourite"};
 let editingDestination=-1;
 function openDestination(index){
   const rows=savedDestinations(),existing=rows[index];
   if(index!==-1&&!existing)return;
   editVersion=data.destinationVersion;
   editingDestination=index;
   const d=existing||{label:"",address:"",pinned:false,icon:"pin"};
   const atLimit=rows.filter((r,i)=>r.pinned&&i!==index).length>=3;
   destinationSheet.innerHTML='<form class="destination-form"><div class="destination-grip" aria-hidden="true"></div><div class="destination-heading"><h2 id="destination-title">'+(existing?"Edit destination":"Add destination")+'</h2><button type="button" class="settings-back" data-action="destination-close" aria-label="Close">'+icon("pass")+'</button></div>'+
     '<label for="destination-name">Name</label><input id="destination-name" type="text" required maxlength="28" placeholder="e.g. Family" value="'+esc(d.label)+'">'+
     '<label for="destination-address">Postcode / address</label><input id="destination-address" type="text" required maxlength="240" placeholder="Full UK address or postcode" value="'+esc(d.address)+'">'+
     '<label class="destination-toggle"><span>Show on swipe card <small>3 maximum</small></span><input id="destination-pin" type="checkbox" role="switch"'+(d.pinned?' checked':'')+(atLimit?' disabled':'')+'></label>'+
     (atLimit?'<p class="muted">Unpin a destination to add another to cards.</p>':'')+
     '<fieldset class="destination-icons"><legend>Icon</legend><div>'+destinationIcons.map(name=>'<label title="'+iconLabels[name]+'"><input type="radio" name="destination-icon" value="'+name+'" aria-label="'+iconLabels[name]+'"'+(d.icon===name?' checked':'')+'><span>'+icon(name)+'</span></label>').join("")+'</div></fieldset>'+
     '<p id="destination-error" role="alert" hidden></p><button class="primary" type="submit">Save destination</button>'+
     (existing?'<button class="settings-danger" type="button" data-action="destination-delete">Remove destination</button>':'')+'</form>';
   destinationSheet.showModal();
 }
 destinationSheet.addEventListener("submit",e=>{
   e.preventDefault();
   const rows=savedDestinations().slice(),label=destinationSheet.querySelector("#destination-name").value.trim(),address=destinationSheet.querySelector("#destination-address").value.trim(),pinned=destinationSheet.querySelector("#destination-pin").checked;
   const selected=destinationSheet.querySelector('input[name="destination-icon"]:checked')?.value||"pin";
   const error=destinationSheet.querySelector("#destination-error");
   let problem="";
   if(!label||!address||/[\x00-\x1f@<>:]/.test(address))problem="Enter a name and a one-line UK address or postcode.";
   else if(rows.some((d,i)=>i!==editingDestination&&d.address.toLowerCase()===address.toLowerCase()))problem="This destination already exists.";
   else if(pinned&&rows.filter((d,i)=>i!==editingDestination&&d.pinned).length>=3)problem="You can pin up to three destinations.";
   if(problem){error.textContent=problem;error.hidden=false;return;}
   const d={label,address,pinned,icon:destinationIcons.includes(selected)?selected:"pin"};
   if(editingDestination<0)rows.push(d);else rows[editingDestination]=d;
   commitDestinations(rows);
 });
 function deleteDestination(){
   const rows=savedDestinations().slice();
   if(editingDestination<0||!rows[editingDestination]||!confirm("Remove this destination?"))return;
   rows.splice(editingDestination,1);commitDestinations(rows);
 }
 const group=(label,body)=>'<section class="settings-group"><h2>'+esc(label)+'</h2><div class="settings-card">'+body+'</div></section>';
 const meta=s=>'<span class="settings-meta">'+esc(s)+'</span>';
 const row=(action,label,detail="")=>'<button class="settings-row" data-action="'+action+'"><span class="settings-label">'+esc(label)+'</span>'+detail+icon("next")+'</button>';
 const heading=(title,back=false)=>'<div class="settings-heading">'+(back?'<button class="settings-back" data-action="settings-back" aria-label="Back to Settings">'+icon("back")+'</button>':'')+'<h1>'+esc(title)+'</h1></div>';
 function feedPill(){
   const pill=(s,c="")=>'<span class="feed-pill '+c+'"><i></i>'+esc(s)+'</span>';
   if(isDemo())return pill("Demo mode");
   if(!accounts.connection())return pill("Disconnected");
   if(loading&&!verified())return pill("Checking…");
   if(!verified())return message||(data.live.updatedAt&&!C.recent(data.live.updatedAt))?pill("Needs attention","feed-warning"):pill("Not checked");
   const notice=C.feedNotice(data.live);
   if(notice)return pill(notice.title,notice.delayed?"feed-warning":"");
   const date=new Date(data.live.updatedAt),day=new Intl.DateTimeFormat("en-GB",{timeZone:"Europe/London",dateStyle:"short"});
   const time=new Intl.DateTimeFormat("en-GB",{timeZone:"Europe/London",hour:"2-digit",minute:"2-digit",hourCycle:"h23"}).format(date);
   const stamp=day.format(date)===day.format(new Date())?time:new Intl.DateTimeFormat("en-GB",{timeZone:"Europe/London",day:"numeric",month:"short"}).format(date)+" "+time;
   return pill(pounds(data.live.listings.length)+" live · "+stamp,"feed-healthy");
 }
 const info=body=>'<div class="settings-info">'+body+'</div>';
 const link=(href,label,external=false)=>'<a class="settings-row" href="'+href+'"'+(external?' target="_blank" rel="noopener noreferrer"':'')+'><span class="settings-label">'+esc(label)+'</span>'+icon(external?"external":"next")+'</a>';
 const swipeHint="Swipe left to pass, right to like, or up to Super Like.";
 const savedMessage="Destinations saved for both of you.";
 const changedMessage="This match has changed.";
 const searchChange=(before,after)=>"Household search changed from "+fullCriteria(before)+" to "+fullCriteria(after)+".";
 const phoneSamples=[
   ["match",1,"Mutual match"],["star",1,"Partner Super Like"],["discover",1,"One new home"],
   ["discover",3,"Several new homes"],["test",1,"Test notification"]
 ];
 let sampleIndex=0;
 const sampleMessage=()=>window.HouseNotification(...phoneSamples[sampleIndex]);
 function phoneSample(){
   const {title,body,icon}=sampleMessage();
   return '<img src="'+esc(icon)+'" alt="" width="40" height="40"><div><small>timber · Preview</small><strong>'+
     esc(title)+'</strong>'+esc(body)+'</div>';
 }
 const settingsVersion="v1.2", developerKey="house-tinder.dev-mode";
 let devMode=false, versionTaps=0;
 try{devMode=localStorage.getItem(developerKey)==="1";}catch{/* Settings still works without local storage. */}
 function setDeveloperMode(enabled){
   devMode=enabled;
   versionTaps=0;
   try{
     if(enabled)localStorage.setItem(developerKey,"1");
     else localStorage.removeItem(developerKey);
   }catch{/* Keep the preference for this session. */}
   openSettingsPage("main");
   view.querySelector(enabled?'[data-action="settings-diagnostics"]':'.settings-version').focus();
 }
 const inDiagnostics=()=>devMode&&screen==="settings"&&settingsPage==="diagnostics";
 const pushPermission=()=>"Notification" in window&&"serviceWorker" in navigator&&"PushManager" in window?Notification.permission:"unsupported";
 const pushStatus=()=>({granted:"Allowed",denied:"Blocked",default:"Not enabled",unsupported:"Unavailable"})[pushPermission()];
 function notificationSettings(){
   const permission=pushPermission();
   return heading("Notifications",true)+group("This phone",info('<p>Permission · '+esc(pushStatus())+'</p>'+
     '<p class="muted">Get alerts for new homes, mutual matches and your partner’s Super Likes. Manage permission in your browser’s site settings.</p>')+
     (accounts.session&&permission!=="unsupported"&&permission!=="denied"?row("house-notify",permission==="granted"?"Set up phone alerts":"Enable phone notifications"):"")+
     (!accounts.session?info('<p>Sign in to set up household alerts.</p>'):""));
 }
 function diagnostics(){
   const feedTime=Date.parse(data.live.updatedAt);
   const feedAge=Number.isFinite(feedTime)?Math.max(0,Math.floor((Date.now()-feedTime)/60000))+" min":"Unavailable";
   const status=[["Feed age",feedAge],["Push permission",pushStatus()],["Session token",accounts.session?"Present":"Absent"],
     ["Route cache","In memory only"],["Mode",isDemo()?"Demo":"Live"]];
   const options=phoneSamples.map((sample,i)=>'<option value="'+i+'"'+(i===sampleIndex?' selected':'')+'>'+sample[2]+'</option>').join("");
   const triggers=[["preview-match","Match popup"],["preview-saved","Toast: Info"],["preview-withdrawn","Toast: Unavailable"],
     ["preview-undo","Toast: Undo"],["preview-empty","Empty state"],["preview-offline","Simulate offline"]];
   const moreTriggers=[["preview-star","Super Like popup"],["preview-batch","Grouped alerts"],["preview-search","Toast: Search"],
     ["preview-cooldown","Super Like cooldown"],["preview-swipe","Swipe hint"],["preview-banner","Destinations notice"]];
   const triggerButtons=items=>items.map(([action,label])=>button(action,label,"diagnostic-trigger")).join("");
   return heading("Diagnostics",true)+
     group("Runtime",'<dl class="diagnostic-status">'+status.map(([label,value])=>'<div><dt>'+esc(label)+'</dt><dd>'+esc(value)+'</dd></div>').join("")+'</dl>')+
     group("Test alerts & states",'<div class="diagnostic-grid">'+triggerButtons(triggers)+
       '<button class="diagnostic-trigger" data-action="preview-phone"'+(pushPermission()==="granted"?"":" disabled")+'>Local notif</button>'+
       '<button class="diagnostic-trigger" data-action="house-test"'+(accounts.session?"":" disabled")+'>Push notif</button></div>'+
       '<div id="diagnostic-preview" hidden></div><details class="diagnostic-options"><summary>More previews</summary><div class="diagnostic-grid">'+triggerButtons(moreTriggers)+'</div></details>'+
       '<details class="diagnostic-options"><summary>Phone notification sample</summary><div class="settings-info diagnostic-push">'+
       '<select id="sample-kind" aria-label="Notification type">'+options+'</select>'+
       '<div class="diagnostic-sample" role="status">'+phoneSample()+'</div></div></details>')+
     group("Overrides & resets",row(isDemo()?"live":"demo",isDemo()?"Switch to live feed":"Switch to demo data")+
       (!isDemo()&&accounts.connection()?row("refresh","Force feed sync"):"")+
       row("diagnostics-clear-routes","Clear route cache")+row("developer-hide","Hide developer tools"));
 }
 document.addEventListener("change",event=>{
   if(event.target.id!=="sample-kind"||!inDiagnostics())return;
   sampleIndex=event.target.selectedIndex;
   view.querySelector(".diagnostic-sample").innerHTML=phoneSample();
 });
 async function previewAlert(action,el){
   clearStarWarning();
   toast.hidden=true;
   const match={kind:"match",property:{address:"Example home, Woking",price:995000}};
   const star={...match,kind:"star"};
   switch(action){
     case "preview-match":return showActivity([match],true);
     case "preview-star":return showActivity([star],true);
     case "preview-batch":return showActivity([match,match,star],true);
     case "preview-search":return notify(searchChange(C.DAILY,{...C.DAILY,radiusMiles:3}));
     case "preview-saved":return notify(savedMessage);
     case "preview-cooldown":return warnCooldown(Date.now()+90*60000);
     case "preview-withdrawn":return notify(changedMessage);
     case "preview-swipe":return notify(swipeHint);
     case "preview-empty":
     case "preview-offline":
     case "preview-undo":{
       const preview=view.querySelector("#diagnostic-preview");
       preview.hidden=false;
       preview.innerHTML=action==="preview-undo"?
         '<div class="diagnostic-undo"><span role="status">Removed example home</span>'+button("preview-dismiss","Undo","settings-text")+'</div>':
         empty(action==="preview-empty"?"No matching properties":"You’re offline",
           action==="preview-empty"?"Try changing the price range or search radius.":"Reconnect to check for new homes.",
           button("preview-dismiss","Close preview"));
       preview.scrollIntoView({block:"nearest"});
       return;
     }
     case "preview-dismiss":
       view.querySelector("#diagnostic-preview").hidden=true;
       return;
     case "preview-banner":{
       // A separate button keeps the real household acknowledgement untouched.
       const sample=destinationNotice.cloneNode(true);
       sample.removeAttribute("id");
       sample.hidden=false;
       const close=sample.querySelector("button");
       close.removeAttribute("data-action");
       close.onclick=()=>{sample.remove();el.focus();};
       view.querySelector(".destination-notice")?.remove();
       view.querySelector(".diagnostic-options").before(sample);
       sample.scrollIntoView({block:"nearest"});
       return;
     }
     case "preview-phone":{
       const {title,body,icon}=sampleMessage();
       await navigator.serviceWorker.register("./sw.js");
       const registration=await navigator.serviceWorker.ready;
       await registration.showNotification("Preview · "+title,{body,icon,tag:"house-preview",data:{kind:"preview"}});
       notify("Sample shown on this phone.");
     }
   }
 }
 function feedSettings(){
   const connected=!!accounts.connection(), state=data.live, ok=!isDemo()&&verified();
   const check=state.reconciliation;
   const stat=(label,value)=>'<div><dt>'+esc(label)+'</dt><dd>'+esc(value)+'</dd></div>';
   const detailRow=(label,value,raw=false)=>'<div class="feed-row"><dt>'+esc(label)+'</dt><dd>'+(raw?value:esc(value))+'</dd></div>';
   let title,summary,badge,tone="",action="";
   if(isDemo()){
     title="Fictional demo";
     summary="Showing illustrative homes with separate local history.";
     badge="Demo";tone="feed-demo";
     action='<div class="feed-action"><button class="primary" data-action="live">Switch to live feed</button></div>';
   }else if(!connected){
     title="Feed disconnected";
     summary="Sign in or connect Mini Apps to load live homes around Woking.";
     badge="Offline";
   }else if(loading&&!ok){
     title="Checking feed…";
     summary="Reading the latest Woking property catalogue.";
     badge="Syncing";
     action='<div class="feed-action"><button class="secondary" data-action="refresh" disabled>'+icon("refresh")+'Checking listings…</button></div>';
   }else if(!ok){
     title="Discover paused";
     summary=message||"Waiting for a complete, up-to-date property check.";
     badge="Needs attention";tone="feed-warning";
     action='<div class="feed-action"><button class="primary" data-action="refresh"'+(loading?' disabled':'')+'>'+icon("refresh")+(loading?"Checking listings…":"Refresh listings")+'</button></div>';
   }else{
     const notice=C.feedNotice(state);
     title=notice?.delayed?"Last saved feed":notice?.title??"Live feed";
     summary=notice?.summary??("Woking, "+miles(C.DAILY.radiusMiles)+" · "+priceBand(C.DAILY));
     badge=notice?.delayed?"Delayed":notice?"Updated":"Healthy";
     tone=notice?.delayed?"feed-warning":"feed-healthy";
     action='<div class="feed-action"><button class="secondary" data-action="refresh"'+(loading?' disabled':'')+'>'+icon("refresh")+(loading?"Checking listings…":"Refresh listings")+'</button></div>';
   }
   const metrics=ok?'<dl class="feed-metrics">'+
     stat(previousFeed?"In feed":"Available",pounds(state.listings.length))+
     stat(check?"In catalogue":"In search",pounds(state.rawCount))+
     stat(state.lastRunChanges===1?"Change":"Changes",pounds(state.lastRunChanges))+'</dl>':"";
   const hero='<div class="feed-hero"><div class="feed-hero-copy"><h3>'+esc(title)+'</h3><p>'+esc(summary)+'</p></div>'+
     '<span class="feed-badge '+tone+'"><i></i>'+esc(badge)+'</span></div>';
   const rows=[];
   if(isDemo()){
     rows.push(detailRow("Demo catalogue",demoRows.length+" homes"));
   }else{
     if(state.updatedAt)rows.push(detailRow(check?"Last update":"Last check",feedTime(state.updatedAt)));
     if(check)rows.push(detailRow("Last verified",feedTime(check.verifiedAt)),
       detailRow("Search total",pounds(check.reported)),
       detailRow("Extra homes retained",pounds(state.rawCount-check.reported)),
       detailRow("Added / removed",pounds(check.entered)+" / "+pounds(check.exited)));
     if(state.baselineAt)rows.push(detailRow("Full search",feedTime(state.baselineAt)));
     rows.push(detailRow("Schedule","Daily 07:00 UK · Full Sun"));
   }
   rows.push(detailRow("Service",'<span class="feed-conn'+(connected?' on':'')+'"><i></i>'+(connected?"Connected":"Disconnected")+'</span>',true));
   return heading("Property feed",true)+
     group("Status",hero+metrics+action)+
     group("Details",'<dl>'+rows.join("")+'</dl>')+
     group("Resources",link("https://console.apify.com/","Apify Console",true)+link("https://github.com/fathern8092/mini-apps/blob/main/house-tinder/README.md","Feed setup instructions",true));
 }
 function aboutSettings(){
   return heading("About & legal",true)+group("Privacy & terms",link("privacy.html","Privacy and terms",true))+
     group("Property data",info("<p>Apify checks for changes daily. Refresh reads saved results without starting another search. If an update is delayed or some homes cannot be verified, Discover shows a warning and keeps the feed available for up to seven days from the last verified check. Sold and withdrawn homes stay in Likes with their status. A missing home may have moved outside the price range, so its availability is unconfirmed.</p><p>Filters use the daily catalogue locally. Narrower radii hide homes without a reliable distance.</p>"))+
     group("Routes & attribution",info('<p>The card shows drives to the geographically nearest National Rail station and your configured destinations from the listing pin, postcode or street. Pins can be approximate. Times exclude live traffic. Each displayed driving route uses one Google Routes calculation for the visible home and next rendered card. Signed-in destinations are shared with your partner. Google receives addresses when calculating a route or displaying directions.</p><p>Station locations use DfT NaPTAN (Open Government Licence). Search radius and straight-line estimates use direct distance. Local estimates use OS Open Names. Contains OS data © Crown copyright and database rights 2026. <a href="https://www.nationalarchives.gov.uk/doc/open-government-licence/version/3/" target="_blank" rel="noopener noreferrer">Open Government Licence</a>.</p>'));
 }
 function historySettings(){
   const passes=S().decisions.filter(d=>d.choice==="pass").slice().reverse(),byId=new Map(S().listings.map(p=>[p.id,p]));
   return heading("Passed homes",true)+group(passes.length+" passed",passes.length?info('<p class="muted">Review passed homes again without removing your likes.</p>'+button("reset-passes","Review passed homes","primary"))+
     passes.map(d=>{const p=byId.get(d.id);return '<div class="settings-row"><span class="settings-label">'+esc(p?.address||"Listing no longer in catalogue")+'</span>'+(p?meta(money(p.price)):"")+'</div>';}).join(""):info("No passed homes yet."));
 }
 function markedSettings(){
   const rows=S().offMarket||[];
   return heading("Marked off market",true)+group("Hidden homes",info("Clear a mark to follow the listing feed again.")+(rows.length?rows.map(p=>'<div class="settings-row"><span class="settings-label">'+esc(p.address)+'</span>'+button("restore-market","Clear mark","secondary",p.id)+'</div>').join(""):info("No marked homes.")));
 }
 let previousDecisions=[];
 async function loadPrevious(){
   if(!accounts.session)return;
   const previous=await new Promise((resolve,reject)=>{
     const req=indexedDB.open("house-tinder-v1");
     req.onsuccess=()=>resolve(req.result);
     req.onerror=()=>reject(req.error);
   });
   try{
     if(previous.objectStoreNames.contains("state")){
       const result=await new Promise((resolve,reject)=>{
         const store=previous.transaction("state").objectStore("state");
         const current=store.get("app-v3"),older=store.get("app");
         older.onsuccess=()=>resolve(current.result||older.result);older.onerror=()=>reject(older.error);
       });
       previousDecisions=result?.live?.decisions||[];
     }
   }finally{previous.close();}
   openSettingsPage("legacy");
 }
 function previousHistory(){
   return heading("Previous history on this phone",true)+group("Before sign-in",info("<p>Saved on this phone only.</p>")+
     (previousDecisions.length?previousDecisions.slice().reverse().map(d=>'<p>'+esc(d.property?.address||("Listing "+d.id))+' · '+esc(d.starred?"Super Liked":d.choice==="like"?"Liked":"Passed")+'</p>').join(""):info("No previous decisions.")));
 }
 function newestProperty(saved,local=null){
   const base=local&&local.id===saved.id?local:data.live.decisions.find(d=>d.id===saved.id&&d.property)?.property;
   const merged=base?C.mergeProperty(base,saved):saved;
   const fresh=data.live.listings.find(p=>p.id===saved.id);
   const catalogueNewer=Date.parse(data.live.updatedAt)>=Date.parse(saved.checkedAt);
   if(fresh){
     return catalogueNewer
       ? {...merged,...fresh,checkedAt:data.live.updatedAt,catalogueStatus:"available"}
       : C.mergeProperty(fresh,merged);
   }
   if(!catalogueNewer)return merged;
   return {...merged,checkedAt:data.live.updatedAt,catalogueStatus:data.live.market?.[saved.id]?.status||"missing"};
 }
 function checkedLabel(p){
   const time=Date.parse(p.checkedAt||data.live.updatedAt);
   return Number.isFinite(time)?"Feed updated "+new Date(time).toLocaleString("en-GB",{dateStyle:"short",timeStyle:"short"}):"";
 }
 const celebration=document.getElementById("celebration");
 const viewMatches=document.getElementById("view-matches");
 const dismissCelebration=document.getElementById("dismiss-celebration");
 let displayed=[],deferredActivity=false;
 function showActivity(rows,preview=false){
   celebration.toggleAttribute("data-preview",preview);
   const match=rows.find(r=>r.kind==="match"),home=(match||rows[0]).property;
   const {title,summary}=C.activityCopy(rows,preview?"":profile()?.partnerName||"");
   celebration.classList.toggle("star-only",!match);
   celebration.querySelector("#celebration-title").textContent=title;
   celebration.querySelector("#celebration-summary").textContent=summary;
   celebration.querySelector(".celebration-badge").innerHTML=icon(match?"heart":"star");
   celebration.querySelector(".celebration-photo").innerHTML=icon("home")+imageTag(preview?"welcome-house.webp":pics(home)[0],"");
   celebration.querySelector(".celebration-home").textContent=rows.length===1?
     home.address+" · "+money(home.price):"";
   dismissCelebration.textContent=preview?"Back to diagnostics":screen==="discover"&&current()?"Keep swiping":"Close";
   if(!celebration.open)celebration.showModal();
 }
 function updateActivity(shared,openedId,editedIds){
   // Keep a visible announcement current if a home is withdrawn or a star becomes a match.
   const preview=celebration.open&&celebration.hasAttribute("data-preview");
   const known=celebration.open&&!preview?data.announced.filter(key=>!displayed.includes(key)):data.announced;
   // Local decisions and Undo already give feedback in Matches.
   const reviewed=shared.filter(row=>editedIds.has(row.property.id)).map(C.activityKey);
   const {seen,pending}=C.matchActivity(shared,[...known,...reviewed],openedId);
   deferredActivity=false;
   if(!pending.length){
     if(celebration.open&&!preview)celebration.close();
   }else if(preview||document.hidden||isDemo()||document.querySelector("dialog[open]:not(#celebration)")){
     deferredActivity=true;
   }else{
     const keys=pending.map(C.activityKey);
     if(!celebration.open||JSON.stringify(keys)!==JSON.stringify(displayed))showActivity(pending);
     displayed=keys;
     seen.push(...keys);
   }
   if(JSON.stringify(seen)!==JSON.stringify(data.announced)){
     data.announced=seen;
     persist();
   }
 }
 // Don't interrupt an open property, menu or destination form.
 document.addEventListener("close",()=>{
   if(deferredActivity&&!isDemo()&&!document.hidden&&!document.querySelector("dialog[open]")){
     accounts.sync().catch(()=>{});
   }
 },true);
 dismissCelebration.addEventListener("click",()=>celebration.close());
 viewMatches.addEventListener("click",()=>{
   const starsOnly=celebration.classList.contains("star-only");
   celebration.close();
   navigateTo("matches");
   if(starsOnly)view.querySelector(".partner-section")?.scrollIntoView({block:"start"});
 });
 // Keep the local decision visible until the household queue is acknowledged.
 const matchEdits=new Map();
 function matchGroups(){
   const mutual=[],stars=[];
   if(!accounts.session||isDemo())return {mutual,stars};
   const shared=new Map();
   for(const item of accounts.snapshot?.shared||[]){
     const id=item.property.id;
     const prior=shared.get(id);
     const match=prior?.kind==="match"?prior:item;
     shared.set(id,{...match,starId:item.starId||prior?.starId});
   }
   for(const [id,item] of matchEdits){
     if(item)shared.set(id,item);
     else shared.delete(id);
   }
   const mine=new Map(data.live.decisions.map(d=>[d.id,d]));
   for(const item of shared.values()){
     const decision=mine.get(item.property.id);
     if(decision?.choice==="like"||(!decision&&item.kind==="match")){
       mutual.push({...item,kind:"match",starred:!!item.starId||!!decision?.starred});
     }else if(item.starId)stars.push({...item,passed:decision?.choice==="pass"});
   }
   return {mutual,stars};
 }
 function partnerCard(item){
   const p=newestProperty(item.property),id=esc(p.id);
   const {area,street}=C.cardLocation(p.address,localities,true);
   const value=C.pricePerSqFt(p),status=marketLabel(p);
   const spec=(symbol,label,text)=>'<span>'+icon(symbol)+'<span class="sr-only">'+label+' </span>'+esc(text??"—")+'</span>';
   const type=p.type?.replace(/^semi[- ]detached(?: house)?$/i,"Semi").replace(/^detached house$/i,"Detached");
   const rail=window.StationDrive.railStation(p);
   return `<article class="partner-card">
     <button class="partner-open saved-open" data-action="detail" data-value="${id}">
       <span class="partner-photo">${icon("photo")}${imageTag(pics(p)[0],"",true)}
         <span class="partner-pill">${icon("star")}Super Liked</span>
         ${item.passed?'<span class="passed-pill">You passed</span>':""}
       </span>
       <span class="partner-copy">
         <span class="likes-price"><strong>${esc(money(p.price))}</strong>${value===null?"":'<span>'+esc(money(value))+'/sq ft</span>'}</span>
         <span class="partner-address"><span class="likes-location"><strong>${esc(area)}</strong>${street?' · '+esc(street):""}</span>${icon("next")}</span>
         <span class="likes-specs">${spec("bed","Beds",p.bedrooms)}${spec("bath","Baths",p.bathrooms)}${spec("home","Type",type||null)}${spec("ruler","Size",p.sizeSqFt>0?pounds(Math.round(p.sizeSqFt))+" sq ft":null)}</span>
         ${rail?'<span class="partner-station">'+icon("train")+esc(window.StationDrive.railLabel(p))+'</span>':""}
         ${status?'<span class="market-status">'+esc(status)+'</span>':""}
       </span>
     </button>
     <div class="partner-actions">
       <button data-action="house-dismiss" data-value="${id}">${icon("pass")}${item.passed?"Dismiss":"Pass"}</button>
       <button data-action="house-like" data-value="${id}">${icon("heart")}Like back</button>
     </div>
   </article>`;
 }
 function matchesView(){
   const {mutual,stars}=matchGroups();
   const decisions=mutual.map(item=>({id:item.property.id,property:newestProperty(item.property),choice:"like",starred:item.starred}));
   const sections=body=>{
     if(!isPaired()){
       const waiting='<section class="solo-pair-card"><h2>Link with your partner</h2><p>Share your QR code or invite link so your likes and Super Likes match up automatically.</p><button class="primary" data-action="house-open-pair">Show QR code &amp; invite link</button></section>';
       return '<div class="matches-scroll">'+waiting+'</div>';
     }
     const emptyMatches='<div class="match-empty"><strong>No mutual matches yet</strong><p>Like back a Super Like or keep swiping in Discover.</p></div>';
     const matches='<section class="mutual-section"><h2>Mutual matches <span>'+mutual.length+'</span></h2>'+(body||emptyMatches)+'</section>';
     const incoming=stars.length?'<section class="partner-section"><h2>Super Liked by '+esc(partnerLabel())+' <span>'+stars.length+'</span></h2>'+stars.map(partnerCard).join("")+'</section>':"";
     return '<div class="matches-scroll">'+(mutual.length?matches+incoming:incoming+matches)+'</div>';
   };
   return {decisions,sections};
 }
 const matchNotice=document.getElementById("match-notice");
 let matchUndo,matchTimer;
 function dismissMatchNotice(){
   clearTimeout(matchTimer);
   matchNotice.hidden=true;
   matchUndo=null;
 }
 async function editMatch(action,id){
   const undo=action==="house-undo";
   const previous=matchUndo;
   if(undo&&!previous)return;
   const {mutual,stars}=matchGroups();
   const item=undo?previous.item:[...mutual,...stars].find(r=>r.property.id===id);
   if(!item)return;
   id=item.property.id;
   const before=S(),prior=before.decisions.find(d=>d.id===id);
   if(undo&&prior?.choice!==previous.choice)return dismissMatchNotice();
   const decisions=before.decisions.filter(d=>d.id!==id);
   const p=newestProperty(item.property);
   const commands=[];
   let replacement=null,verb;
   if(undo){
     if(previous.prior)decisions.splice(previous.index,0,previous.prior);
     replacement=item;
     if(previous.action==="house-dismiss")commands.push({action:"undismiss",listing:id,starId:item.starId});
     matchDecisionIds.delete(id);
   }else if(action==="house-like"){
     decisions.push({id,choice:"like",property:p,at:new Date().toISOString()});
     replacement={...item,kind:"match",matchedAt:Date.now()};
     matchDecisionIds.add(id);
     verb="Matched";
   }else if(action==="house-dismiss"){
     if(prior)decisions.splice(before.decisions.indexOf(prior),0,prior);
     else{decisions.push({id,choice:"pass",at:new Date().toISOString()});matchDecisionIds.add(id);}
     commands.push({action:"dismiss",listing:id,starId:item.starId});
     verb=prior?"Dismissed":"Passed";
   }else{
     replacement=item.starId?{...item,kind:"star"}:null;
     matchDecisionIds.delete(id);
     verb="Removed";
   }
   dismissMatchNotice();
   matchEdits.set(id,replacement);
   const saved=setState({...before,decisions},commands);
   if(dialog.open)closeDetails();
   render();
   if(!undo){
     matchUndo={prior,item,action,index:before.decisions.indexOf(prior),choice:decisions.find(d=>d.id===id)?.choice};
     matchNotice.querySelector("span").textContent=verb+" "+C.cardLocation(p.address,localities,true).area;
     matchNotice.hidden=false;
     matchTimer=setTimeout(dismissMatchNotice,4000);
   }
   if(!await saved){matchEdits.delete(id);dismissMatchNotice();render();}
 }
 function signInView(){
   const invite=pendingJoinCode?'<p class="welcome-invite">You’ve been invited to link on timber. Sign in with Google to continue.</p>':"";
   return `<section class="welcome" aria-labelledby="welcome-title">
     <div class="welcome-photo" aria-hidden="true"></div>
     <div class="welcome-content">
       <h1 id="welcome-title">Find a home<br><em>together.</em></h1>
       <p>Save your favourite homes and see which ones you both love.</p>
       ${invite}
       <div class="welcome-actions">
         <div id="house-signin"><span class="welcome-loading" role="status">Loading Google sign-in…</span></div>
         <button class="welcome-demo" data-action="demo">Try the demo ${icon("next")}</button>
       </div>
     </div>
   </section>`;
 }
 function inviteUrl(code){
   const url=new URL("./",location.href);
   url.searchParams.set("join",code);
   return url.href;
 }
 function onboardingStep(){
   if(isDemo()||signedOut()||!accounts.snapshot)return null;
   if(editingName||(!myName()&&!isPaired()))return "name";
   if(!isPaired()&&pendingJoinCode)return "join";
   if(!isPaired()&&(openingPairScreen||!data.browseSolo))return "pair";
   return null;
 }
 function ensureInvite(regenerate=false){
   if(loadingInvite||!accounts.session||isPaired())return;
   loadingInvite=true;
   accounts.createInvite(regenerate).then(()=>{loadingInvite=false;render();},e=>{
     loadingInvite=false;notify(e.message||"Could not create an invite code.");
   });
 }
 function loadInvitePreview(){
   if(!pendingJoinCode||invitePreviewCode===pendingJoinCode)return;
   invitePreviewCode=pendingJoinCode;
   invitePreview=null;invitePreviewError="";
   accounts.inspectInvite(pendingJoinCode).then(res=>{
     if(invitePreviewCode!==pendingJoinCode)return;
     invitePreview=res;render();
   },e=>{
     if(invitePreviewCode!==pendingJoinCode)return;
     invitePreviewError=e.message||"This invite code is not available.";render();
   });
 }
 function nameView(){
   const current=myName()||accounts.session?.suggestedName||"";
   const updating=editingName&&!!myName();
   return `<section class="onboarding onboarding-name" aria-labelledby="onboarding-title">
     <div class="onboarding-card">
       <span class="onboarding-eyebrow">${updating?"Profile":"Step 1 of 2"}</span>
       <h1 id="onboarding-title">${updating?"Edit your name":"What’s your name?"}</h1>
       <p class="onboarding-copy">Your partner will see this on matches, Super Likes and shared settings.</p>
       <form id="house-name-form" class="onboarding-form">
         <label for="house-name-input">First name or nickname</label>
         <input id="house-name-input" type="text" required maxlength="24" autocomplete="given-name" placeholder="e.g. Sarah" value="${esc(current)}">
         <p id="onboarding-error" class="invalid" role="alert" hidden></p>
         <button class="primary" type="submit">${updating?"Save name":"Continue"}</button>
         ${updating?'<button type="button" class="onboarding-subtle" data-action="house-cancel-name">Cancel</button>':""}
       </form>
     </div>
   </section>`;
 }
 function joinView(){
   if(invitePreviewError){
     return `<section class="onboarding onboarding-join" aria-labelledby="onboarding-title">
       <div class="onboarding-card">
         <span class="onboarding-eyebrow">Partner invite</span>
         <h1 id="onboarding-title">Invite unavailable</h1>
         <p class="onboarding-copy">${esc(invitePreviewError)}</p>
         <div class="onboarding-actions">
           <button class="primary" data-action="house-join-cancel">Show my QR code instead</button>
         </div>
       </div>
     </section>`;
   }
   if(!invitePreview){
     return `<section class="onboarding onboarding-join" aria-labelledby="onboarding-title">
       <div class="onboarding-card">
         <span class="onboarding-eyebrow">Partner invite</span>
         <h1 id="onboarding-title">Checking invite…</h1>
         <p class="onboarding-copy">Looking up code <strong>${esc(formatCode(pendingJoinCode))}</strong>.</p>
       </div>
     </section>`;
   }
   return `<section class="onboarding onboarding-join" aria-labelledby="onboarding-title">
     <div class="onboarding-card">
       <span class="onboarding-eyebrow">Partner invite</span>
       <h1 id="onboarding-title">Link with ${esc(invitePreview.partnerName)}?</h1>
       <p class="onboarding-copy">You’ll share mutual matches, Super Likes, search filters and saved destinations on timber.</p>
       <div class="onboarding-actions">
         <button class="primary" data-action="house-join-confirm">Link &amp; start browsing</button>
         <button class="onboarding-subtle" data-action="house-join-cancel">Not now</button>
       </div>
     </div>
   </section>`;
 }
 function pairView(){
   const invite=accounts.snapshot?.invite;
   const code=invite?.code||"";
   const qr=code&&window.HouseQR?window.HouseQR.svg(inviteUrl(code),"QR code to link with "+myName()):'<div class="qr-loading">Generating QR code…</div>';
   const returning=openingPairScreen&&data.browseSolo;
   return `<section class="onboarding onboarding-pair" data-code="${esc(code)}" aria-labelledby="onboarding-title">
     <div class="onboarding-card">
       <span class="onboarding-eyebrow">${returning?"Partner linking":"Step 2 of 2"}</span>
       <h1 id="onboarding-title">Link with your partner</h1>
       <p class="onboarding-copy">Have your partner scan this code with their phone camera, or share the link so your likes match up.</p>
       <div class="qr-frame">${qr}</div>
       ${code?`<div class="pair-code-row">
         <span class="pair-code" aria-label="Invite code">${esc(formatCode(code))}</span>
         <button type="button" class="pair-chip" data-action="house-copy-code">Copy</button>
         <button type="button" class="pair-chip" data-action="house-refresh-invite">New code</button>
       </div>`:""}
       <div class="onboarding-actions">
         <button class="primary" data-action="house-share-invite"${code?"":" disabled"}>Share invite link</button>
       </div>
       <details class="pair-manual">
         <summary>Have a code from your partner?</summary>
         <form id="house-join-form" class="pair-join-form">
           <label class="sr-only" for="house-code-input">Partner invite code</label>
           <input id="house-code-input" type="text" inputmode="text" autocomplete="off" autocapitalize="characters" spellcheck="false" maxlength="12" placeholder="XXXX-XXXX" required>
           <button class="secondary" type="submit">Link</button>
         </form>
       </details>
       <button type="button" class="onboarding-subtle" data-action="house-browse-solo">${returning?"Back to timber":"Browse while waiting"}</button>
     </div>
   </section>`;
 }
 function destinationSettings(){
   const destinations=savedDestinations().map((d,i)=>'<button class="settings-row destination-row" data-action="destination-edit" data-value="'+i+'" aria-label="Edit '+esc(d.label)+'">'+icon(destinationIcon(d))+'<span class="destination-line"><strong>'+esc(d.label)+'</strong><span> · '+esc(d.address)+'</span></span><span class="destination-tag">'+(d.pinned?"Card":"Map")+'</span>'+icon("next")+'</button>').join("");
   return heading("Destinations",true)+group(accounts.session&&isPaired()?"Shared destinations":"Saved destinations",destinations+
     '<button class="settings-row settings-add" data-action="destination-add">＋ Add destination</button>');
 }
 function dataSettings(){
   const marked=S().offMarket?.length||0;
   const signedIn=!!accounts.session;
   const nameRow=signedIn?row("house-edit-name","Your name",meta(myName()||"Add name")):"";
   const partnerRow=signedIn?(isPaired()
     ?'<div class="settings-row"><span class="settings-label">Partner</span>'+meta("Linked with "+partnerLabel())+'</div>'
     :row("house-open-pair","Link with your partner",meta("Not linked"))):"";
   const household=signedIn?info('<div class="settings-account"><span class="settings-meta">Signed in</span><strong>'+esc(accounts.session.email)+'</strong></div>')+
     nameRow+partnerRow+button("house-logout","Sign out","settings-row"):'<div class="settings-login">'+button("house-login","Sign in with Google","settings-row")+'</div>';
   const danger=(action,label,scope)=>'<button class="settings-row reset-action" data-action="'+action+'"><span>'+esc(label)+'</span><small>'+esc(scope)+'</small></button>';
   const resets=(signedIn?danger("house-clear","Clear my history","Clears your likes, passes and Super Likes across devices."):"")+
     (accounts.snapshot?.admin&&isPaired()?danger("house-reset","Reset household","Clears both histories and resets the shared search."):"")+
     (signedIn&&isPaired()?danger("house-unlink","Unlink from "+partnerLabel(),"Moves your account into its own solo search while keeping your likes."):"")+
     (isDemo()?danger("clear","Clear demo decisions","Clears demo swipes on this phone."):"")+
     danger("house-erase","Erase data on this phone","Signs out and clears timber data on this phone.")+
     (signedIn?danger("house-delete-account","Delete my account","Permanently deletes your timber profile, likes and passes."):"");
   return heading("Data & reset",true)+group("Household",household)+
     group("History & feed",(signedIn?row("house-legacy","Previous history on this phone"):"")+row("settings-marked","Marked off market",meta(marked)))+
     group("Danger zone",resets);
 }
 function settings(){
   const pages={feed:feedSettings,diagnostics,about:aboutSettings,legacy:previousHistory,passed:historySettings,
     marked:markedSettings,destinations:destinationSettings,notifications:notificationSettings,data:dataSettings};
   if(settingsPage!=="main")return '<div class="settings-screen">'+pages[settingsPage]()+'</div>';
   const passed=S().decisions.filter(d=>d.choice==="pass").length;
   return '<div class="settings-screen settings-index">'+heading("Settings")+group("Search",searchControls())+
     group("Preferences",row("settings-destinations","Destinations",meta(extraDestinations().length+" on card"))+
       row("settings-notifications","Notifications",meta(pushStatus()))+row("settings-passed","Passed homes",meta(passed)))+
     group("System",row("settings-feed","Property feed",feedPill())+row("settings-data","Data & reset")+
       row("settings-about","About & legal",meta(settingsVersion))+(devMode?row("settings-diagnostics","Diagnostics"):""))+
     button("settings-version","timber "+settingsVersion,"settings-version")+'</div>';
 }
 function openSettingsPage(page){
   if(page==="diagnostics"&&!devMode)return;
   if(screen!=="settings"){draft=null;screen="settings";photo=0;}
   versionTaps=0;
   settingsPage=page;render();scroller.scrollTop=0;
 }
 function render() {
   swipe?.destroy();
   swipe = null;
   renderContext();
   const step=onboardingStep();
   accounts.pollFast(step==="pair");
   if(signedOut()){
     // Keep Google's in-flight sign-in and its button attached across background renders.
     if(!view.querySelector("#house-signin")){
       view.innerHTML=signInView();
       accounts.signIn(view.querySelector("#house-signin"));
     }
   }else if(step){
     if(view.querySelector(".likes-screen"))likesPage.leave();
     if(step==="name"){
       if(!view.querySelector(".onboarding-name"))view.innerHTML=nameView();
     }else if(step==="join"){
       loadInvitePreview();
       view.innerHTML=joinView();
     }else{
       const currentCode=accounts.snapshot?.invite?.code||"";
       if(!currentCode)ensureInvite();
       if(view.querySelector(".onboarding-pair")?.dataset.code!==currentCode||!view.querySelector(".onboarding-pair")){
         view.innerHTML=pairView();
       }
     }
   }
   else if (screen === "shortlist") likesPage.mount({household:null});
   else if(screen==="matches"&&!isDemo())likesPage.mount({household:matchesView()});
   else {
     if (view.querySelector(".likes-screen")) likesPage.leave();
     view.innerHTML = screen === "discover" ? discover() : screen==="matches"?empty("Matches","Sign in to see your household matches.",button("live","Open live feed")):settings();
   }
   syncDrive();
   actions.hidden = !!step || screen !== "discover" || !current();
   undoButton.disabled = !canUndoDiscover();
   if (!actions.hidden) {
     attachSwipe();
     if (!data.swipeHintSeen) {
       data.swipeHintSeen = true;
       persist();
       notify(swipeHint);
     }
   }
 }
 function lookup(id){
   if(!id)return;
   if(screen==="matches"){
     const shared=matchEdits.has(id)?matchEdits.get(id):accounts.snapshot?.shared.find(r=>r.property.id===id);
     if(shared)return newestProperty(shared.property);
     return;
   }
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
   const places = savedDestinations()
     .filter(d=>d.address.toLowerCase()!==stationName.toLowerCase())
     .sort((a,b)=>Number(b.pinned)-Number(a.pinned));
   const shortcuts = [
     {label:"Property pin",address:"",icon:"pin"},
     {label:"Woking station",address:stationName,icon:"train"},
     ...places.slice(0,3)
   ];
   const buttons = shortcuts.map(d=>
     '<button type="button" data-route="'+esc(d.address)+'" aria-pressed="'+(data.driveTo===d.address)+'">'+
       icon(destinationIcon(d))+'<span>'+esc(d.label)+'</span></button>'
   ).join("");
   const extra = places.slice(3);
   const more = extra.length ? '<select id="drive-to" aria-label="More destinations">'+
     '<option value="" disabled selected>More destinations</option>'+
     extra.map(d=>'<option value="'+esc(d.address)+'"'+(data.driveTo===d.address?' selected':'')+'>'+esc(d.label)+'</option>').join("")+
     '</select>' : "";
   const selector = '<div class="drive-picker" role="group" aria-label="Map and driving directions">'+buttons+more+'</div>';
   return detailSection("Location",
     (p.address?'<p class="map-address">'+esc(p.address)+'</p>':"")+
     (caption?'<p class="muted">'+caption+'</p>':"")+
     selector+'<div class="location-view">'+locationMap(location,data.driveTo)+'</div>');
 }
 function selectRoute(address) {
   if(address===data.driveTo)return;
   const property=lookup(detailOrigin.id);
   const location=property && C.mapLocation(property);
   if(!location)return;
   data.driveTo=address;
   persist();
   for(const route of dialog.querySelectorAll("[data-route]")){
     route.setAttribute("aria-pressed",String(route.dataset.route===address));
   }
   const more=dialog.querySelector("#drive-to");
   if(more && more.value!==address)more.selectedIndex=0;
   dialog.querySelector(".location-view").innerHTML=locationMap(location,address);
 }
 dialog.addEventListener("click",event=>{
   const route=event.target.closest("[data-route]");
   if(route)selectRoute(route.dataset.route);
 });
 dialog.addEventListener("change",event=>{
   if(event.target.id==="drive-to")selectRoute(event.target.value);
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
   const label=marketLabel(p), marked=C.marked(S(),p.id);
   const note=marked ? "You marked this home off market on this device." :
     label==="Availability unconfirmed" ? "These are the last saved details. Check the original listing for the current price and availability." :
     !label&&!isDemo()&&C.feedNotice(data.live)?.delayed ? "Check the original listing for the current price and availability." : "";
   return (label?'<p class="market-status">'+esc(label)+'</p>':"")+
     (!isDemo()&&checkedLabel(p)?'<p class="muted">'+esc(checkedLabel(p))+'</p>':"")+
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
   const {age,reduced} = C.listingDates(p);
   const metadata = [p.tenure, age && age.label+" ("+age.relative+")", reduced && "Reduced "+reduced.date, isDemo() && "Fictional demo listing"].filter(Boolean);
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
   const saved=S().decisions.find(d=>d.id===p.id&&d.choice==="like");
   if(saved&&(detailOrigin.screen==="shortlist"||detailOrigin.screen==="matches"&&saved.starred)){
     const action=saved.starred?"house-take-back":"house-super-like";
     dialog.querySelector(".detail-overview").insertAdjacentHTML("beforeend",
       '<button class="saved-star-action" data-action="'+action+'" data-value="'+esc(p.id)+'">'+icon("star")+
       (saved.starred?"Take back Super Like":"Super Like")+'</button>');
   }
   if(detailOrigin.screen==="matches"&&matchGroups().mutual.some(r=>r.property.id===p.id)){
     dialog.insertAdjacentHTML("beforeend",'<footer class="detail-decisions match-footer">'+
       (url?'<a href="'+esc(url)+'" target="_blank" rel="noopener noreferrer">Open original listing '+icon("external")+'</a>':"")+
       button("house-remove","Remove","settings-text",p.id)+'</footer>');
   }
   if (!dialog.open) dialog.showModal();
   syncDrive();
 }
 // Keep only the return location in session history. Listing data stays in the app store.
 let detailOrigin = null, closingDetails = false;
 function openDetails(p, trigger) {
   if (!p || dialog.open) return;
   detailOrigin = {version:detailVersion(), id:p.id, mode:mode(), screen, photo, top:scroller.scrollTop, trigger:trigger.className};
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
   if (screen === "shortlist"||screen==="matches") trigger = Array.from(view.querySelectorAll(".saved-open")).find(el=>el.dataset.value===origin.id);
   else trigger = (origin.trigger === "photo-open" && view.querySelector("#swipe-card .photo-open")) || view.querySelector("#swipe-card .summary-open") || view.querySelector(".empty button");
   scroller.scrollTop = origin.top;
   trigger?.focus({preventScroll:true});
   return true;
 }
 function syncDetailHistory() {
   if (!ready) return;
   let next = history.state?.houseTinderDetail;
   if(next && next.version!==detailVersion()){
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
     if(refreshPending&&!loading){refreshPending=false;refresh(true);}
   }
 }
 dialog.addEventListener("cancel", event => { event.preventDefault(); closeDetails(); });
 window.addEventListener("popstate", syncDetailHistory);
 async function commitDecision(property, choice) {
   if(!verified()||!property){
     if(dialog.open)closeDetails();
     render();
     return false;
   }
   if (choice==="super-like") {
     if (!await awardSuperLike(property)) return false;
   } else {
     if (starPending) return false;
     if(!await setState(C.decide(S(),property,choice)))return false;
   }
   clearStarWarning();
   matchDecisionIds.delete(property.id);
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
   if(!isDemo())accounts.viewListing(card.dataset.id);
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
       undoButton.disabled=!canUndoDiscover();
       attachSwipe();
     }
   });
 }
 async function readJSON(response){const maximum=64*1024*1024;if(Number(response.headers.get("Content-Length"))>maximum)throw Error("Listing feed too large.");const reader=response.body?.getReader();if(!reader)return response.json();const chunks=[];let size=0;try{for(;;){const {done,value}=await reader.read();if(done)break;size+=value.byteLength;if(size>maximum){await reader.cancel();throw Error("Listing feed too large.");}chunks.push(value);}}finally{reader.releaseLock();}const out=new Uint8Array(size);let off=0;for(const chunk of chunks){out.set(chunk,off);off+=chunk.byteLength;}return JSON.parse(new TextDecoder().decode(out));}
 let refreshPending=false;
 async function service(path,payload,controller=new AbortController()){
   const conn=accounts.connection();
   if(!conn)throw Error("Connect Mini Apps in Settings to enable the live feed.");
   const timer=setTimeout(()=>controller.abort(),(path==="station-drive"||path==="extra-drives")?12000:30000);
   if(path==="catalogue"||path.startsWith("catalogue?"))feedRequest=controller;
   try{
     const headers={Authorization:"Bearer "+conn.token};
     if(payload)headers["Content-Type"]="application/json";
     const r=await fetch(conn.url+"/house-tinder/"+path,{method:payload?"POST":"GET",headers,
       body:payload?JSON.stringify(payload):undefined,signal:controller.signal,cache:"no-store",credentials:"omit",redirect:"error",referrerPolicy:"no-referrer"});
     if(r.status===404)throw Object.assign(Error("The property service needs updating."),{status:404});
     const body=await readJSON(r);
     controller.signal.throwIfAborted();
     if(!r.ok||body?.code==="monitor_pending")throw Object.assign(Error(body?.error||"The property service is unavailable."),{status:r.status,code:body?.code});
     return body;
   }catch(error){
     if(controller.signal.reason==="details-open")throw Error("details-open");
     throw error;
   }finally{
     clearTimeout(timer);
     if(feedRequest===controller)feedRequest=null;
   }
 }
 async function refresh(force=false){
   if(!ready||loading||isDemo()||signedOut()||swipe?.busy||starPending)return;
   if(dialog.open){refreshPending=true;return;}
   if(!accounts.connection()){
     catalogueReady=false;
     message=noConnection;
     render();
     return;
   }
   if(!force&&verified()&&Date.now()-lastFetch<900000)return;
   const since=catalogueReady?C.catalogueSince(data.live):null;
   let unchanged=false;
   loading=true;message="";lastFetch=Date.now();
   if(since)renderContext();
   else render();
   try{
     const conditional=previousFeed?"&previousSince=":"&since=";
     const body=await service("catalogue?previous=1"+(since?conditional+encodeURIComponent(since):""));
     while(!refreshPending&&(swipe?.busy||starPending))await new Promise(resolve=>setTimeout(resolve,40));
     if(refreshPending||dialog.open)throw Error("details-open");
     const previousId=current()?.id;
     const next=C.readCatalogue(data.live,body,Date.now(),since,true);
     unchanged=next===data.live;
     if(unchanged)return;
     data.live=next;
     previousFeed=body.previousFeed===true;
     catalogueReady=true;
     clearTimeout(expiryTimer);
     expiryTimer=setTimeout(expireCatalogue,Date.parse(verifiedAt())+feedAgeLimit()-Date.now());
     if(!isDemo()&&previousId!==pending()[0]?.id)photo=0;
     persist();
   }catch(e){
     lastFetch=0;
     if(e.message==="details-open")refreshPending=true;
     else{
       catalogueReady=false;
       previousFeed=false;
       message=e.name==="AbortError"?"The property check timed out.":String(e.message||"Could not check the latest listings.").slice(0,220);
     }
   }finally{
     loading=false;
     if(dialog.open)renderContext();
     else if(refreshPending){refreshPending=false;refresh(true);}
     else if(unchanged&&screen!=="settings")renderContext();
     else render();
   }
 }
 function expireCatalogue(){
   catalogueReady=false;
   if(isDemo())return;
   if(dialog.open){
     refreshPending=true;
     if(detailOrigin?.screen==="discover")closeDetails();
   }
   render();
   refresh(true);
 }
 function navigateTo(next) {
   if(toast.textContent===swipeHint)toast.hidden=true;
   dismissMatchNotice();
   clearStarWarning();
   draft=null;
   versionTaps=0;settingsPage="main"; if(destinationSheet.open)destinationSheet.close();
   screen = next;
   photo = 0;
   render();
   scroller.scrollTop = 0;
 }
 function switchMode(next) {
   catalogueReady=false;
   data.mode = next;
   message = "";
   persist();
   navigateTo("discover");
   if (next === "live"){
     refresh(true);
     if(deferredActivity)accounts.sync().catch(()=>{});
   }
 }
 function changePhoto(step, trigger) {
   const p = current();
   if (!p || trigger.getAttribute("aria-disabled") === "true") return;
   const index=screen==="shortlist"?likesPage.photo:photo;
   const updated=Math.max(0,Math.min(index+step,pics(p).length-1));
   if(screen==="shortlist")likesPage.photo=updated;
   else photo=updated;
   const container = view.querySelector("#swipe-card .photo");
   const restoreFocus = trigger === document.activeElement;
   container.innerHTML = photoContent(p,updated);
   if (restoreFocus) {
     const enabled = 'button:not([aria-disabled="true"])';
     const target = container.querySelector(enabled+'[data-action="'+trigger.dataset.action+'"]') || container.querySelector(enabled);
     target?.focus({preventScroll:true});
   }
 }
 async function handleHouseAction(action,value,el){
   if(action==="house-erase"){
     if(!confirm("Erase all timber data on this phone, including queued swipes, guest destinations and previous history? Shared destinations and synced history will stay available."))return;
     await accounts.erasePhone(async()=>{ready=false;await saveChain;db?.close();});return;
   }
   if(action==="house-delete-account"){
     if(!confirm("Permanently delete your timber account, likes, passes and profile? This cannot be undone."))return;
     el.disabled=true;
     try{await accounts.deleteAccount(async()=>{ready=false;await saveChain;db?.close();});}
     finally{el.disabled=false;}
     return;
   }
   if(action==="house-unlink"){
     const former=partnerLabel();
     if(!confirm("Unlink from "+former+"? Your likes and passes stay with your account, and you’ll move into your own solo search."))return;
     el.disabled=true;
     try{
       await accounts.unlink();
       data.browseSolo=true;persist();
       notify("Unlinked from "+former+".");
       render();
     }finally{el.disabled=false;}
     return;
   }
   if(action==="house-edit-name"){editingName=true;render();return;}
   if(action==="house-cancel-name"){editingName=false;render();return;}
   if(action==="house-open-pair"){openingPairScreen=true;render();return;}
   if(action==="house-browse-solo"){
     data.browseSolo=true;openingPairScreen=false;persist();
     render();return;
   }
   if(action==="house-copy-code"){
     const code=accounts.snapshot?.invite?.code;
     if(!code)return;
     try{await navigator.clipboard.writeText(formatCode(code));notify("Invite code copied.");}
     catch{notify("Code: "+formatCode(code));}
     return;
   }
   if(action==="house-share-invite"){
     const code=accounts.snapshot?.invite?.code;
     if(!code)return;
     const url=inviteUrl(code);
     const text=(myName()||"I")+" invited you to link on timber so we can swipe on homes together.";
     if(navigator.share){
       try{await navigator.share({title:"Link on timber",text,url});return;}
       catch(e){if(e.name==="AbortError")return;}
     }
     try{await navigator.clipboard.writeText(url);notify("Invite link copied.");}
     catch{notify(url);}
     return;
   }
   if(action==="house-refresh-invite"){
     el.disabled=true;
     try{await accounts.createInvite(true);render();notify("New invite code created.");}
     finally{el.disabled=false;}
     return;
   }
   if(action==="house-join-cancel"){
     setPendingJoin("");
     render();return;
   }
   if(action==="house-join-confirm"){
     if(!pendingJoinCode)return;
     el.disabled=true;
     try{
       const res=await accounts.joinHousehold(pendingJoinCode);
       setPendingJoin("");
       openingPairScreen=false;
       data.browseSolo=false;
       persist();
       notify("Linked with "+(res.partnerName||"your partner")+"!");
       navigateTo("discover");
     }finally{el.disabled=false;}
     return;
   }
   if(action==="house-clear"||action==="house-reset"){
     const snap=accounts.snapshot,all=action==="house-reset";
     if(!snap)throw Error("Connect to load your household first.");
     if(!confirm(all?"Reset all history, matches, alerts, search filters and star allowances for "+snap.members.join(" and ")+"? This cannot be undone.":"Clear your seen homes, likes, passes and Super Likes on all your devices?"+(isPaired()?" "+partnerTitle()+" keeps their decisions.":"")))return;
     el.disabled=true;
     try{await accounts.configure("reset",{scope:all?"household":"mine",version:snap.version});}finally{el.disabled=false;}
     return;
   }
   if(action==="house-places-seen"){
     data.destinationNotice=false;
     showDestinationNotice();
     persist();
     return;
   }
   if(action==="house-login")return accounts.signIn(el.parentElement);
   if(action==="house-logout")return accounts.logout();
   if(action==="house-legacy")return loadPrevious();
   if(action==="house-notify" || action==="house-test"){
     el.disabled=true;
     try{
       notify(await accounts.notifications(action==="house-test"));
     }finally{
       el.disabled=false;
       if(action==="house-notify"&&screen==="settings"&&settingsPage==="notifications")render();
     }
     return;
   }
   if(action==="house-super-like"){
     const saved=S().decisions.find(d=>d.id===value&&d.choice==="like"&&!d.starred);
     if(saved&&await awardSuperLike(saved.property,true)&&dialog.open&&detailOrigin?.id===value){
       closeDetails();
       render();
     }
     return;
   }
   if(action==="house-take-back")return takeBack(value);
   if(["house-like","house-dismiss","house-remove","house-undo"].includes(action))return editMatch(action,value);
 }
 document.addEventListener("submit",async event=>{
   if(event.target.id==="house-name-form"){
     event.preventDefault();
     const input=event.target.querySelector("#house-name-input");
     const error=event.target.querySelector("#onboarding-error");
     const submit=event.target.querySelector('button[type="submit"]');
     const value=input.value.trim();
     if(!value){error.textContent="Enter a short name your partner will recognise.";error.hidden=false;return;}
     error.hidden=true;submit.disabled=true;
     try{
       const wasEditing=editingName;
       await accounts.setName(value);
       editingName=false;
       if(wasEditing)notify("Name updated.");
       render();
     }catch(e){
       error.textContent=e.message||"Could not save your name.";error.hidden=false;
     }finally{submit.disabled=false;}
     return;
   }
   if(event.target.id==="house-join-form"){
     event.preventDefault();
     const input=event.target.querySelector("#house-code-input");
     const clean=cleanJoinCode(input.value);
     if(!/^[23456789ABCDEFGHJKLMNPQRSTUVWXYZ]{8}$/.test(clean)){
       notify("Enter the 8-character code from your partner.");return;
     }
     setPendingJoin(clean);
     render();
   }
 });
 document.addEventListener("click", event => {
   const el = event.target.closest("[data-action]");
   if (!el || !ready || ((swipe?.exiting || likesPage.exiting) && el.closest("#swipe-card"))) return;
   const action = el.dataset.action, value = el.dataset.value;
   if(action.startsWith("preview-")){
     if(inDiagnostics())previewAlert(action,el).catch(e=>notify(e.message));
     return;
   }
   if(action==="house-test"&&!inDiagnostics())return;
   if(action.startsWith("house-")){
     handleHouseAction(action,value,el).catch(e=>notify(e.message));
     return;
   }
   switch (action) {
     case "full-radius": showLocal(C.DAILY); break;
     case "apply-search": applyFilters(); break;
     case "feed-info": renderFeedInfo(true,true); break;
     case "settings-feed": openSettingsPage("feed"); break;
     case "settings-destinations": openSettingsPage("destinations"); break;
     case "settings-notifications": openSettingsPage("notifications"); break;
     case "settings-data": openSettingsPage("data"); break;
     case "settings-version":
       if(++versionTaps===5)setDeveloperMode(!devMode);
       break;
     case "developer-hide":
       if(inDiagnostics())setDeveloperMode(false);
       break;
     case "diagnostics-clear-routes":
       if(inDiagnostics()){extraDrive.reset();likesPage.resetRoutes();notify("Route cache cleared.");}
       break;
     case "settings-diagnostics": openSettingsPage("diagnostics"); break;
     case "settings-about": openSettingsPage("about"); break;
     case "settings-passed": openSettingsPage("passed"); break;
     case "settings-marked": openSettingsPage("marked"); break;
     case "settings-back": openSettingsPage(["legacy","marked"].includes(settingsPage)?"data":"main"); break;
     case "destination-add": openDestination(-1); break;
     case "destination-edit": openDestination(Number(value)); break;
     case "destination-close": destinationSheet.close(); break;
     case "destination-delete": deleteDestination(); break;
     case "daily": showLocal(C.DAILY); break;
     case "screen": navigateTo(value); break;
     case "refresh":
       if (extraDrive.failed()) {extraDrive.retryFailed();syncDrive();}
       refresh(true); break;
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
       if (!swipe?.busy && !starPending && canUndoDiscover()) {
         setState(C.undo(S()));
         photo = 0;
         render();
         decisionStatus.textContent = "Last swipe undone";
       }
       break;
     case "reset-passes":
       if (confirm("Show passed properties again? Your likes will be kept.")) {
         if (!isDemo() && accounts.session) {
           el.disabled = true;
           accounts.clearPasses().then(handled => {
             if (handled === false) setState(C.resetPasses(S()));
             navigateTo("discover");
           }, e => notify(e.status === 409 ? e.message : "Connect to review passed homes."))
             .finally(() => { el.disabled = false; });
         } else {
           setState(C.resetPasses(S()));
           navigateTo("discover");
         }
       }
       break;
     case "clear":
       if (isDemo()&&confirm("Clear all demo decisions on this device?")) {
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
 document.addEventListener("keydown",e=>{if(!ready||document.querySelector("dialog[open]")||screen!=="discover"||e.target.closest("button,a,input,textarea"))return;if(e.key==="ArrowLeft"||e.key==="ArrowRight"){e.preventDefault();if(!e.repeat)swipe?.choose(e.key==="ArrowRight"?"like":"pass");}});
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
 function checkMorningRun(){
   if(!ready || document.hidden || isDemo() || loading || dialog.open || swipe?.busy || starPending ||
      screen==="settings" || !accounts.connection())return;
   if(!verified()||previousFeed||C.dailyDue(data.live.updatedAt))refresh();
 }
 setInterval(checkMorningRun,5*60000);
 document.addEventListener("visibilitychange",()=>{if(ready){if(!document.hidden&&screen==="discover"&&!dialog.open&&!isDemo()&&current())accounts.viewListing(current().id);syncDrive();if(!document.hidden)refresh();}});
 window.addEventListener("offline",()=>{
   if (ready && (screen==="shortlist" || screen==="matches")) {likesPage.resetRoutes();syncDrive();}
 });
 window.addEventListener("online",()=>{
   if (!ready) return;
   checkMorningRun();
   if (screen==="shortlist" || screen==="matches") {likesPage.resetRoutes();syncDrive();}
   else if (extraDrive.failed()) {extraDrive.retryFailed();syncDrive();}
 });
 window.MiniAppsConnection?.onChange(()=>{
   extraDrive.reset();
   likesPage.resetRoutes();
   if(ready && !isDemo() && !accounts.session){
     if(loading){refreshPending=true;feedRequest?.abort();}
     expireCatalogue();
   }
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
    if (ready && !signedOut() && (screen==="shortlist" || screen==="matches") && !dialog.open) render();
    if(ready&&screen==="discover"&&!isDemo()&&!dialog.open&&!swipe?.busy){
      if(current()?.id!==pending()[0]?.id)photo=0;
      render();
    }
  }
 }
 let lastHouseholdSignature="",householdTimer,wasPaired=null;
 const landing=new URL(location.href);
 if(landing.searchParams.has("join")){
   setPendingJoin(landing.searchParams.get("join"));
   landing.searchParams.delete("join");
   history.replaceState(null,"",landing);
 }
 let fromNotification=landing.searchParams.get("house-match");
 function applyHousehold(snapshot,cached=false){
   clearTimeout(householdTimer);
   if(swipe?.busy||starPending){
     householdTimer=setTimeout(()=>applyHousehold(accounts.snapshot),100);return;
   }
   const editedIds=new Set(matchEdits.keys());
   matchEdits.clear();
   const first=!householdReady;
   householdReady=true;
   const nowPaired=!!snapshot.profile?.paired;
   if(wasPaired===false&&nowPaired){
     openingPairScreen=false;
     setPendingJoin("");
     data.browseSolo=false;
     notify("Linked with "+(snapshot.profile?.partnerName||"your partner")+"!");
   }
   wasPaired=nowPaired;
   const search=snapshot.search,previous=C.filters(data.live);
   if(search&&search.version!==data.live.searchVersion){
     if(search.editor&&search.editor!==accounts.session.owner&&!C.sameSearch(search,previous))
       notify(searchChange(previous,search));
     Object.assign(data.live,C.filters(search),{searchVersion:search.version});
   }
   const previousVersion=data.destinationVersion;
   if(!cached)receiveDestinations(snapshot.destinations);
   const destinationsChanged=previousVersion!==data.destinationVersion;
   data.live.historyVersion=snapshot.version;
   const signature=JSON.stringify([snapshot.decisions,snapshot.shared,snapshot.nextSuperLikeAt,snapshot.version,search?.version,snapshot.profile,snapshot.invite?.code]);
   const decisionsKey=rows=>JSON.stringify(rows.map(d=>[d.id,d.choice,!!d.starred,d.starId]));
   const changed=signature!==lastHouseholdSignature || decisionsKey(data.live.decisions)!==decisionsKey(snapshot.decisions);
   lastHouseholdSignature=signature;
   if(changed||first||destinationsChanged||editedIds.size){
     const existing=new Map(data.live.decisions.filter(d=>d.property).map(d=>[d.id,d.property]));
     data.live.decisions=snapshot.decisions.map(d=>d.property?{...d,property:newestProperty(d.property,existing.get(d.id))}:d);
     data.live.nextSuperLikeAt=snapshot.nextSuperLikeAt;
     persist();
     if((!isDemo()||destinationsChanged)&&!dialog.open&&!swipe?.busy&&!starPending)render();
     else renderContext();
   }
   if(cached)return;
   let openedId;
   if(fromNotification!==null && accounts.session){
     const id=fromNotification;fromNotification=null;
     const kind=landing.searchParams.get("house-kind");
     landing.searchParams.delete("house-kind");
     landing.searchParams.delete("house-match");history.replaceState(null,"",landing);
     data.mode="live";navigateTo("matches");
     const entry=snapshot.shared.find(r=>r.property.id===id);
     if(entry&&(!kind||entry.kind===kind||kind==="star"&&entry.kind==="match")){
       openedId=id;
       openDetails(newestProperty(entry.property),view);
     }
     else if(id)notify(changedMessage);
   }
   updateActivity(snapshot.shared,openedId,editedIds);
 }
 accounts.init().then(initDB).then(async()=>{
   if(pendingJoinCode&&data.mode==="demo")data.mode="live";
   if(landing.searchParams.has("house-discover")&&accounts.session){
     priorityHomes=new Set(await HouseAccountStorage.read("discover:"+accounts.session.owner));
     landing.searchParams.delete("house-discover");
     landing.searchParams.delete("house-kind");
     history.replaceState(null,"",landing);
     data.mode="live";
   }
   if(landing.searchParams.has("house-diagnostics")){
     landing.searchParams.delete("house-diagnostics");
     history.replaceState(null,"",landing);
     if(devMode&&!signedOut()){screen="settings";settingsPage="diagnostics";}
   }
   householdReady=!!accounts.snapshot;
   if(accounts.snapshot?.profile)wasPaired=!!accounts.snapshot.profile.paired;
   ready=true;
   showDestinationNotice();
   if(accounts.snapshot&&data.live.historyVersion!==accounts.snapshot.version)applyHousehold(accounts.snapshot,true);
   render();syncDetailHistory();
   accounts.listen(applyHousehold,notify);
   if(!isDemo()&&!signedOut())refresh(true);
 },()=>{
   db?.close();
   view.innerHTML=empty("Couldn’t open timber storage",
     "Check that this browser allows site storage, then try again.",
     button("retry-storage","Try again","primary"));
   view.querySelector('[data-action="retry-storage"]').onclick=()=>location.reload();
 });
 loadGeodata();
})();
