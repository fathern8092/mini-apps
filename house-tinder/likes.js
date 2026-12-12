"use strict";
window.createHouseTinderLikes = function({view, getState, setState, getDestinations, requestDrives, propertyCard, destinationIcon, paintExtras, priceChange, marketLabel, localities, mode, esc, money, pics, imageTag, icon, updateBadge}) {
  const D = window.HouseTinderLikesData;
  const Rail=window.StationDrive;
  const notice = document.querySelector("#likes-removal");
  const size = new Intl.NumberFormat("en-GB",{maximumFractionDigits:0});
  const propertyMetrics = [["price","Price"],["value","£/sq ft"],["size","Size"],["beds","Beds / Baths"],["type","Type"]];
  let destinations = [], addresses = [], sorts = {}, metricRows = [], visibleCards, detail = null;
  const visibleIds = new Set();
  const drives = window.StationDrive.createShortlist(requestDrives, routesChanged);
  const columnWidth = 142, labelWidth = 86;
  let layout = "list", sort = "recent", direction = -1;
  const viewKey="house-tinder.likes.view.v3";
  try {
    sessionStorage.removeItem("house-tinder.likes.view");
    sessionStorage.removeItem("house-tinder.likes.view.v2");
    const saved=sessionStorage.getItem(viewKey);
    if (["compare","cards"].includes(saved)) layout=saved;
  } catch {}
  let rows = [], best = {}, positions = {}, range = "", pendingUndo, expiry, observer, frame, gesture, suppressClick = false;
  const missing = '<span class="likes-missing" aria-label="Unavailable">—</span>';
  let matches=null, likesLayout=layout, matchLayout="list";
  const position = () => positions[matches?"matches":mode()] ||= {list:0,compare:0,x:0,strip:0};
  const select = selector => view.querySelector(selector);
  const entry = id => rows.find(r => r.id === id);
  const attr = id => ' data-value="'+esc(id)+'"';
  const name = r => r.address.area || "Property";
  const num = (n, format = String) => n === null ? missing : esc(format(n));
  function configureDestinations() {
    destinations = getDestinations().map((d,i)=>({...d,key:"drive"+i})).filter(d=>d.address);
    addresses = destinations.map(d=>d.address);
    sorts = {...D.sorts};
    for (const {key,label} of destinations) sorts[key] = {label,direction:1};
    metricRows = [...propertyMetrics,["rail","Nearest station"],...destinations.map(d=>[d.key,d.label]),["tenure","Tenure"],["listed","Listed"]];
    if (!sorts[sort]) {sort="recent"; direction=-1;}
  }
  const connected = () => mode() === "live" && window.HouseAccounts.connection() && navigator.onLine;
  const getRoutes = (p, live = connected()) => live ? drives.result(p,addresses) : null;
  const driveSort = () => destinations.some(d=>d.key===sort);
  function readRoutes() {
    const changed = new Map(), live = connected();
    for (const row of rows) {
      const result = getRoutes(row.p,live);
      if (row.routes !== result) changed.set(row.id,row);
      row.routes = result;
      destinations.forEach(({key},i)=>{row[key] = row.routes?.[i]?.distanceMeters ?? null;});
    }
    return changed;
  }
  function driveValue(row,i) {
    if (mode()==="demo") return "Demo";
    if (row.routes === undefined) return '<span class="likes-pending" aria-label="Calculating drive">…</span>';
    const route = row.routes?.[i];
    return route ? esc(route.miles)+" mi · "+esc(route.minutes)+" min" : missing;
  }
  const credit = '<span class="likes-route-credit" translate="no">Google Maps</span>';
  function railValue(row,withName=false) {
    const station=Rail.railStation(row.p);
    if(!station)return missing;
    const value=driveValue(row,destinations.length);
    return withName?'<span>'+esc(Rail.railLabel(row.p))+'</span><br>'+value:value;
  }
  function cardDrives(r) {
    if(matches){
      const station=Rail.railStation(r.p);
      const index=station?destinations.length:0;
      const label=station?Rail.railLabel(r.p):destinations[0]?.label;
      if(!label)return "";
      return '<div class="likes-drive"><span>'+icon(station?"train":destinationIcon(destinations[0]))+esc(label)+'</span><b>'+driveValue(r,index)+'</b></div>'+
        (r.routes?.[index]?credit:"");
    }
    return '<div class="likes-drive"><span>'+icon("train")+esc(Rail.railLabel(r.p))+'</span><b>'+railValue(r)+'</b></div>'+destinations.map((d,i)=>'<div class="likes-drive"><span>'+icon(destinationIcon(d))+
      esc(d.label)+'</span><b>'+driveValue(r,i)+'</b></div>').join("")+(r.routes?.some(Boolean) ? credit : "");
  }
  let browserSwipe=null;
  function paintDeckRoutes(){
    if(layout!=="cards")return;
    for(const id of visibleIds){
      const row=entry(id);
      if(row)paintExtras(row.p,getRoutes(row.p));
    }
  }
  function syncRoutes(property = detail) {
    detail = property;
    if (!select(".likes-screen")) return;
    let targets = [];
    if (connected() && (addresses.length||rows.some(r=>Rail.railStation(r.p))||Rail.railStation(detail)) && !document.hidden) {
      if (detail) targets=[detail];
      else if (layout==="compare" || (!matches && driveSort())) targets=rows.map(r=>r.p);
      else targets=rows.filter(r=>visibleIds.has(r.id)).map(r=>r.p);
    }
    drives.show(targets,addresses);
    paintDeckRoutes();
    if (detail) paintExtras(detail,getRoutes(detail));
  }
  function readyDrives() { return rows.every(r=>r.routes !== undefined); }
  function highlight() {
    return D.winners(rows,readyDrives() ? destinations.map(d=>d.key) : []);
  }
  function routesChanged() {
    if (!select(".likes-screen")) return;
    const changed = readRoutes();
    paintDeckRoutes();
    if (detail) paintExtras(detail,getRoutes(detail));
    if (!matches && driveSort() && readyDrives()) {
      // Reorder once, after the whole shortlist can be ranked.
      const ordered = D.ordered(rows,sort,direction);
      if (ordered.some((r,i)=>r!==rows[i])) {mount(); return;}
    }
    if (layout==="compare") {
      best=highlight();
      const table=select(".compare-scroll table");
      if (!table) return;
      for (const [i,d] of destinations.entries()) {
        for (const cell of table.querySelectorAll(".metric-"+d.key+" td[data-house]")) {
          const row=entry(cell.dataset.house);
          if (!row) continue;
          cell.innerHTML=driveValue(row,i);
          cell.classList.toggle("winner",!!best[d.key]?.has(row.id));
        }
      }
      for(const cell of table.querySelectorAll(".metric-rail td[data-house]")){
        const row=entry(cell.dataset.house);
        if(row)cell.innerHTML=railValue(row,true);
      }
      const attribution=table.querySelector(".likes-route-credit");
      if (attribution) attribution.hidden=!rows.some(r=>r.routes?.some(Boolean));
    } else {
      select(".likes-list")?.querySelectorAll(".likes-item").forEach(el=>{
        const row=changed.get(el.dataset.house), group=el.querySelector(".likes-drives");
        if (group && row) {
          group.innerHTML=cardDrives(row);
        }
      });
    }
  }
  function resetRoutes() {
    drives.reset();
    if (select(".likes-screen")) routesChanged();
  }
  const propertyLabel = r => esc(r.p.address)+(r.market ? ", "+esc(r.market) : "");
  function thumb(r) {
    const badge=matches?'<span class="likes-star '+(r.starred?"partner-star":"mutual-heart")+'" role="img" aria-label="'+(r.starred?"Super Liked":"Mutual like")+'">'+icon(r.starred?"star":"heart")+'</span>':
      (r.starred ? '<span class="likes-star" role="img" aria-label="Starred">'+icon("star")+'</span>' : "");
    return icon("photo")+imageTag(pics(r.p)[0],"",true)+
      badge+
      (r.market ? '<span class="likes-market" aria-hidden="true">'+esc(r.market)+'</span>' : "");
  }
  function card(r) {
    const id = attr(r.id);
    const type = r.p.type ? '<p class="likes-type">'+esc(r.p.type)+'</p>' : "";
    const lastLine = !matches && r.starred
      ? '<div class="likes-status">'+type+'<span>Super Liked</span></div>'
      : type;
    const spec = (symbol,label,value) => '<span title="'+label+'">'+icon(symbol)+'<span class="sr-only">'+label+' </span>'+value+'</span>';
    return '<article class="likes-item" data-house="'+esc(r.id)+'">'+
      (matches?"":'<button class="likes-reveal" data-likes="remove"'+id+' inert>Unlike</button>')+
      '<div class="likes-face"><button class="likes-open saved-open" data-action="detail"'+id+' aria-label="Property details for '+propertyLabel(r)+'"></button>'+
      '<div class="likes-thumb">'+thumb(r)+'</div><div class="likes-copy">'+
      '<div class="likes-price"><strong>'+num(r.price,money)+'</strong>'+(r.value === null ? "" : '<span>'+esc(money(r.value))+'/sq ft</span>')+'</div>'+
      priceChange(r.p)+
      '<div class="likes-town"><p class="likes-location"><strong>'+esc(name(r))+'</strong>'+(matches && r.address.street ? ' · '+esc(r.address.street) : "")+'</p>'+
      (matches?"":'<button class="likes-unlike" data-likes="remove"'+id+' aria-label="Unlike '+esc(r.p.address)+'">Unlike</button>')+'</div>'+
      '<div class="likes-specs">'+spec("bed","Bedrooms",num(r.beds))+spec("bath","Bathrooms",num(r.baths))+spec("ruler","Size",num(r.size,n=>size.format(n)+" sq ft"))+'</div>'+
      lastLine+'</div>'+
      '<div class="likes-drives">'+cardDrives(r)+'</div>'+
      (matches?'<span class="match-chevron">'+icon("next")+'</span>':'')+'</div></article>';
  }
  function controls() {
    const segment = (key,label,symbol) => '<button data-likes="layout"'+attr(key)+' aria-pressed="'+(layout === key)+'">'+icon(symbol)+label+'</button>';
    if(matches)return '<header class="likes-heading"><h1>Matches</h1>'+(rows.length>=2?
      '<div class="likes-toggle" role="group" aria-label="Mutual matches view">'+segment("list","List","list")+segment("compare","Compare","columns")+'</div>':"")+'</header>';
    return '<header class="likes-heading"><h1>Likes <span>'+rows.length+'</span></h1>'+
      (rows.length ? '<div class="likes-toggle" role="group" aria-label="Shortlist view">'+segment("list","List","list")+segment("cards","Cards","photo")+segment("compare","Compare","columns")+'</div>' : "")+'</header>'+
      (rows.length ? '<div class="likes-sorts" role="group" aria-label="Sort saved houses">'+Object.entries(sorts).map(([key,option])=>{
        const active = sort === key;
        const label = destinations.some(d=>d.key===key) ? "Driving distance to "+option.label : option.label;
        return '<button data-likes="sort"'+attr(key)+' title="'+esc(label)+'" aria-pressed="'+active+'" aria-label="'+esc(label)+(active ? (direction === 1 ? ", ascending" : ", descending") : "")+'">'+esc(option.label)+(active ? ' <span aria-hidden="true">'+(direction === 1 ? "↑" : "↓")+'</span>' : "")+'</button>';
      }).join("")+'</div>' : "");
  }
  function headerCell(r) {
    return '<th class="matrix-house" scope="col" data-house="'+esc(r.id)+'"><button class="matrix-open saved-open" data-action="detail"'+attr(r.id)+' aria-label="Property details for '+propertyLabel(r)+'">'+
      '<span class="matrix-thumb">'+thumb(r)+'</span><strong>'+esc(name(r))+'</strong>'+(matches?'<span class="matrix-street">'+esc(r.address.street)+'</span>':"")+'</button>'+
      (matches?"":'<button class="matrix-remove" data-likes="remove"'+attr(r.id)+' aria-label="Remove '+esc(r.p.address)+' from Likes">'+icon("pass")+'</button>')+'</th>';
  }
  function metric(r,key) {
    const i = destinations.findIndex(d=>d.key===key);
    if (i>=0) return driveValue(r,i);
    switch(key) {
      case "rail": return railValue(r,true);
      case "price": return num(r.price,money)+priceChange(r.p);
      case "value": return num(r.value,money);
      case "size": return num(r.size,n=>size.format(n)+" sq ft");
      case "beds": return (r.beds === null ? missing : r.beds+"b")+" · "+(r.baths === null ? missing : r.baths+"ba");
      case "type": return esc((r.p.type || "").replace(/^semi[- ]detached(?: house)?$/i,"Semi")) || missing;
      case "tenure": return esc((r.p.tenure || "").toLowerCase().replace(/^./,c=>c.toUpperCase())) || missing;
      case "listed": return r.age ? esc(r.age.compact) : missing;
    }
  }
  function matrix() {
    const scroll = select(".compare-scroll");
    if (!scroll) return;
    const x = scroll.scrollLeft, width = scroll.clientWidth, available = width - labelWidth;
    const n = rows.length;
    const start = n < 20 ? 0 : Math.max(0, Math.floor(x / columnWidth)-2);
    const end = n < 20 ? n : Math.min(n,start+Math.ceil(available / columnWidth)+5);
    const ghost = n === 1;
    const tail = n*columnWidth > available && available >= columnWidth ? available % columnWidth : 0;
    const columns = Math.max(2,n), total = labelWidth+columns*columnWidth+tail;
    const maxX = Math.max(0,total-width);
    const box = scroll.parentElement;
    box.classList.toggle("matrix-shifted",x > 1);
    const progress = box.querySelector(".matrix-progress");
    if (progress) {
      const fraction = Math.min(1, available / (total-labelWidth));
      const bar = progress.firstElementChild;
      bar.style.width = fraction*100+"%";
      bar.style.left = (maxX ? x/maxX*(1-fraction)*100 : 0)+"%";
    }
    position().x = x;
    const key = [start,end,width].join("/");
    if (range === key) return;
    range = key;
    const visible = rows.slice(start,end);
    const before = start*columnWidth, after = (n-end)*columnWidth;
    const spacer = '<td aria-hidden="true" class="matrix-spacer"></td>';
    const cells = html => (before ? spacer : "")+html+(after ? spacer : "")+(tail ? spacer : "");
    const table = scroll.querySelector("table");
    table.style.width = total+"px";
    const widths = [labelWidth,...(before?[before]:[]),...visible.map(()=>columnWidth),...(after?[after]:[]),...(ghost?[columnWidth]:[]),...(tail?[tail]:[])];
    const group = document.createElement("colgroup");
    widths.forEach(w=>{ const col=document.createElement("col"); col.style.width=w+"px"; group.append(col); });
    const cue = n > 2 ? '<span class="matrix-cue">Swipe →</span>' : "";
    const attribution = (destinations.length||rows.some(r=>Rail.railStation(r.p))) ? '<span class="likes-route-credit" translate="no"'+(rows.some(r=>r.routes?.some(Boolean)) ? "" : " hidden")+'>Google Maps</span>' : "";
    table.innerHTML = '<thead><tr><th class="matrix-corner" scope="col"><span class="sr-only">Metric</span>'+attribution+cue+'</th>'+
      cells(visible.map(headerCell).join("")+(ghost ? '<th scope="col" class="matrix-ghost"><span>Like another house to compare side-by-side</span></th>' : ""))+'</tr></thead>'+
      '<tbody>'+metricRows.map(([k,label])=>'<tr class="metric-'+k+'"><th scope="row">'+esc(label)+'</th>'+cells(visible.map(r=>{
        const cls = best[k]?.has(r.id) ? "winner" : k === "tenure" && /^leasehold$/i.test(r.p.tenure) ? "leasehold" :
          k === "listed" && r.age?.fresh ? "fresh" : "";
        return '<td data-house="'+esc(r.id)+'" class="'+cls+'">'+metric(r,k)+'</td>';
      }).join("")+(ghost ? '<td class="ghost-space"></td>' : ""))+'</tr>').join("")+
      '<tr class="matrix-footer"><th scope="row"><span class="sr-only">Property details</span></th>'+cells(visible.map(r=>
        '<td data-house="'+esc(r.id)+'"><button class="matrix-details" data-action="detail"'+attr(r.id)+' aria-label="Details for '+propertyLabel(r)+'">Details '+icon("next")+'</button></td>').join("")+(ghost ? '<td class="ghost-space"></td>' : ""))+'</tr></tbody>';
    table.prepend(group);
  }
  // Cards only moves a cursor through the sorted shortlist. It has no decision callback.
  function showCard(step=0){
    const host=select(".saved-deck");
    if(!host||!rows.length)return;
    browserSwipe?.destroy();
    const pos=position();
    const start=Math.max(0,rows.findIndex(row=>row.id===pos.cardId));
    const index=(start+step+rows.length)%rows.length;
    const front=rows[index],next=rows.length>1?rows[(index+1)%rows.length]:null;
    if(pos.cardId!==front.id)pos.photo=0;
    pos.cardId=front.id;
    visibleIds.clear();
    visibleIds.add(front.id);
    if(next)visibleIds.add(next.id);
    host.innerHTML='<div class="deck">'+propertyCard(front.p,pos.photo,false)+
      (next?propertyCard(next.p,0,true):"")+'</div>';
    host.scrollTop=0;
    for(const el of host.querySelectorAll(".card")){
      const row=entry(el.dataset.id);
      if(row.starred||row.market)el.insertAdjacentHTML("beforeend",'<div class="saved-flags">'+
        (row.starred?'<span class="likes-star" role="img" aria-label="Super Liked">'+icon("star")+'</span>':"")+
        (row.market?'<span class="likes-market">'+esc(row.market)+'</span>':"")+'</div>');
    }
    const card=host.querySelector("#swipe-card");
    for(const trigger of card.querySelectorAll('[data-action="detail"]')){
      trigger.classList.add("saved-open");
      trigger.dataset.value=front.id;
    }
    const counter=select(".saved-position");
    counter.textContent=(index+1)+" of "+rows.length;
    browserSwipe=next?window.HouseSwipe(card,host.querySelector(".under-card"),{browse:true,advance:()=>showCard(1)}):null;
    syncRoutes();
  }
  function deckBody(){
    const arrow=(key,label)=>rows.length>1?'<button data-likes="'+key+'" aria-label="'+label+'">'+icon(key)+'</button>':"";
    return '<div class="saved-deck"></div><div class="saved-pager">'+arrow("previous","Previous saved home")+
      '<span class="saved-position" aria-live="polite" aria-atomic="true"></span>'+arrow("next","Next saved home")+'</div>';
  }
  function remember() {
    browserSwipe?.destroy();
    browserSwipe=null;
    const list = select(".matches-scroll, .likes-list"), compare = select(".compare-scroll"), strip = select(".likes-sorts");
    const pos = position();
    if (list) pos.list = list.scrollTop;
    if (compare) {pos.compare = compare.scrollTop; pos.x = compare.scrollLeft;}
    if (strip) pos.strip = strip.scrollLeft;
    observer?.disconnect();
    visibleCards?.disconnect();
    visibleIds.clear();
    cancelAnimationFrame(frame);
  }
  function mount({resetX=false, fade=false, resetTop=false, household=matches}={}) {
    select(".likes-outgoing")?.remove();
    remember();
    if(!!household!==!!matches){
      dismissUndo();
      drives.reset();
      detail=null;
    }
    matches=household;
    layout=matches?(matches.decisions.length>=2?matchLayout:"list"):likesLayout;
    let oldBody;
    if (fade && !matchMedia("(prefers-reduced-motion: reduce)").matches) oldBody = select(".likes-body");
    const pos = position();
    if (resetX) pos.x = 0;
    if (resetTop) {pos.list=pos.compare=0; delete pos.cardId;}
    configureDestinations();
    const state = getState();
    rows = D.entries(matches||state,localities);
    for (const row of rows) row.market = marketLabel(row.p);
    readRoutes();
    if(!matches)rows = driveSort() && !readyDrives() ? D.ordered(rows,"recent",-1) : D.ordered(rows,sort,direction);
    best = layout === "compare" ? highlight() : {};
    const body = !rows.length ? '<div class="likes-empty"><h2>No likes yet</h2><p>Swipe right on properties in Discover to build your shortlist.</p><button class="primary" data-action="screen" data-value="discover">Go to Discover</button></div>' :
      layout === "cards" ? deckBody() :
      layout === "list" ? '<div class="likes-list">'+rows.map(card).join("")+'</div>' :
      '<div class="compare-scroll" tabindex="0" role="region" aria-label="Compare saved houses"><div class="matrix-inner"><table aria-label="Property comparison"></table><div class="matrix-snaps" aria-hidden="true"></div></div></div>'+
        (rows.length > 2 ? '<div class="matrix-progress" aria-hidden="true"><i></i></div>' : "");
    const content=matches?matches.sections(rows.length?body:"") : body;
    view.innerHTML = '<section class="likes-screen'+(matches?' matches-screen':'')+'">'+controls()+'<div class="likes-stage"><div class="likes-body">'+content+'</div></div></section>';
    if (oldBody) {
      oldBody.classList.add("likes-outgoing");
      oldBody.inert = true;
      select(".likes-stage").append(oldBody);
      oldBody.animate([{opacity:1},{opacity:0}],{duration:150}).finished.then(()=>oldBody.remove());
      select(".likes-body").animate([{opacity:0},{opacity:1}],{duration:150});
    }
    const freshBody = select(".likes-body");
    const compare = freshBody.querySelector(".compare-scroll"), list = freshBody.querySelector(".likes-list");
    const scroll=freshBody.querySelector(".matches-scroll")||list;
    if(scroll)scroll.scrollTop=pos.list;
    if (list) {
      visibleCards = new IntersectionObserver(changes=>{
        if (!list.isConnected || list.closest(".likes-outgoing")) return;
        for (const change of changes) {
          if (change.isIntersecting) visibleIds.add(change.target.dataset.house);
          else visibleIds.delete(change.target.dataset.house);
        }
        syncRoutes();
      },{root:scroll});
      for (const card of list.children) visibleCards.observe(card);
    }
    if (compare) {
      range = "";
      const snaps = compare.querySelector(".matrix-snaps");
      for (let i=0; i<rows.length; i++) snaps.append(document.createElement("i"));
      const x = pos.x;
      matrix();
      compare.scrollLeft = x;
      compare.scrollTop = pos.compare;
      matrix();
      compare.addEventListener("scroll",()=>{ cancelAnimationFrame(frame); frame=requestAnimationFrame(matrix); },{passive:true});
      observer = new ResizeObserver(matrix);
      observer.observe(compare);
    }
    const strip = select(".likes-sorts");
    if (strip) strip.scrollLeft = pos.strip;
    if(freshBody.querySelector(".saved-deck"))showCard();
    else syncRoutes();
  }
  function dismissUndo() { clearTimeout(expiry); pendingUndo=null; notice.hidden=true; }
  const confirmation = document.querySelector("#unlike-confirm");
  function confirmUnlike(r) {
    if (!r || confirmation.open) return;
    const source = mode();
    confirmation.querySelector("p").textContent = r.p.address || name(r);
    confirmation.returnValue = "";
    confirmation.addEventListener("close", () => {
      if (confirmation.returnValue === "unlike" && mode() === source) remove(r);
    }, {once:true});
    confirmation.showModal();
  }
  function remove(r) {
    const state = getState(), index = state.decisions.findIndex(d=>d.id === r.id && d.choice === "like");
    if (index < 0) return;
    pendingUndo = {mode:mode(), decision:state.decisions[index], index};
    setState(window.HouseTinderCore.remove(state,r.id));
    updateBadge();
    clearTimeout(expiry);
    notice.querySelector("span").textContent = "Unliked "+name(r);
    notice.hidden=false;
    expiry=setTimeout(dismissUndo,4000);
    const els = [...view.querySelectorAll("[data-house]")].filter(el=>el.dataset.house===r.id);
    const remaining = els.map(el=>el.animate([{opacity:1},{opacity:0}],{duration:matchMedia("(prefers-reduced-motion: reduce)").matches ? 0 : 120,fill:"forwards"}).finished);
    Promise.allSettled(remaining).then(()=>{if (select(".likes-screen")) mount();});
  }
  function focusButton(action, value) {
    [...view.querySelectorAll('[data-likes="'+action+'"]')].find(b=>b.dataset.value===value)?.focus({preventScroll:true});
  }
  document.addEventListener("click",async event=>{
    const el = event.target.closest("[data-likes]");
    if (!el) return;
    const id = el.dataset.value;
    switch (el.dataset.likes) {
      case "previous":
      case "next":
        if(layout==="cards"&&!browserSwipe?.busy)showCard(el.dataset.likes==="previous"?-1:1);
        break;
      case "layout":
        if (layout === id) return;
        layout=id;
        if(matches)matchLayout=id;
        else{
          likesLayout=id;
          try {sessionStorage.setItem(viewKey,id);} catch {}
        }
        mount({resetX:true,fade:true});
        focusButton("layout",id);
        break;
      case "sort":
        direction = sort === id ? -direction : sorts[id].direction;
        sort=id;
        mount({resetX:true,resetTop:true});
        focusButton("sort",id);
        break;
      case "remove": confirmUnlike(entry(id)); break;
      case "undo":
        if (pendingUndo && pendingUndo.mode===mode()) {
          setState(D.restoreDecision(getState(),pendingUndo.decision,pendingUndo.index));
          updateBadge(); if (select(".likes-screen")) mount();
        }
        dismissUndo(); break;
    }
  });
  function reveal(item,open) {
    item.classList.toggle("revealed",open);
    item.querySelector(".likes-reveal").inert = !open;
    item.querySelector(".likes-face").style.transform="";
  }
  view.addEventListener("pointerdown",e=>{
    suppressClick=false;
    if(matches)return;
    const item=e.target.closest(".likes-item");
    view.querySelectorAll(".likes-item.revealed").forEach(other=>{if (other!==item) reveal(other,false);});
    if (!e.isPrimary || e.button !== 0 || !item || e.target.closest(".likes-unlike,.likes-reveal")) return;
    gesture={item, x:e.clientX, y:e.clientY, id:e.pointerId, wasOpen:item.classList.contains("revealed"), dragging:false};
  });
  view.addEventListener("pointermove",e=>{
    if (!gesture || gesture.id!==e.pointerId) return;
    const dx=e.clientX-gesture.x, dy=e.clientY-gesture.y;
    if (!gesture.dragging) {
      if (Math.abs(dy)>8 && Math.abs(dy)>Math.abs(dx)) {gesture=null; return;}
      if (Math.abs(dx)<8 || Math.abs(dx)<=Math.abs(dy)) return;
      gesture.dragging=true;
      gesture.item.setPointerCapture(e.pointerId);
      gesture.item.classList.add("dragging");
    }
    const offset=Math.max(-76,Math.min(0,dx-(gesture.wasOpen?76:0)));
    gesture.item.querySelector(".likes-face").style.transform="translateX("+offset+"px)";
  });
  function end(e) {
    if (!gesture || gesture.id!==e.pointerId) return;
    const {item,x,dragging,wasOpen}=gesture;
    gesture=null;
    if (!dragging) return;
    item.classList.remove("dragging");
    const dx=e.clientX-x;
    reveal(item,e.type==="pointercancel" ? wasOpen : wasOpen ? dx<30 : dx < -30);
    suppressClick=true;
  }
  view.addEventListener("pointerup",end);
  view.addEventListener("pointercancel",end);
  view.addEventListener("click",e=>{
    if (suppressClick) {e.preventDefault();e.stopImmediatePropagation();suppressClick=false;}
    else if (e.target.closest(".revealed .likes-open")) {e.stopImmediatePropagation();reveal(e.target.closest(".likes-item"),false);}
  },true);
  function leave() {
    remember();
    dismissUndo();
    detail=null;
    rows=[];
    best={};
    drives.reset();
  }
  return {mount, syncRoutes, resetRoutes, leave,
    get photo(){return position().photo||0;},
    set photo(index){position().photo=index;},
    get exiting(){return browserSwipe?.exiting;}
  };
};
