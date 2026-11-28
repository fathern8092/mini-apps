// Match repeatable pieces of the illustration and check their layout on the box.
// Coordinates are relative to the long edge, so the same geometry works in any photo.
import {visualMatches} from "./recognition.js";

const pairs=[];
let seed=4271;
function offset(){
  seed=(Math.imul(seed,1664525)+1013904223)>>>0;
  return (seed>>>24)%19-9;
}
for(let i=0;i<128;i++)pairs.push([offset(),offset(),offset(),offset()]);

export function landmarks(image,reference=false){
  const points=[];
  for(const size of reference?[180,300]:[150,220,320,460,650]){
    const scale=size/Math.max(image.width,image.height);
    const canvas=document.createElement("canvas");
    const w=canvas.width=Math.max(1,Math.round(image.width*scale));
    const h=canvas.height=Math.max(1,Math.round(image.height*scale));
    if(Math.min(w,h)<30)continue;
    const ctx=canvas.getContext("2d",{willReadFrequently:true});ctx.imageSmoothingQuality="high";
    ctx.drawImage(image,0,0,w,h);
    const rgba=ctx.getImageData(0,0,w,h).data,gray=new Uint8Array(w*h),smooth=new Uint8Array(w*h);
    for(let i=0;i<gray.length;i++)gray[i]=(rgba[4*i]+2*rgba[4*i+1]+rgba[4*i+2])>>2;
    for(let i=w+1;i<gray.length-w-1;i++)smooth[i]=(4*gray[i]+gray[i-1]+gray[i+1]+gray[i-w]+gray[i+w])>>3;
    const corners=[];
    for(let y=14;y<h-14;y+=2)for(let x=14;x<w-14;x+=2){
      let xx=0,yy=0,xy=0;
      for(let dy=-2;dy<=2;dy+=2)for(let dx=-2;dx<=2;dx+=2){
        const i=(y+dy)*w+x+dx,gx=smooth[i+1]-smooth[i-1],gy=smooth[i+w]-smooth[i-w];
        xx+=gx*gx; yy+=gy*gy; xy+=gx*gy;
      }
      const score=(xx*yy-xy*xy)/(xx+yy+1);
      if(score>160)corners.push({x,y,score});
    }
    corners.sort((a,b)=>b.score-a.score);
    const blocked=new Uint8Array(w*h),tileWidth=Math.ceil(w/30),tiles=new Uint8Array(tileWidth*Math.ceil(h/30));
    let count=0;
    for(const {x,y} of corners){
      const i=y*w+x,tile=Math.floor(y/30)*tileWidth+Math.floor(x/30);
      if(blocked[i] || tiles[tile]>=6)continue;
      tiles[tile]++;
      for(let dy=-5;dy<=5;dy++)blocked.fill(1,i+dy*w-5,i+dy*w+6);
      let mx=0,my=0;
      for(let dy=-8;dy<=8;dy+=2)for(let dx=-8;dx<=8;dx+=2){
        if(dx*dx+dy*dy>64)continue;
        mx+=dx*smooth[i+dy*w+dx];my+=dy*smooth[i+dy*w+dx];
      }
      const angle=Math.atan2(my,mx),c=Math.cos(angle),s=Math.sin(angle);
      const at=(dx,dy)=>smooth[i+Math.round(dx*c-dy*s)+Math.round(dx*s+dy*c)*w];
      const bits=[0,0,0,0];
      for(let j=0;j<pairs.length;j++){
        const [ax,ay,bx,by]=pairs[j];
        if(at(ax,ay)<at(bx,by))bits[j>>>5]|=1<<(j&31);
      }
      points.push([Math.round(x*255/size),Math.round(y*255/size),...bits]);
      if(++count>=(reference?88:220))break;
    }
  }
  return points;
}
function pop(n){
  n-=n>>>1&0x55555555;
  n=(n&0x33333333)+(n>>>2&0x33333333);
  return ((n+(n>>>4)&0x0f0f0f0f)*0x01010101)>>>24;
}
function support(reference,photo){
  const matches=[];
  for(const a of reference){
    let best=129,second=129,b=null;
    for(const p of photo){
      const d=pop(a[2]^p[2])+pop(a[3]^p[3])+pop(a[4]^p[4])+pop(a[5]^p[5]);
      if(d<best){
        if(!b || Math.abs(b[0]-p[0])+Math.abs(b[1]-p[1])>8)second=best;
        best=d;b=p;
      }else if(d<second && b && Math.abs(b[0]-p[0])+Math.abs(b[1]-p[1])>8)second=d;
    }
    if(b && best<=27 && best<second*.84)matches.push({a,b});
  }
  let score=0;
  // A pair proposes translation, rotation and scale. Independent features must agree.
  for(let i=0;i<matches.length;i++)for(let j=i+1;j<matches.length;j++){
    const {a,b}=matches[i],{a:v,b:u}=matches[j];
    const dx=v[0]-a[0],dy=v[1]-a[1],ex=u[0]-b[0],ey=u[1]-b[1],len=dx*dx+dy*dy;
    if(len<48*48)continue;
    const c=(ex*dx+ey*dy)/len,s=(ey*dx-ex*dy)/len,k=Math.hypot(c,s);
    if(k<.14 || k>2.5)continue;
    const cells=new Set();let across=0;
    for(const {a:r,b:q} of matches){
      const x=r[0]-a[0],y=r[1]-a[1];
      const err=Math.hypot(b[0]+c*x-s*y-q[0],b[1]+s*x+c*y-q[1]);
      if(err>Math.max(2.8,7*k))continue;
      cells.add((r[0]>>4)*16+(r[1]>>4));
      across=Math.max(across,Math.abs(dx*y-dy*x)/Math.sqrt(len));
    }
    if(across>=30)score=Math.max(score,cells.size);
  }
  return score;
}
const platforms={
  "jp-gameboy":"Nintendo_-_Game_Boy","jp-gameboy-color":"Nintendo_-_Game_Boy_Color",
  "jp-gameboy-advance":"Nintendo_-_Game_Boy_Advance","super-famicom":"Nintendo_-_Super_Nintendo_Entertainment_System",
  "famicom":"Nintendo_-_Nintendo_Entertainment_System"
};
let indexTask;
function artIndex(){
  if(!indexTask)indexTask=Promise.all(["art-points","art-variants"].map(async name=>{
    const response=await fetch("./"+name+".json");
    if(!response.ok)throw Error("Artwork index unavailable.");
    return response.json();
  })).then(([rows,variants])=>{
    const indexed=rows.map(([system,title,encoded])=>{
      const raw=Uint8Array.from(atob(encoded),c=>c.charCodeAt(0)),view=new DataView(raw.buffer),points=[];
      for(let i=0;i<raw.length;i+=18)points.push([raw[i],raw[i+1],...[2,6,10,14].map(j=>view.getInt32(i+j,true))]);
      return {system,title,points};
    });
    return {indexed,variants};
  }).catch(e=>{indexTask=null;throw e;});
  return indexTask;
}
async function fetchPoints(game,variants){
  const repo=platforms[game.system];if(!repo)return [];
  const file=variants[game.system+"|"+game.title] || game.title+" (Japan).png";
  const url="https://raw.githubusercontent.com/libretro-thumbnails/"+repo+"/master/Named_Boxarts/"+encodeURIComponent(file);
  const response=await fetch(url,{signal:AbortSignal.timeout(4500),referrerPolicy:"no-referrer"});
  if(!response.ok)return [];
  const image=await createImageBitmap(await response.blob());
  try{return landmarks(image,true);}finally{image.close();}
}
export async function inspectArt(canvas,covers,extra=[],system=""){
  const coarse=visualMatches(canvas,covers);
  let references;
  try{references=await artIndex();}catch{return {coarse};}
  const photo=landmarks(canvas);
  if(!photo.length)return {coarse};
  const scores=new Map(),key=g=>g.system+"|"+g.title;
  function consider(g,points){
    const id=key(g),strength=support(points,photo);
    if(!scores.has(id) || scores.get(id).strength<strength)scores.set(id,{system:g.system,title:g.title,strength});
  }
  for(const g of references.indexed)if(!system || g.system===system)consider(g,g.points);
  const rank=()=>{
    const [best,other]=[...scores.values()].sort((a,b)=>b.strength-a.strength);
    if(best?.strength>=8 && best.strength>=(other?.strength||0)*1.35+2)return best;
  };
  const local=rank();
  if(local)return {coarse,detail:local};
  const shortlist=new Map([...extra,...coarse].filter(g=>!scores.has(key(g))).map(g=>[key(g),g]));
  await Promise.all([...shortlist.values()].slice(0,5).map(async g=>{
    try{consider(g,await fetchPoints(g,references.variants));}catch{/* Network artwork is optional. */}
  }));
  return {coarse,detail:rank()};
}
