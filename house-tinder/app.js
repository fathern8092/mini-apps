"use strict";
window.HouseTinderDemo = [{"id":"demo-1","price":995000,"address":"Horsell · Example property","type":"Detached","bedrooms":4,"bathrooms":2,"sizeSqFt":1850,"images":["demo-1.svg","demo-2.svg"],"floorplans":[],"description":"Fictional example of a four-bedroom family home. The artwork and details are illustrative, not a real listing.","features":["Illustrative garden","Illustrative open-plan living"],"latitude":51.333,"longitude":-0.572,"firstListedDate":"2026-12-04","tenure":"Freehold"},{"id":"demo-2","price":1150000,"address":"Pyrford · Example property","type":"Detached","bedrooms":5,"bathrooms":3,"sizeSqFt":2450,"images":["demo-2.svg"],"floorplans":[],"description":"Fictional example for testing the shortlist. No real property is represented.","features":["Illustrative driveway"],"latitude":51.303,"longitude":-0.501,"firstListedDate":"2026-11-27","tenure":"Freehold"},{"id":"demo-3","price":875000,"address":"West Byfleet · Example property","type":"Semi-detached","bedrooms":3,"bathrooms":2,"sizeSqFt":1400,"images":["demo-3.svg"],"floorplans":[],"description":"Fictional example. Connect an authorised listing feed to see actual houses.","features":[],"latitude":51.337,"longitude":-0.505,"firstListedDate":"2026-12-09","tenure":"Freehold"}];
(function appBootstrap(){
 const C=window.HouseTinderCore,main=document.getElementById("main"),ctx=document.getElementById("context"),dialog=document.getElementById("details"),toast=document.getElementById("toast");
 const view = document.getElementById("view");
 const scroller = document.getElementById("scroll-content");
 const actions = main.querySelector(".actions");
 const noConnection = "Mini Apps is disconnected.";
 let geodata=null, locating=true, feedRequest=null;
 const demoRows=window.HouseTinderDemo;const format=new Intl.NumberFormat("en-GB",{style:"currency",currency:"GBP",maximumFractionDigits:0});
 let data={live:C.empty(),demo:C.feed(C.empty(),demoRows,null),mode:"live"},screen="discover",photo=0,loading=false,message="",lastFetch=0,db=null,storageOK=true,ready=false,toastTimer,swipe=null,saveChain=Promise.resolve();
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
 function icon(name) {
   return '<svg class="icon" aria-hidden="true"><use href="icons.svg#'+name+'"></use></svg>';
 }
 function cardMetrics(p){
   const age=C.listingAge(p.firstListedDate),dist=C.stationDistance(p,geodata),ppf=C.pricePerSqFt(p);
   const size=Number.isFinite(p.sizeSqFt)&&p.sizeSqFt>0?new Intl.NumberFormat("en-GB",{maximumFractionDigits:0}).format(p.sizeSqFt)+" sq ft":null;
   const tile=(name,value,missing)=>'<div class="metric">'+icon(name)+'<strong'+(!value?' class="metric-missing"':'')+'>'+esc(value||missing)+'</strong></div>';
   const count=(n,unit)=>Number.isFinite(n)&&n>=0?n+" "+unit+(n===1?"":"s"):null;
   return '<div class="price">'+esc(money(p.price))+'</div>'+
     '<div class="card-address">'+esc(p.address)+'</div>'+
     '<div class="listing-date">'+esc(p.type||"Property")+' · '+(age?'Listed '+esc(age.date)+' ('+esc(age.relative)+')':'Listing date unavailable')+'</div>'+
     '<div class="station-distance">'+icon("pin")+'<span>'+(dist===null?'Distance to Woking station unavailable':(dist.source==="listing coordinates"?"":"≈ ")+esc(dist.source==="street range"?dist.minMiles.toFixed(1)+"–"+dist.maxMiles.toFixed(1):dist.miles.toFixed(1))+' miles from Woking station <span class="distance-qualifier">('+esc(dist.source==="listing coordinates"?"straight-line":dist.source==="listing station distance"?"listing estimate":dist.source==="postcode"?"postcode estimate":dist.source)+')</span>')+'</span></div>'+
     '<div class="card-metrics">'+tile("bed",count(p.bedrooms,"bed"),"Beds unknown")+tile("bath",count(p.bathrooms,"bath"),"Baths unknown")+tile("ruler",size,"Size unknown")+'</div>'+
     '<div class="value-line">'+(ppf===null?'Price per sq ft unavailable':esc(money(ppf))+' per sq ft')+(p.tenure?' · '+esc(p.tenure):'')+'</div>';
 }
 function imageTag(src,alt,lazy=false){return src?'<img src="'+esc(src)+'" alt="'+esc(alt)+'" '+(lazy?'loading="lazy" ':"")+'referrerpolicy="no-referrer" draggable="false">':"";}
 function dateLabel(d){if(!d)return "No live feed yet";try{return "Updated "+new Intl.DateTimeFormat("en-GB",{dateStyle:"medium",timeStyle:"short",timeZone:"Europe/London"}).format(new Date(d))+" UK";}catch{return "Last update unknown";}}
 function feedStatus() {
   const state = S(), notes = [];
   if (!isDemo()) {
     if (message && message !== noConnection && !(loading && !state.updatedAt)) notes.push(message);
     else if (state.updatedAt) notes.push(dateLabel(state.updatedAt));
     if (message === noConnection && state.updatedAt) notes.push(noConnection);
     if (Date.now() - Date.parse(state.updatedAt) > 36 * 3600000) notes.push("Feed older than 36 hours.");
     if (state.capped) notes.push("Feed reached the result limit.");
   }
   return notes.join(" ");
 }
 function renderContext() {
   const status = feedStatus();
   const discoverScreen = screen === "discover";
   const search = discoverScreen ? '<strong>Woking + '+miles(radius())+'</strong><span>£850k–£1.3m</span>' : "";
   document.getElementById("demo-mode").hidden = !isDemo() || screen === "settings";
   const update = discoverScreen && status ? '<p class="status">'+esc(status)+'</p>' : "";
   const storage = storageOK ? "" : '<p class="status warn">Device storage unavailable. Changes may not persist.</p>';
   ctx.innerHTML = search + update + storage;
   ctx.hidden = !ctx.childElementCount;
   const refreshButton = document.querySelector(".app-header [data-action=refresh]");
   refreshButton.hidden = !discoverScreen || isDemo() || !window.MiniAppsConnection?.available();
   refreshButton.disabled = loading || !ready;
   document.querySelectorAll("nav button").forEach(tab => {
     if (tab.dataset.value === screen) tab.setAttribute("aria-current", "page");
     else tab.removeAttribute("aria-current");
   });
   const count = document.getElementById("count");
   count.textContent = C.likes(S()).length;
   count.hidden = count.textContent === "0";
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
       if (loading) return empty("Loading properties", "Reading the latest saved listings.");
       if (window.MiniAppsConnection?.available()) return empty("Listings unavailable", "Try refreshing the feed.", button("refresh","Try again","primary")+button("screen","Feed settings","secondary","settings"));
       return empty("Connect your property feed", "Connect Mini Apps to see homes for sale around Woking.", button("screen","Connection settings","primary","settings")+button("demo","Try the demo"));
     }
     if (!S().listings.length) return empty("No matching properties", "The latest feed contains no homes in your search.", button("refresh","Check for updates","primary")+button("screen","View shortlist","secondary","shortlist"));
     if(radius()<C.MAX_RADIUS&&C.unseen(S()).length){
       const waiting=locating&&!isDemo();
       return empty(waiting?"Checking distances…":"No more homes within "+miles(radius()),
         waiting?"Looking up postcodes and streets around Woking.":"A wider search includes more homes. At "+miles(C.MAX_RADIUS)+", you’ll also see homes with unknown distances.",
         button("full-radius","Widen to "+miles(C.MAX_RADIUS),"primary")+(S().decisions.length?button("undo","Undo last decision"):""));
     }
     const passed = S().decisions.filter(d => d.choice === "pass").length;
     const summary = C.likes(S()).length+" liked · "+passed+" passed. ";
     return empty(isDemo() ? "End of the demo" : "All homes reviewed",
       summary+(isDemo() ? "You’ve reviewed all the fictional listings." : "Check back after the next feed update."),
       button("screen","View shortlist","primary","shortlist")+button("undo","Undo last decision")+(passed ? button("reset-passes","Review passed homes") : ""));
   }
   return '<div class="swipe-glow glow-pass" aria-hidden="true"></div><div class="swipe-glow glow-like" aria-hidden="true"></div>'+
     '<div class="deck">'+propertyCard(p,photo,false)+(listings[1]?propertyCard(listings[1],0,true):"")+'</div>'+
     '<p class="helper">'+listings.length+' to discover · Swipe left or right</p>';
 }
 function propertyCard(p,index,under){
   const images=pics(p);
   index=Math.min(index,Math.max(0,images.length-1));
   const attributes=under?'class="card under-card" inert aria-hidden="true"':'class="card" id="swipe-card"';
   return '<article '+attributes+' data-id="'+esc(p.id)+'" aria-label="Property card: '+esc(p.address)+'">'+
     '<div class="photo"><span class="no-photo">'+icon("photo")+'Photo unavailable</span>'+imageTag(images[index],"Property photo "+(index+1))+
     '<button class="photo-open" data-action="detail" aria-label="Open property details"></button>'+
     (images.length>1?'<span class="photo-count">'+(index+1)+' / '+images.length+'</span>':"")+
     (images.length>1?'<div class="photo-nav"><button data-action="prev-photo" aria-label="Previous photo" '+(index===0?'disabled':'')+'>'+icon("previous")+'</button><button data-action="next-photo" aria-label="Next photo" '+(index===images.length-1?'disabled':'')+'>'+icon("next")+'</button></div>':"")+
     '</div><div class="card-copy">'+cardMetrics(p)+'<button class="details-link" data-action="detail">View property details '+icon("next")+'</button></div>'+
     '<span class="swipe-stamp" aria-hidden="true"></span></article>';
 }
 function shortlist() {
   const list = C.likes(S());
   if (!list.length) return empty("Your shortlist is empty", "Like a home in Discover to save it here.", button("screen","Discover houses","primary","discover"));
   return '<div class="section-head"><h1>Shortlist</h1><span class="muted">'+list.length+' saved</span></div>'+
     list.map(p => {
       const id = esc(p.id);
       return '<article class="saved"><button class="saved-open" data-action="detail" data-value="'+id+'">'+
         '<span class="saved-thumb">'+icon("photo")+imageTag(pics(p)[0],"",true)+'</span>'+
         '<span class="saved-copy"><span class="price">'+esc(money(p.price))+'</span><span class="address">'+esc(p.address)+'</span>'+
         '<span class="facts">'+facts(p)+'</span>'+(!active(p) && !isDemo() ? '<span class="muted">Not in latest feed</span>' : "")+'</span>'+
         icon("next")+'</button><button class="remove" data-action="remove" data-value="'+id+'" aria-label="Remove '+esc(p.address)+' from shortlist">Remove</button></article>';
     }).join("");
 }
 function radiusSetting(){
   const selected=radius();
   const options=Array.from({length:C.MAX_RADIUS},(_,i)=>{
     const n=i+1;
     return '<option value="'+n+'"'+(n===selected?' selected':'')+'>'+miles(n)+'</option>';
   }).join("");
   return '<div class="setting-row radius-row"><label for="radius">Radius from Woking</label>'+
     '<select id="radius" aria-describedby="radius-help">'+options+'</select></div>'+
     '<p id="radius-help" class="muted">'+(isDemo()?'Applies to demo listings on this device. ':'')+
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
 function settings() {
   const connected = !!window.MiniAppsConnection?.available(), modeName = isDemo() ? "Fictional demo" : "Live feed";
   const connect = '<a class="'+(connected || isDemo() ? "secondary" : "primary")+'" href="../launcher/settings.html">Mini Apps connection settings</a>';
   const switchFeed = isDemo() ? button("live","Use live feed",connected ? "primary" : "secondary") : button("demo","Try fictional demo");
   const feedControls = isDemo() && connected ? switchFeed+connect : connect+switchFeed;
   const status = feedStatus();
   const criteria = [["Price","£850k–£1.3m"],["Bedrooms / property type","Any"],["Listing type","For sale"]];
   return '<div class="section-head"><h1>Settings</h1></div>'+
     '<section class="settings-section"><h2>Property feed</h2><p><strong>'+modeName+'</strong> · Mini Apps '+(connected?"connected":"disconnected")+'</p>'+
     (status?'<p class="muted">'+esc(status)+'</p>':"")+feedControls+'</section>'+
     '<section class="settings-section"><h2>Search criteria</h2>'+radiusSetting()+'<dl>'+criteria.map(([label,value])=>'<div class="setting-row"><dt>'+label+'</dt><dd>'+value+'</dd></div>').join("")+'</dl></section>'+
     '<section class="settings-section"><h2>History</h2><p class="muted">Likes and passes are saved on this device. Live and demo histories are separate.</p>'+
     button("reset-passes","Review passed homes")+button("clear","Clear all "+(isDemo()?"demo":"live")+" decisions","danger")+'</section>'+
     '<section class="settings-section"><h2>Setup and data sources</h2><p class="muted">The saved Apify search supplies the listings. Refresh reads its latest completed run.</p>'+
     '<div class="setup-links"><a href="https://console.apify.com/" target="_blank" rel="noopener noreferrer">Apify Console '+icon("external")+'</a>'+
     '<a href="https://github.com/fathern8092/mini-apps/blob/main/house-tinder/README.md" target="_blank" rel="noopener noreferrer">Feed setup instructions '+icon("external")+'</a></div>'+
     '<p class="muted">Distances are straight-line estimates. Street and postcode estimates use OS Open Names. Contains OS data © Crown copyright and database rights 2026. <a href="https://www.nationalarchives.gov.uk/doc/open-government-licence/version/3/" target="_blank" rel="noopener noreferrer">Open Government Licence</a>.</p></section>';
 }
 function render() {
   swipe?.destroy();
   swipe = null;
   renderContext();
   view.innerHTML = screen === "discover" ? discover() : screen === "shortlist" ? shortlist() : settings();
   actions.hidden = screen !== "discover" || !current();
   actions.querySelector(".undo").disabled = !S().decisions.length;
   if (screen === "discover") attachSwipe();
 }
 function lookup(id){return S().listings.find(p=>p.id===id)||C.likes(S()).find(p=>p.id===id);}
 function gallery(title, label, urls) {
   if (!urls.length) return "";
   return '<section><h2>'+title+' ('+urls.length+')</h2><div class="detail-images">'+urls.map((src,i)=>
     '<a href="'+esc(src)+'" target="_blank" rel="noopener noreferrer" aria-label="Open '+label+' '+(i+1)+'">'+imageTag(src,label+" "+(i+1),i>0)+'</a>'
   ).join("")+'</div></section>';
 }
 function showDetails(p) {
   // A background refresh must not replace the card the Back control returns to.
   feedRequest?.abort("details-open");
   const url = safeURL(p.url), features = Array.isArray(p.features) ? p.features : [];
   dialog.innerHTML = '<header class="detail-header"><button class="back" data-action="close-detail" autofocus>'+icon("back")+'Back</button><h1 id="detail-title">Property details</h1></header>'+
     '<div class="detail-content"><section><div class="price">'+esc(money(p.price))+'</div><div class="address">'+esc(p.address)+'</div>'+
     '<div class="facts">'+esc(p.type||"Property")+(p.tenure?" · "+esc(p.tenure):"")+'</div><div class="facts">'+facts(p)+'</div>'+
     (isDemo()?'<p class="muted">Fictional demo listing</p>':"")+'</section>'+
     gallery("Photos","photo",pics(p))+gallery("Floorplans","floorplan",pics(p,"floorplans"))+
     (features.length?'<section><h2>Key features</h2><ul>'+features.map(x=>'<li>'+esc(x)+'</li>').join("")+'</ul></section>':"")+
     (p.description?'<section><h2>Description</h2><p class="description">'+esc(p.description)+'</p></section>':"")+
     (p.agent?'<p class="muted">Listed by '+esc(p.agent)+'</p>':"")+'</div>'+
     (url?'<footer class="detail-footer"><a class="primary" href="'+esc(url)+'" target="_blank" rel="noopener noreferrer">Open original listing '+icon("external")+'</a></footer>':"");
   if (!dialog.open) dialog.showModal();
 }
 // Keep only the return location in session history. Listing data stays in the app store.
 let detailOrigin = null, closingDetails = false;
 function openDetails(p, trigger) {
   if (!p || dialog.open) return;
   detailOrigin = {id:p.id, mode:mode(), screen, photo, top:scroller.scrollTop, trigger:trigger.className};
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
   else trigger = view.querySelector(origin.trigger === "photo-open" ? "#swipe-card .photo-open" : "#swipe-card .details-link");
   scroller.scrollTop = origin.top;
   trigger?.focus({preventScroll:true});
   return true;
 }
 function syncDetailHistory() {
   if (!ready) return;
   const next = history.state?.houseTinderDetail;
   closingDetails = false;
   if (dialog.open) dialog.close();
   if (next && restoreOrigin(next)) {
     detailOrigin = next;
     showDetails(lookup(next.id));
   } else {
     if (detailOrigin) restoreOrigin(detailOrigin);
     detailOrigin = null;
   }
 }
 dialog.addEventListener("cancel", event => { event.preventDefault(); closeDetails(); });
 window.addEventListener("popstate", syncDetailHistory);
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
 async function refresh(force = false) {
   if (!ready || dialog.open || loading || isDemo() || (!force && Date.now()-lastFetch < 900000)) return;
   const conn = window.MiniAppsConnection?.read();
   if (!conn) {
     message = noConnection;
     render();
     return;
   }
   loading = true;
   message = "Checking latest completed listing feed…";
   lastFetch = Date.now();
   render();
   const controller = new AbortController();
   feedRequest = controller;
   const timer = setTimeout(()=>controller.abort(), 25000);
   try {
     const response = await fetch(conn.url+"/house-tinder/listings", {
       method:"GET", headers:{Authorization:"Bearer "+conn.token}, signal:controller.signal,
       cache:"no-store", credentials:"omit", redirect:"error", referrerPolicy:"no-referrer"
     });
     const body = await readJSON(response);
     controller.signal.throwIfAborted();
     if (!response.ok) throw Error(response.status===404 ? "House Tinder feed is not deployed yet." : body?.error || "Could not read the listing feed.");
     if (!Array.isArray(body.listings) || !Number.isFinite(Date.parse(body.updatedAt)) ||
         body.listings.some(p=>!p || typeof p.id!=="string" || typeof p.address!=="string" || !Number.isFinite(p.price))) {
       throw Error("Invalid listing feed. Your previous data is unchanged.");
     }
     const previousId = current()?.id;
     data.live = C.feed(data.live, body.listings, body.updatedAt, body.capped===true);
     persist();
     if (!isDemo() && pending()[0]?.id !== previousId) photo = 0;
     message = "";
   } catch (error) {
     if (controller.signal.reason === "details-open") message = "";
     else if (error.name === "AbortError") message = "Listing feed timed out. Last successful data kept.";
     else message = String(error.message || "Feed unavailable. Last successful data kept.").slice(0,220);
     lastFetch = 0;
   } finally {
     clearTimeout(timer);
     feedRequest = null;
     loading = false;
     if (dialog.open) renderContext();
     else render();
   }
 }
 function navigateTo(next) {
   screen = next;
   photo = 0;
   render();
   scroller.scrollTop = 0;
 }
 function switchMode(next) {
   data.mode = next;
   message = "";
   persist();
   navigateTo("discover");
   if (next === "live") refresh(true);
 }
 function changePhoto(step, action) {
   photo = Math.max(0, Math.min(photo + step, pics(current()).length - 1));
   render();
   const nav = view.querySelector("#swipe-card .photo-nav");
   const focus = nav?.querySelector('[data-action="'+action+'"]:enabled') || nav?.querySelector("button:enabled");
   focus?.focus({preventScroll:true});
 }
 document.addEventListener("click", event => {
   const el = event.target.closest("[data-action]");
   if (!el || !ready || (swipe?.exiting && el.closest("#swipe-card"))) return;
   const action = el.dataset.action, value = el.dataset.value;
   switch (action) {
     case "full-radius": setRadius(C.MAX_RADIUS); break;
     case "screen": navigateTo(value); break;
     case "refresh": refresh(true); break;
     case "detail": openDetails(value ? lookup(value) : current(), el); break;
     case "close-detail": closeDetails(); break;
     case "prev-photo": changePhoto(-1, action); break;
     case "next-photo": changePhoto(1, action); break;
     case "like":
     case "pass": swipe?.choose(action); break;
     case "undo":
       if (S().decisions.length) {
         setState(C.undo(S()));
         photo = 0;
         render();
         notify("Last swipe undone");
       }
       break;
     case "remove":
       setState(C.remove(S(), value));
       render();
       notify("Removed from shortlist");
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
         notify("Swipe history cleared");
       }
       break;
     case "demo": switchMode("demo"); break;
     case "live": switchMode("live"); break;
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
 initDB().then(()=>{ready=true;render();syncDetailHistory();if(!isDemo())refresh(true);});
 loadGeodata();
})();
