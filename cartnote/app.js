import {systems,norm,lookup,barcodeMatch,relatedEditions,productCodeMatch,productURL,searchURL} from "./market.js";
import {catalogue,decodeTitle,suggest,textMatches,readText} from "./recognition.js";
import {inspectArt} from "./artwork.js";
const $=id=>document.getElementById(id);
const make=(tag,text,cls)=>{const el=document.createElement(tag);el.textContent=text;if(cls)el.className=cls;return el;};
function link(label,href){const a=make("a",label);a.href=href;a.target="_blank";a.rel="noreferrer";return a;}
function get(key,otherwise){try{return JSON.parse(localStorage.getItem("cartnote."+key))??otherwise;}catch{return otherwise;}}
function put(key,value){try{localStorage.setItem("cartnote."+key,JSON.stringify(value));}catch{$("status").textContent="Device storage is full. This session is still available.";}}
let saved=get("history",[]), active=null, photo="", generation=0, searchRevision=0;
if(!Array.isArray(saved))saved=[];
const status=text=>{$("status").textContent=text;};
const current=n=>n===generation;
const day=stamp=>new Intl.DateTimeFormat("en-GB",{day:"numeric",month:"short",year:"numeric"}).format(new Date(stamp));
const money=(n,c)=>new Intl.NumberFormat("en-GB",{style:"currency",currency:c,currencyDisplay:c==="USD"?"code":"symbol",maximumFractionDigits:c==="JPY"?0:2}).format(n);
function storeRecord(){if(!active)return;saved=[active,...saved.filter(x=>x.id!==active.id)].slice(0,60);put("history",saved);}
function setPhoto(src){$("preview").hidden=!src;$("hero").hidden=!!src;if(src)$("preview").src=src;else $("preview").removeAttribute("src");}
function option(parent,title,subtitle,fn){
  const b=make("button",title,"option");b.type="button";if(subtitle)b.append(make("small",subtitle));b.onclick=fn;parent.append(b);return b;
}
const prioritySystems=["famicom","super-famicom","jp-nintendo-64","jp-gameboy","famicom-disk-system"];
const systemName=key=>key==="famicom"?"Famicom (Japanese NES)":key==="super-famicom"?"Super Famicom (Japanese SNES)":systems[key];
function addSystemOptions(select,allLabel){
  select.add(new Option(allLabel,""));
  for(const [label,keys] of [["Priority consoles",prioritySystems],["Other consoles",Object.keys(systems).filter(key=>!prioritySystems.includes(key))]]){
    const group=document.createElement("optgroup");group.label=label;
    for(const key of keys)group.append(new Option(systemName(key),key));
    select.append(group);
  }
}
const scanPlatform=$("scanPlatform"),systemOptions=$("platform");
addSystemOptions(scanPlatform,"Any Japanese console");addSystemOptions(systemOptions,"All Japanese consoles");
const storedSystem=get("scanSystem","");scanPlatform.value=Object.hasOwn(systems,storedSystem)?storedSystem:"";
scanPlatform.onchange=()=>put("scanSystem",scanPlatform.value);
function openSearch(edit=false){
  $("query").value=edit && active ? active.title : "";
  systemOptions.value=edit && active ? active.system||"" : scanPlatform.value;
  $("suggestions").replaceChildren();$("search").showModal();$("query").focus();
}
async function hints(){
  const q=$("query").value.trim(), rev=++searchRevision;$("suggestions").replaceChildren();
  if(q.length<2 || q.includes("://"))return;
  try{
    const {titles}=await catalogue();if(rev!==searchRevision)return;
    for(const g of suggest(q,systemOptions.value,titles).slice(0,4))
      option($("suggestions"),g.title,[systems[g.system],g.jp].filter(Boolean).join(" · "),()=>{
        $("search").close();begin(g,"Selected title",{keepPhoto:editSearch});
      });
  }catch{}
}
let editSearch=false;
$("manual").onclick=()=>{editSearch=false;openSearch();};
$("edit").onclick=()=>{editSearch=true;openSearch(true);};
$("query").oninput=systemOptions.onchange=hints;
$("searchForm").onsubmit=async e=>{
  e.preventDefault();const q=$("query").value.trim(), system=systemOptions.value;if(!q)return;
  let g={title:q,system};const url=productURL(q);
  if(/^\d{8,14}$/.test(q)){
    const revision=++searchRevision;$("suggestions").textContent="Checking barcode…";
    try{const m=await barcodeMatch(q);if(revision!==searchRevision || !$("search").open)return;
      if(m && (!system || system===m.system)){$("search").close();begin({...m,code:q,verified:m},"Matched printed barcode",{keepPhoto:editSearch});return;}
      $("suggestions").textContent="No verified Japanese release for that barcode. Try its title.";
    }catch{$("suggestions").textContent="Barcode lookup unavailable. Try the title.";}
    return;
  }
  if(/^https?:/i.test(q) && !url){$("query").setCustomValidity("Use a Japanese PriceCharting game URL.");$("query").reportValidity();$("query").setCustomValidity("");return;}
  if(url){if(system && system!==url.system){systemOptions.setCustomValidity("Choose the console from this URL.");systemOptions.reportValidity();systemOptions.setCustomValidity("");return;}
    g={...url,title:decodeURIComponent(new URL(url.url).pathname.split("/").pop()).replaceAll("-"," ")};}
  else {
    try{const {titles}=await catalogue();const exact=suggest(q,system,titles).filter(x=>[x.jp,x.title].some(n=>norm(n)===norm(q)));
      if(exact.length && exact.every(x=>norm(x.title)===norm(exact[0].title)))
        g={...exact[0],system:system||"",aliases:[q]};}catch{}
  }
  $("search").close();begin(g,"Entered title",{keepPhoto:editSearch});
};
const validRate=n=>Number.isFinite(n) && n>0;
function pairedPrice(usd,fx,high=usd){
  const span=formatter=>usd===high?formatter(usd):formatter(usd)+"–"+formatter(high);
  if(!validRate(fx?.rates?.GBP))return span(n=>money(n,"USD"));
  const pounds=span(n=>money(n*fx.rates.GBP,"GBP"));
  if(!validRate(fx.rates.THB))return "≈ "+pounds;
  const fmt=new Intl.NumberFormat("en-GB",{maximumFractionDigits:0});
  return "≈ "+pounds+" ("+span(n=>"฿"+fmt.format(n*fx.rates.THB))+")";
}
let fxTask,fxAttempt=0;
function rates(){
  if(!fxTask || Date.now()-fxAttempt>60000)fxTask=(async()=>{
    fxAttempt=Date.now();
    const last=get("rates",null);if(validRate(last?.rates?.THB) && validRate(last?.rates?.GBP) && Date.now()-last.checked<86400000)return last;
    try{
      const res=await fetch("https://api.frankfurter.dev/v1/latest?base=USD&symbols=GBP,THB",{signal:AbortSignal.timeout(14000)});
      if(!res.ok)throw Error();const d=await res.json();
      if(!(validRate(d.rates?.THB) && validRate(d.rates?.GBP)))throw Error();const fx={...d,checked:Date.now()};put("rates",fx);return fx;
    }catch{return last;}
  })();
  return fxTask;
}
function showPrice(){
  const g=active,m=g?.match,price=$("price"),note=$("priceNote"),links=$("priceLinks");links.replaceChildren();
  if(!g)return;
  if(!m && g.editions?.length){
    const values=g.editions.map(e=>e.value),low=Math.min(...values),high=Math.max(...values);
    price.textContent=pairedPrice(low,get("rates",null),high);
    const detail="Boxed guide range for "+g.editions.length+" possible Japanese editions. A barcode or spine photo may narrow it.";
    note.textContent=detail;
    rates().then(fx=>{if(active===g){
      price.textContent=pairedPrice(low,fx,high);
      note.textContent=detail+(fx?.date?" FX "+fx.date+".":" Exchange rates unavailable.");
    }});
    for(const e of g.editions)links.append(link(e.title+" ↗",e.url));
  }else if(!m){price.textContent=g.pending?"Checking guide…":"Price unavailable";note.textContent=g.message||"Looking for this release in the Japanese catalogue.";}
  else{
    price.textContent=m.value ? money(m.value,"USD") : "No boxed price listed";
    const condition="International guide for the game, original box and manual.";
    const base=m.title+" · "+systems[m.system]+" · "+(g.cached?"Saved quote from ":"")+day(g.checked);
    note.textContent=base+". "+condition;
    if(m.value)rates().then(fx=>{
      if(active!==g)return;
      price.textContent=pairedPrice(m.value,fx);
      const conversion=validRate(fx?.rates?.GBP)?" FX "+fx.date+".":" Sterling conversion unavailable.";
      const baht=validRate(fx?.rates?.GBP) && !validRate(fx.rates.THB)?" Baht conversion unavailable.":"";
      note.textContent=money(m.value,"USD")+" · "+base+". "+condition+conversion+baht;
    });
  }
  const target=m?.url || (g.url && productURL(g.url)?.url) || searchURL(g.title,g.system);
  links.append(link(m?"View PriceCharting guide ↗":"Search PriceCharting ↗",target));
  if(!g.pending){
    const terms={"famicom":"ファミコン","super-famicom":"スーパーファミコン","jp-gameboy":"ゲームボーイ","jp-gameboy-color":"ゲームボーイカラー","jp-gameboy-advance":"ゲームボーイアドバンス"};
    const local=new URL("https://auctions.yahoo.co.jp/closedsearch/closedsearch");
    local.searchParams.set("p",[g.jp||g.title,terms[g.system]||systems[g.system],"箱 説明書"].filter(Boolean).join(" "));
    links.append(link("Japan sold listings ↗",local.href));
    const b=make("button",m?"Refresh":"Retry","quiet");b.onclick=()=>begin({...g,url:m?.url||g.url},""+g.basis,{keepPhoto:true});links.append(b);}
}
async function wiki(g,rev){
  const lang=/[ぁ-ヿ一-龯]/.test(g.title)?"ja":"en";
  const wikipedia=async(language,params)=>{
    const u=new URL("https://"+language+".wikipedia.org/w/api.php");
    u.search=new URLSearchParams({action:"query",format:"json",formatversion:"2",origin:"*",redirects:"1",...params});
    const r=await fetch(u,{signal:AbortSignal.timeout(7000)});if(!r.ok)throw Error();return (await r.json()).query?.pages?.[0];
  };
  try{
    let title=g.wiki || g.title;
    if(!g.wiki && lang==="ja"){
      const jp=await wikipedia("ja",{titles:title,prop:"langlinks",lllang:"en"});title=jp?.langlinks?.[0]?.title;if(!title)return;
    }
    for(const name of [...new Set([title,title+" (video game)",...(g.aliases||[]).filter(x=>x!==title)])]){
      const p=await wikipedia("en",{titles:name,prop:"extracts|pageprops|info",inprop:"url",exintro:"1",explaintext:"1",exsentences:"2"});
      if(!p?.extract || Object.hasOwn(p.pageprops||{},"disambiguation") || !/\b(video game|platform game|role-playing game|puzzle game|arcade game|action game|platformer|shooter game|racing game|Game Boy|Famicom)\b/i.test(p.extract) || /\b(video game (series|franchise)|series of .*games)\b/i.test(p.extract.slice(0,180)))continue;
      if(current(rev)){g.description=p.extract;g.article=p.fullurl;renderStory();storeRecord();}return;
    }
  }catch{}
}
function renderStory(){
  const el=$("historyText");el.replaceChildren();const g=active;if(!g)return;
  el.append(make("h3","About the game"));
  const m=g.match, facts=m && [m.genre,m.developer && "Developed by "+m.developer,m.publisher && "Published by "+m.publisher,m.released && "Japanese release "+m.released].filter(Boolean).join(" · ");
  el.append(make("p",g.description||facts||"No short history found for this title."));
  if(g.article)el.append(link("Wikipedia ↗",g.article));
  else if(g.description)el.append(make("small","Scanner summary"));
  else if(facts)el.append(link("PriceCharting release details ↗",m.url));
  else el.append(link("Look up game history ↗","https://en.wikipedia.org/w/index.php?search="+encodeURIComponent(g.title+" video game")));
}
function draw(){
  document.querySelector(".quote").hidden=false;
  const g=active;$("result").hidden=!g;if(!g)return;
  $("basis").textContent=g.basis;$("name").textContent=g.displayTitle||g.title;
  $("subtitle").textContent=[g.displayTitle && norm(g.displayTitle)!==norm(g.title) && g.title,g.jp && g.jp!==g.title && g.jp,systems[g.system]||"Console unconfirmed",g.code].filter(Boolean).join(" · ");
  showPrice();renderStory();
}
async function begin(info,basis,{keepPhoto=false}={}){
  const rev=++generation,previous=keepPhoto?active:null;
  if(!keepPhoto){scannerNote();photo="";setPhoto("");}
  const g={id:previous?.id||crypto.randomUUID(),at:previous?.at||Date.now(),thumb:photo||previous?.thumb||"",title:info.title,
    jp:info.jp||"",system:info.system||"",wiki:info.wiki,aliases:info.aliases||[],searchTerms:info.searchTerms||[],code:info.code,description:info.description||"",
    article:info.article,url:info.url,displayTitle:info.displayTitle,basis,pending:true};
  if(/[ぁ-ヿ一-龯]/.test(g.title) && !/[a-z]/i.test(g.title)){
    const latin=g.aliases.find(a=>/[a-z]/i.test(a) && !/[ぁ-ヿ一-龯]/.test(a));
    if(latin){g.jp=g.jp||g.title;g.title=latin;}
  }
  if(!g.url && /[ぁ-ヿ一-龯]/.test(g.title) && !/[a-z]/i.test(g.title)){
    try {
      const u=new URL("https://ja.wikipedia.org/w/api.php");u.search=new URLSearchParams({action:"query",format:"json",formatversion:"2",origin:"*",redirects:"1",titles:g.title,prop:"langlinks",lllang:"en"});
      const r=await fetch(u,{signal:AbortSignal.timeout(4000)});
      const alias=(await r.json()).query?.pages?.[0]?.langlinks?.[0]?.title;
      if(alias){g.wiki=alias;g.jp=g.jp||g.title;g.title=alias.replace(/ \([^)]*\)$/,"");g.aliases=[g.jp];}
    }catch{}
    if(!current(rev))return;
  }
  const old=saved.find(x=>x.match?.value && (!g.code || norm(x.code)===norm(g.code)) && (g.url===x.match.url || (g.system && g.system===x.system && norm(g.title)===norm(x.title))));
  active=g;status("");draw();storeRecord();
  if(!g.url && g.system){
    try{const {known}=await catalogue();if(!current(rev))return;const edition=known(g.system,g.title);
      if(edition){g.url=edition.url;g.wiki=edition.wiki;g.jp=edition.jp;}}catch{}
  }
  const story=g.description?Promise.resolve():wiki(g,rev);
  try{
    const {match,items}=info.verified ? {match:info.verified,items:[]} : await lookup(g);if(!current(rev))return;
    if(match){g.match=match;g.checked=Date.now();g.system=match.system;
      if(g.url || !/[a-z]/i.test(g.title))g.title=match.title;
    }
    else {g.editions=relatedEditions(g,items);g.message=items.length?"The guide could not distinguish the Japanese edition. Try a photo of the barcode or the product code on the spine.":"No matching Japanese boxed price found. Try a photo of the barcode or spine.";}
  }catch(e){if(!current(rev))return;g.lookupFailed=true;g.message=e.name==="TimeoutError"?"Price lookup timed out. Retry or open the guide.":e.message;}
  if(!current(rev))return;
  if(!g.match && g.lookupFailed && old){g.match=old.match;g.checked=old.checked;g.cached=true;}
  g.pending=false;draw();storeRecord();
  await story;
  if(!current(rev) || g.description || !g.match || g.match.genre || g.match.released)return;
  try{
    const {match:detail}=await lookup({url:g.match.url});
    if(current(rev) && detail){
      for(const field of ["genre","developer","publisher","released"])g.match[field]=detail[field];
      renderStory();storeRecord();
    }
  }catch{}
}
function imageCanvas(image,max){
  const w=image.naturalWidth||image.width,h=image.naturalHeight||image.height,k=Math.min(1,max/Math.max(w,h)),c=document.createElement("canvas");
  c.width=Math.max(1,Math.round(w*k));c.height=Math.max(1,Math.round(h*k));c.getContext("2d").drawImage(image,0,0,c.width,c.height);return c;
}
function scanner(){
  try{const c=JSON.parse(localStorage.getItem("sleevenote.connection"));const u=new URL(c.url);
    if(u.origin===c.url && u.protocol==="https:" && u.hostname.endsWith(".workers.dev") && !u.port && typeof c.token==="string" && c.token.length>=24)return c;
  }catch{}return null;
}
async function cloudScan(canvas,config,system){
  const fd=new FormData();fd.append("photo",await new Promise(resolve=>canvas.toBlob(resolve,"image/jpeg",.78)),"box.jpg");
  if(system)fd.append("system",system);
  const r=await fetch(config.url+"/game-scan/terra",{method:"POST",body:fd,credentials:"omit",redirect:"error",referrerPolicy:"no-referrer",
    headers:{Authorization:"Bearer "+config.token},signal:AbortSignal.timeout(95000)});
  if(r.status===404)throw Error("Update your Sleevenote Worker to enable GPT-6.1 Terra for game scans.");
  if(r.status===401 || r.status===403)throw Error("Check your scanner connection in Sleevenote Settings.");
  if(!r.ok)throw Error("The AI scanner is unavailable.");
  const d=await r.json();
  if(!["likely","uncertain"].includes(d.identification) || !(d.title||d.jp))return null;
  return {title:d.title||d.jp,jp:d.jp,aliases:[d.romanised,d.international].filter(Boolean),system:system||(Object.hasOwn(systems,d.system)?d.system:""),
    displayTitle:/[a-z]/i.test(d.international||"")?d.international:"",description:d.summary,code:d.code,certain:d.identification==="likely" && d.region==="Japan",region:d.region};
}
function scannerNote(text=""){
  $("scannerNote").textContent=text;$("scannerNote").hidden=!text;
}
function unreadable(note){
  active=null;$("result").hidden=false;$("basis").textContent="Photo identification";$("name").textContent="Title unclear";
  $("subtitle").textContent=note;document.querySelector(".quote").hidden=true;$("historyText").replaceChildren();
}
function sameGame(a,b){
  const names=[a.title,a.jp,...(a.aliases||[])].filter(Boolean).map(norm);
  return (!a.system || !b.system || a.system===b.system) && [b.title,b.jp,...(b.aliases||[])].some(n=>n && names.includes(norm(n)));
}
async function scan(file){
  const rev=++generation,fixedSystem=scanPlatform.value;scannerNote();active=null;photo="";setPhoto("");$("result").hidden=true;status("Reading photo…");
  let canvas,aiGuess;
  try {
    const u=URL.createObjectURL(file),img=new Image();
    try{img.src=u;await img.decode();canvas=imageCanvas(img,1450);}finally{URL.revokeObjectURL(u);}
    if(!current(rev))return;photo=imageCanvas(canvas,170).toDataURL("image/jpeg",.68);setPhoto(canvas.toDataURL("image/jpeg",.76));
    if(get("useAI",true)){
      const connection=scanner();
      let reason="Connect the AI scanner in Sleevenote Settings.";
      if(connection){
        status("Identifying the game with GPT-6.1 Terra…");
        let game;
        try{
          game=await cloudScan(imageCanvas(canvas,1050),connection,fixedSystem);
          reason="AI could not identify this game.";
        }catch(error){
          reason=error.name==="TimeoutError"?"The AI scan timed out.":
            error instanceof TypeError?"Couldn’t reach the AI scanner.":error.message;
        }
        if(!current(rev))return;
        if(game){aiGuess=game;reason="";}
        if(game?.region==="Other"){game.code="";scannerNote("The guide is for the Japanese counterpart of the game in the photo.");}
      }
      if(reason)scannerNote(reason+" Using on-device recognition for this photo.");
    }
    if("BarcodeDetector" in window){
      status("Checking for a printed barcode…");
      try{
        const codes=await new BarcodeDetector({formats:["ean_13","ean_8","upc_a"]}).detect(canvas);
        if(codes.length===1){const code=codes[0].rawValue;const match=await barcodeMatch(code);
          if(!current(rev))return;
          if(match && (!fixedSystem || match.system===fixedSystem)){begin({...match,code,verified:match},"Matched printed barcode",{keepPhoto:true});return;}}
      }catch{}
    }
    if(!current(rev))return;
    status("Comparing Japanese box artwork…");
    const {covers,titles,known}=await catalogue();if(!current(rev))return;
    const eligibleCovers=fixedSystem?covers.filter(g=>g.system===fixedSystem):covers;
    const modelCandidates=aiGuess?eligibleCovers.filter(g=>sameGame(aiGuess,g)):[];
    const {coarse:art,detail}=await inspectArt(canvas,eligibleCovers,modelCandidates,fixedSystem);
    if(!current(rev))return;
    const enrich=a=>{
      const edition=known(a.system,a.title);
      if(edition)return {title:edition.title,system:a.system,jp:edition.jp,wiki:edition.wiki,url:edition.url,displayTitle:edition.displayTitle,aliases:[edition.alias]};
      const full=titles.find(t=>t[0]===a.system && norm(t[1])===norm(a.title));
      const base=a.title.split(" - ")[0];
      return {...(full?decodeTitle(full):{}),...a,searchTerms:base!==a.title?[base]:[]};};
    if(detail && aiGuess?.region!=="Other"){
      const artwork=enrich(detail),agree=aiGuess && sameGame(aiGuess,artwork);
      const match=agree?{...aiGuess,...artwork,displayTitle:artwork.displayTitle||aiGuess.displayTitle,aliases:[...new Set([...(aiGuess.aliases||[]),...(artwork.aliases||[])])]}:artwork;
      begin(match,agree?"Likely match · AI and cover artwork":"Matched box artwork",{keepPhoto:true});return;
    }
    if(aiGuess){
      const corroborated=art.slice(0,1).filter(a=>a.score<23 && art[1]?.score>a.score*1.15+2 && sameGame(aiGuess,enrich(a)));
      const row=titles.filter(r=>(!fixedSystem || r[0]===fixedSystem) && sameGame(aiGuess,decodeTitle(r)));
      const platforms=new Set(row.map(r=>r[0]));
      const inferred=corroborated[0]?.system || (platforms.size===1?row[0][0]:"");
      aiGuess.system=aiGuess.system||inferred;
      const name=row.find(r=>r[0]===aiGuess.system);
      if(name && !/[a-z]/i.test(aiGuess.title)){aiGuess.jp=aiGuess.jp||aiGuess.title;aiGuess.title=name[1];}
      const evidence=corroborated.length?"Likely match · AI and cover artwork":"Identified by AI";
      if(corroborated.length || (aiGuess.certain && aiGuess.system)){
        begin(aiGuess,aiGuess.region==="Other"?"Likely Japanese counterpart":evidence,{keepPhoto:true});return;
      }
    }
    status("Reading Japanese and English lettering…");let words="";
    try{words=await readText(canvas,p=>{if(current(rev))status("Reading box lettering · "+p+"%");});}catch{}
    if(!current(rev))return;
    const compact=words.normalize("NFKC").replace(/\s+/g,"");
    const printedConsole=/super\s*famicom|スーパーファミコン|SHVC-/i.test(compact)?"super-famicom":/GAME\s*BOY\s*COLOR|ゲームボーイカラー/i.test(compact)?"jp-gameboy-color":/GAME\s*BOY\s*ADVANCE|ゲームボーイアドバンス/i.test(compact)?"jp-gameboy-advance":/GAME\s*BOY|ゲームボーイ|DMG-/i.test(compact)?"jp-gameboy":/family\s*computer|ファミリーコンピュータ|HVC-/i.test(compact)?"famicom":"";
    const consoleHint=fixedSystem||printedConsole;
    const code=words.normalize("NFKC").match(/\b(?:SHVC|HVC|DMG|CGB|AGB|NUS|SHL|SLPS|SLPM)[-‐‑–]\s*[A-Z0-9]{2,6}\b/i)?.[0]?.replace(/[-‐‑–]\s*/,"-");
    if(code){
      status("Checking the printed product code…");
      const match=await productCodeMatch(code,consoleHint).catch(()=>null);
      if(!current(rev))return;
      if(match){begin({...match,code,verified:match},"Matched printed product code",{keepPhoto:true});return;}
    }
    const games=textMatches(words,titles,consoleHint);
    const plausibleArt=art.filter(a=>a.score<29 && (!consoleHint || a.system===consoleHint));
    const agreement=games.find(g=>plausibleArt.some(a=>sameGame(g,enrich(a))));
    if(agreement){begin(agreement,"Likely match · lettering and cover artwork",{keepPhoto:true});return;}
    if(aiGuess && games.some(g=>sameGame(aiGuess,g))){
      begin(aiGuess,aiGuess.region==="Other"?"Likely Japanese counterpart":"Likely match · AI and printed title",{keepPhoto:true});return;
    }
    if(games.length){
      const bestText={...games[0]};
      const tied=games.filter(g=>g.score===bestText.score);
      if(!consoleHint && tied.some(g=>g.system!==bestText.system))bestText.system="";
      begin(bestText,"Best guess from printed title",{keepPhoto:true});return;
    }
    status("");unreadable("Take a closer photo of the box front, spine or barcode. One game per photo works best.");
  }catch{if(current(rev)){if(aiGuess?.certain && aiGuess.system){begin(aiGuess,"Identified by AI",{keepPhoto:true});return;}status("");unreadable("Try another photo of the box front, spine or barcode.");}}
}
$("take").onclick=()=>$("camera").click();$("choose").onclick=()=>$("file").click();
for(const id of ["file","camera"])$(id).onchange=e=>{const f=e.target.files[0];e.target.value="";if(f)void scan(f);};
$("historyBtn").onclick=()=>{
  const el=$("saved");el.replaceChildren();if(!saved.length)el.append(make("p","Your scanned games will appear here."));
  const entries=saved.map(g=>{
    const values=g.match?.value?[g.match.value]:(g.editions||[]).map(e=>e.value);
    const line=fx=>[systems[g.system],values.length?pairedPrice(Math.min(...values),fx,Math.max(...values)):"",day(g.at)].filter(Boolean).join(" · ");
    const button=option(el,g.displayTitle||g.title,line(get("rates",null)),()=>{
      ++generation;scannerNote();active={...g,pending:false};if(g.pending)active.message="Lookup interrupted. Tap Retry to finish.";photo=g.thumb;setPhoto(photo);
      status("");draw();$("history").close();
      if(g.choices?.length && !g.match)begin(g,g.basis,{keepPhoto:true});
    });
    return {button,line};
  });
  if(entries.length)rates().then(fx=>entries.forEach(({button,line})=>{button.querySelector("small").textContent=line(fx);}));
  $("history").showModal();
};

$("settingsBtn").onclick=()=>{$("useAI").checked=get("useAI",true);$("settingsStatus").textContent="";$("settings").showModal();};
$("useAI").onchange=()=>{
  put("useAI",$("useAI").checked);
  $("settingsStatus").textContent=$("useAI").checked && !scanner()?"Set up the scanner in Sleevenote Settings on this browser.":"";
};
$("clear").onclick=()=>{if(confirm("Delete all Kart Klub scan history from this device?")){++generation;scannerNote();saved=[];active=null;photo="";setPhoto("");put("history",[]);$("result").hidden=true;status("Fill the frame with one game box.");$("settingsStatus").textContent="Scan history cleared.";}};
document.querySelectorAll(".close").forEach(b=>b.onclick=()=>b.closest("dialog").close());

if("serviceWorker" in navigator)navigator.serviceWorker.register("./sw.js").catch(()=>{});

void rates();
