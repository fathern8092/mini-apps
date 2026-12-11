// Run from a trusted terminal signed into the production Cloudflare account.
// Sensitive configuration is passed to Wrangler on stdin and never written to Git.
import {webcrypto} from "node:crypto";
import {spawnSync} from "node:child_process";
import {createInterface} from "node:readline/promises";
import {fileURLToPath} from "node:url";

const directory=fileURLToPath(new URL(".",import.meta.url));
function wrangler(args,input){
  const run=spawnSync("npx",["wrangler",...args,"--config","wrangler.jsonc"],{
    cwd:directory,encoding:"utf8",input,stdio:["pipe","pipe","inherit"]
  });
  if(run.status!==0)throw Error("Wrangler could not configure the production Worker. Check wrangler whoami.");
  return run.stdout;
}
const prompt=createInterface({input:process.stdin,output:process.stdout});
try{
  const existing=JSON.parse(wrangler(["secret","list"]));
  const clientId=(await prompt.question("Google Web client ID: ")).trim();
  if(!/^[\w.-]+\.apps\.googleusercontent\.com$/.test(clientId))throw Error("Expected a Google web client ID.");
  const emails=[];
  for(const label of ["First","Second"]){
    const email=(await prompt.question(label+" approved Google email: ")).trim().toLowerCase();
    if(!/^[^\s@,]+@[^\s@,]+\.[^\s@,]+$/.test(email)||emails.includes(email))throw Error("Enter two distinct Google addresses.");
    emails.push(email);
  }
  const values={HOUSE_GOOGLE_CLIENT_ID:clientId,HOUSE_ALLOWED_EMAILS:emails.join(","),HOUSE_VAPID_SUBJECT:"mailto:"+emails[0]};
  if(!existing.some(s=>s.name==="HOUSE_VAPID_JWK")){
    const pair=await webcrypto.subtle.generateKey({name:"ECDSA",namedCurve:"P-256"},true,["sign","verify"]);
    values.HOUSE_VAPID_JWK=JSON.stringify(await webcrypto.subtle.exportKey("jwk",pair.privateKey));
  }
  wrangler(["secret","bulk"],JSON.stringify(values));
  console.log("Household settings saved. Check /house-tinder/account/config on the production Worker.");
}finally{prompt.close();}
