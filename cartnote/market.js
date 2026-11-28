// Only catalogues dedicated to Japanese releases can supply the boxed guide.
export const systems = {
  "famicom":"Famicom", "super-famicom":"Super Famicom", "jp-gameboy":"Game Boy",
  "jp-gameboy-color":"Game Boy Color", "jp-gameboy-advance":"Game Boy Advance",
  "famicom-disk-system":"Famicom Disk System", "jp-nintendo-64":"Nintendo 64",
  "jp-pc-engine":"PC Engine", "jp-pc-engine-cd":"PC Engine CD", "jp-virtual-boy":"Virtual Boy", "jp-gamecube":"GameCube", "jp-nintendo-ds":"Nintendo DS", "jp-nintendo-3ds":"Nintendo 3DS",
  "jp-sega-mega-drive":"Mega Drive", "jp-sega-game-gear":"Game Gear",
  "jp-sega-mark-iii":"Sega Mark III", "jp-sega-mega-cd":"Mega CD", "jp-sega-saturn":"Saturn",
  "jp-sega-dreamcast":"Dreamcast", "jp-playstation":"PlayStation", "jp-playstation-2":"PlayStation 2",
  "jp-playstation-3":"PlayStation 3", "jp-psp":"PSP", "jp-playstation-vita":"PlayStation Vita",
  "jp-wii":"Wii", "jp-wii-u":"Wii U", "jp-nintendo-switch":"Nintendo Switch"
};
export const norm = s => (s || "").normalize("NFKD").replace(/[\u0300-\u036f]/g,"").normalize("NFKC").toLowerCase().replace(/[^\p{L}\p{N}]/gu,"");
export function productURL(value) {
  try {
    const u = new URL(value), parts = u.pathname.split("/");
    if (u.protocol==="https:" && ["www.pricecharting.com","pricecharting.com"].includes(u.hostname) &&
        !u.port && !u.username && !u.password && parts.length===4 && parts[1]==="game" && Object.hasOwn(systems,parts[2]) && /^[\w%+'-]+$/i.test(parts[3]))
      return {url:"https://www.pricecharting.com"+u.pathname, system:parts[2]};
  } catch {}
  return null;
}
export function searchURL(query,system) {
  const u=new URL("https://www.pricecharting.com/search-products");
  const consoleName=system ? (system.startsWith("jp-") ? system.replace(/^jp-/,"JP ").replaceAll("-"," ") : systems[system]) : "";
  u.search=new URLSearchParams({q:[query,consoleName].filter(Boolean).join(" "),type:"prices"}); return u.href;
}
const usd = cell => {
  const m = cell?.trim().match(/^\$([\d,]+\.\d{2})(?:\s|$)/);
  const value=m && Number(m[1].replaceAll(",","")); return value>0 ? value : null;
};
const standalonePackaging=title=>/\b(?:box only|manual only|box and manual only|empty box|reproduction box)\b/i.test(title);
const cells = line => line.trim().slice(1,-1).split("|").map(x=>x.trim());
export function parseGuide(text,expectedSystem="") {
  const lines=text.split(/\r?\n/), matches=[];
  const heading=lines.find(l=>l.startsWith("# ") && l.includes("](https://www.pricecharting.com/console/"));
  for (let i=0;i<lines.length;i++) {
    if (!lines[i].startsWith("|") || !lines[i].includes("Loose Price")) continue;
    const labels=cells(lines[i]), cib=labels.findIndex(s=>/^(CIB|Complete) Price$/.test(s));
    if (cib<0 || !/^\|[\s:|\-]+\|$/.test(lines[i+1] || "")) continue;
    const title=labels.indexOf("Title");
    if (title!==-1) {
      for(let j=i+2;j<lines.length && lines[j].startsWith("|");j++){
        const row=cells(lines[j]), item=row[title]?.match(/\[([^\]]+(?:\][^\]]*)?)\]\((https:\/\/www\.pricecharting\.com\/game\/[^\s)]+)(?:\s+"\d+")?\)/);
        if (!item) continue;
        const product=productURL(item[2]);
        if(product && !standalonePackaging(item[1]) && (!expectedSystem || product.system===expectedSystem) && !matches.some(x=>x.url===product.url))
          matches.push({...product,title:item[1].replaceAll("\\",""),value:usd(row[cib])});
      }
      return matches;
    }
    if (!heading) continue;
    const h=heading.match(/^# (.+?) \[[^\]]+\]\(https:\/\/www\.pricecharting\.com\/console\/([^/)]+)\)/);
    const source=text.match(/^URL Source: (https:\/\/\S+)/m)?.[1];
    const product=productURL(lines[i].match(/\((https:\/\/www\.pricecharting\.com\/game\/[^\s)#]+)#full-prices\)/)?.[1]) || productURL(source);
    if(!product || !h || standalonePackaging(h[1]) || h[2]!==product.system || (expectedSystem && product.system!==expectedSystem)) return [];
    const fact = label => {
      const raw=lines.find(l=>l.startsWith(label+":"))?.slice(label.length+1).trim();
      return raw && raw.length<140 && !/^(none|n\/a|unknown|not applicable)$/i.test(raw) ? raw : "";
    };
    return [{...product,title:h[1],value:usd(cells(lines[i+2]||"")[cib]),ean:fact("EAN / GTIN"),upc:fact("UPC"),
      code:fact("Model Number"),genre:fact("Genre"),released:fact("Release Date"),publisher:fact("Publisher"),developer:fact("Developer")}];
  }
  return matches;
}
async function readGuide(url,system) {
  const res=await fetch("https://r.jina.ai/"+url,{signal:AbortSignal.timeout(22000),credentials:"omit",referrerPolicy:"no-referrer"});
  if(!res.ok) throw Error(res.status===429 ? "The price reader is busy. Try again shortly." : "The price guide could not be reached.");
  const body=await res.text();
  if(!body.includes("PriceCharting") && !body.includes("pricecharting.com/console/")) throw Error("The price reader did not return a guide.");
  return parseGuide(body,system);
}
export async function barcodeMatch(code) {
  if(!/^\d{8,14}$/.test(code))return null;
  const same=value=>value && value.replace(/[^0-9]/g,"").replace(/^0+/,"")===code.replace(/^0+/,"");
  const items=await readGuide(searchURL(code,""),"");
  for(const item of items.slice(0,3)){
    const detail=item.ean || item.upc ? item : (await readGuide(item.url,item.system)).find(x=>x.url===item.url);
    if(detail && (same(detail.ean)||same(detail.upc)))return detail;
  }
  return null;
}
// Use the complete title for matching. Keep numerals and edition words so that
// a sequel, port or collector's edition cannot win on the franchise name alone.
const canonicalTitle = value => norm(value.normalize("NFKC").toLowerCase()
  .replace(/\b(?:ii|iii|iv|v|vi|vii|viii|ix)\b/g, r=>({ii:2,iii:3,iv:4,v:5,vi:6,vii:7,viii:8,ix:9})[r])
  .replace(/^(?:the|a|an)\s+|,\s*the$/g,""));
function candidatesFor(names,rows){
  const variant=/\b(limited|collector'?s?|special edition|anniversary|reprint|best collection|player'?s choice|deluxe)\b|[【［\[]|限定|廉価|復刻/i;
  const primary=names[0];
  const identifiers=new Set((variant.test(primary)?[primary]:names).map(canonicalTitle));
  return rows.filter(row=>identifiers.has(canonicalTitle(row.title)));
}
const codeMatches=(row,code)=>row?.code && norm(row.code)===norm(code);
export async function productCodeMatch(code,system){
  const rows=await readGuide(searchURL(code,system),system);
  for(const row of rows.slice(0,3)){
    const detail=row.code?row:(await readGuide(row.url,row.system)).find(x=>x.url===row.url);
    if(codeMatches(detail,code))return detail;
  }
  return null;
}
export function relatedEditions(game,rows){
  if(!game.system || game.code)return [];
  const names=[game.title,...(game.aliases||[]),game.jp].filter(Boolean);
  const stripEdition=title=>title.replace(/\s*\[(?=[^\]]*(?:edition|collection|reprint|print|label|version|variant|release))[^\]]+\]$/i,"");
  const related=rows.filter(row=>row.system===game.system && row.value>0 &&
    names.some(name=>canonicalTitle(name)===canonicalTitle(stripEdition(row.title))));
  return related.length>1?related:[];
}
async function chooseGuide(game,names,rows){
  let exact=candidatesFor(names,rows);
  if(game.code && rows.length && norm(game.code).length>=4){
    const code=norm(game.code);
    const shortlist=[...new Set([...exact,...rows])].slice(0,4);
    for(const row of shortlist){
      const detail=row.code?row:(await readGuide(row.url,row.system).catch(()=>[])).find(item=>item.url===row.url);
      if(codeMatches(detail,code))return detail;
      if(detail?.code)exact=exact.filter(x=>x.url!==row.url);
    }
  }
  return exact.length===1 ? exact[0] : null;
}
export async function lookup(game) {
  if(game.url){
    const p=productURL(game.url);
    if(!p) throw Error("Choose a Japanese PriceCharting game page.");
    const items=await readGuide(p.url,p.system);
    const match=items.find(x=>x.url===p.url);
    if(!game.code || !match?.code || codeMatches(match,game.code))return {match,items:[]};
    return {match:await productCodeMatch(game.code,game.system),items};
  }
  const names=[...new Set([game.title,...(game.aliases||[]),game.jp].filter(Boolean))];
  const found=new Map();
  const searches=[...new Set([...names,...(game.searchTerms||[])])];
  for(const name of searches.slice(0,5)){
    const rows=await readGuide(searchURL(name,game.system),game.system);
    for(const row of rows) found.set(row.url,row);
    const exact=candidatesFor(names,rows);
    if(game.system && exact.length===1 && !game.code)return {match:exact[0],items:[]};
    if(exact.length && game.system)break;
  }
  const rows=[...found.values()];
  return {match:await chooseGuide(game,names,rows),items:rows};
}
