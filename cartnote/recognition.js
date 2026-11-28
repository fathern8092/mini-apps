import {norm} from "./market.js";

function unpackSignature(encoded){
  const bytes=Uint8Array.from(atob(encoded),c=>c.charCodeAt(0));
  if(bytes.length===192)return bytes;
  const rgb=new Uint8Array(192);
  for(let i=0;i<bytes.length;i++){rgb[2*i]=(bytes[i]>>4)*17;rgb[2*i+1]=(bytes[i]&15)*17;}
  return rgb;
}
let data;
export function catalogue(){
  if(!data) data=Promise.all(["titles","covers","editions"].map(async name=>{
    const r=await fetch("./"+name+".json"); if(!r.ok) throw Error("Game index unavailable."); return r.json();
  })).then(([titles,covers,editions])=>{
    const known=(system,title)=>editions.find(e=>e.system===system && [e.title,e.alias].some(n=>norm(n)===norm(title)));
    const combined=[...covers,...editions.map(e=>[e.system,e.title,...e.art])];
    const distinctTitles=new Map();
    for(const row of titles)distinctTitles.set(row[0]+"|"+norm(row[1]),row);
    for(const [system,title] of covers){
      const key=system+"|"+norm(title);
      if(!distinctTitles.has(key))distinctTitles.set(key,[system,title,"",""]);
    }
    for(const e of editions)distinctTitles.set(e.system+"|"+norm(e.title),[e.system,e.title,e.jp,e.wiki]);
    titles=[...distinctTitles.values()];
    return {titles,known,covers:combined.map(([system,title,aspect,encoded])=>({
      system,title:known(system,title)?.title || title,aspect,pixels:unpackSignature(encoded)
    }))};
  }).catch(e=>{data=null;throw e;});
  return data;
}
export function decodeTitle(row){return {system:row[0],title:row[1],jp:row[2],wiki:row[3]};}
export function suggest(text,system,rows){
  const query=norm(text); if(query.length<2)return [];
  return rows.filter(r=>!system || system===r[0]).map(row=>{
    const ns=[row[1],row[2]].map(norm).filter(Boolean);
    const score=Math.max(...ns.map(n=>n===query ? 3 : n.startsWith(query) ? 2+query.length/n.length : n.includes(query) ? 1+query.length/n.length : 0));
    return {row,score};
  }).filter(x=>x.score).sort((a,b)=>b.score-a.score).slice(0,7).map(x=>decodeTitle(x.row));
}
// A contrasting shelf or tabletop lets us straighten the box before comparing its artwork.
function straightenBox(image){
  const scale=180/Math.max(image.width,image.height),thumb=document.createElement("canvas");
  const w=thumb.width=Math.max(1,Math.round(image.width*scale)),h=thumb.height=Math.max(1,Math.round(image.height*scale));
  const ctx=thumb.getContext("2d",{willReadFrequently:true});ctx.drawImage(image,0,0,w,h);
  const pix=ctx.getImageData(0,0,w,h).data,corner=(x,y)=>pix.slice((x+y*w)*4,(x+y*w)*4+3);
  if(w<16 || h<16)return null;
  const refs=[corner(2,2),corner(w-3,2),corner(2,h-3),corner(w-3,h-3)];
  if(refs.some(c=>c.some((v,i)=>Math.abs(v-refs[0][i])>38)))return null;
  const bg=[0,1,2].map(i=>refs.reduce((sum,c)=>sum+c[i],0)/4),points=[];
  for(let y=1;y<h-1;y+=2)for(let x=1;x<w-1;x+=2){
    const i=(y*w+x)*4;
    if(Math.max(...bg.map((v,k)=>Math.abs(pix[i+k]-v)))>36)points.push([x,y]);
  }
  if(points.length<w*h*.045)return null;
  let best=null;
  for(let angle=-24;angle<=24;angle+=2){
    const rad=angle*Math.PI/180,c=Math.cos(rad),s=Math.sin(rad);
    let left=Infinity,right=-Infinity,top=Infinity,bottom=-Infinity;
    for(const [x,y] of points){
      const u=c*x+s*y,v=-s*x+c*y;left=Math.min(left,u);right=Math.max(right,u);top=Math.min(top,v);bottom=Math.max(bottom,v);
    }
    const width=right-left+2,height=bottom-top+2,area=width*height;
    if(!best || area<best.area)best={left:left-1,top:top-1,width,height,area,c,s};
  }
  if(best.area>w*h*.96 || best.width<18 || best.height<18 || points.length*4/best.area<.4)return null;
  const out=document.createElement("canvas");out.width=Math.round(best.width);out.height=Math.round(best.height);
  const dst=out.getContext("2d");dst.setTransform(best.c,-best.s,best.s,best.c,-best.left,-best.top);dst.drawImage(thumb,0,0);
  return out;
}
function cropSamples(image){
  const canvas=document.createElement("canvas");canvas.width=canvas.height=8;
  const context=canvas.getContext("2d",{willReadFrequently:true}); context.imageSmoothingQuality="high";
  const w=image.width,h=image.height, result=[];
  for(const aspect of [...new Set([w/h,1,0.64,0.79,1.45,1.65])]){
    for(const fraction of [1,.83,.65]){
      const cw=Math.min(w,h*aspect)*fraction,ch=cw/aspect;
      for(const [x,y] of fraction===1 ? [[.5,.5]] : [[.5,.5],[.25,.35],[.75,.65],[.35,.75],[.65,.25]]){
        context.drawImage(image,(w-cw)*x,(h-ch)*y,cw,ch,0,0,8,8);
        const rgba=context.getImageData(0,0,8,8).data, p=new Uint8Array(192);
        for(let i=0;i<64;i++)p.set(rgba.subarray(i*4,i*4+3),i*3);
        let sum=0,squares=0;
        for(let i=0;i<192;i+=3){const light=(p[i]+p[i+1]*2+p[i+2])/4;sum+=light;squares+=light*light;}
        if(squares/64-(sum/64)**2>175)result.push({aspect,p});
      }
    }
  }
  return result;
}
export function visualMatches(image,covers){
  const samples=cropSamples(image),straight=straightenBox(image);
  if(straight)samples.push(...cropSamples(straight).slice(0,1));
  const ranked=covers.map(c=>{
    let score=Infinity;
    for(const {aspect,p} of samples){
      if(Math.abs(Math.log(c.aspect/aspect))>.24) continue;
      let r=0,g=0,b=0,abs=0;
      for(let i=0;i<192;i+=3){
        const dr=p[i]-c.pixels[i],dg=p[i+1]-c.pixels[i+1],db=p[i+2]-c.pixels[i+2];
        r+=dr;g+=dg;b+=db;abs+=Math.abs(dr)+Math.abs(dg)+Math.abs(db);
      }
      const d=(abs-.30*(Math.abs(r)+Math.abs(g)+Math.abs(b)))/192;
      score=Math.min(score,d);
    }
    return {title:c.title,system:c.system,score};
  }).sort((a,b)=>a.score-b.score);
  const unique=[];
  for(const candidate of ranked){
    if(!unique.some(r=>r.system===candidate.system && r.title===candidate.title))unique.push(candidate);
    if(unique.length===4)break;
  }
  return unique;
}
export function textMatches(text,rows,system){
  const value=norm(text), candidates=[];
  for(const row of rows) {
    if(system && system!==row[0])continue;
    const matched=[row[1],row[2]].map(norm).filter(n=>n.length>=3 && value.includes(n));
    if(matched.length)candidates.push({...decodeTitle(row),score:Math.max(...matched.map(s=>s.length))});
  }
  return candidates.sort((a,b)=>b.score-a.score).slice(0,5);
}
export async function readText(canvas,onProgress){
  if(!window.Tesseract){
    await new Promise((resolve,reject)=>{
      const tag=document.createElement("script");tag.src="https://cdn.jsdelivr.net/npm/tesseract.js@6.0.1/dist/tesseract.min.js";
      const timer=setTimeout(()=>reject(Error("Text reader unavailable.")),12000);
      tag.integrity="sha384-r1ru3tcf6FhnCFR4B7pIFG+BhFF9LlFtz/P1y4pblWn3AGs9y3lBx5SKLNf4+rED";tag.crossOrigin="anonymous";tag.onload=()=>{clearTimeout(timer);resolve();};tag.onerror=()=>{clearTimeout(timer);reject(Error("Text recognition could not load."));};document.head.append(tag);
    });
  }
  let worker,expired=false,timer;
  const task=async()=>{
    worker=await window.Tesseract.createWorker("jpn+eng",1,{
      workerPath:"https://cdn.jsdelivr.net/npm/tesseract.js@6.0.1/dist/worker.min.js",
      corePath:"https://cdn.jsdelivr.net/npm/tesseract.js-core@6.0.0",
      logger:m=>{if(!expired && m.status==="recognizing text")onProgress(Math.round(m.progress*100));}
    });
    if(expired){await worker.terminate();return "";}
    await worker.setParameters({tessedit_pageseg_mode:"11"});
    return (await worker.recognize(canvas)).data.text;
  };
  try{
    const timeout=new Promise((_,reject)=>{timer=setTimeout(()=>{expired=true;reject(Error("Text recognition timed out."));},45000);});
    return await Promise.race([task(),timeout]);
  }finally{clearTimeout(timer);if(worker)await worker.terminate();}
}
