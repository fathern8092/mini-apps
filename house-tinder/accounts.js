"use strict";
window.HouseAccounts=(()=>{
  const {origin,read,save,api,transaction}=HouseAccountStorage;
  let session,config,lastState,listener,report,revision=0,running,channel,loginScript;
  let signInSize;
  let seen=new Set(),writes=Promise.resolve(),syncMessage="";
  function status(message){
    if(syncMessage===message)return;
    syncMessage=message;window.dispatchEvent(new Event("house-account-status"));
  }
  async function init(){
    session=await read("session");
    if(session){
      lastState=await read("snapshot:"+session.owner);
      seen=new Set(lastState?.seen);
    }
    if("BroadcastChannel" in window){
      channel=new BroadcastChannel("house-tinder-auth");
      channel.onmessage=()=>location.reload();
    }
  }
  async function changeSession(value){
    await save("session",value);
    channel?.postMessage("changed");
    location.reload();
  }
  const connection=()=>session?{url:origin,token:session.token}:window.MiniAppsConnection?.read();
  const queue=()=>transaction("queue","readonly",s=>s.index("owner").getAll(session.owner));
  async function syncOnce(matchState){
    if(!session)return;
    try{
      const initialRevision=revision;
      await writes;
      let pending=await queue();
      if(pending.length){
        const {version}=await api("version",session);
        const expired=pending.filter(row=>(row.command.version??0)!==version);
        if(expired.length){
          await transaction("queue","readwrite",store=>{for(const row of expired)store.delete(row.seq);});
          pending=pending.filter(row=>(row.command.version??0)===version);
        }
      }
      for(const row of pending){
        matchState=null;
        try{
          const answer=await api("decision",session,{...row.command,includeMatchState:row===pending.at(-1)});
          matchState=answer.matchState;
        }catch(e){
          if(e.status!==409)throw e;
          report?.(e.message);
        }
        await transaction("queue","readwrite",s=>s.delete(row.seq));
      }
      const start=revision;
      const result=(initialRevision===start?matchState:null)??await api("state",session);
      // The next card's seen receipt doesn't change any likes or matches.
      if((await queue()).some(row=>row.command.action!=="seen") || start!==revision)return;
      const reset=(lastState?.version??0)!==result.version && result.version!==undefined;
      if(reset)seen.clear();
      for(const id of result.seen)seen.add(id);
      await save("snapshot:"+session.owner,result);
      if(start!==revision)return;
      lastState=result;
      if(reset){location.reload();return;}
      status("");listener?.(result);
    }catch(e){
      if(e.status===401){await changeSession(null);return;}
      status("Household sync paused. Changes saved on this phone will retry when connected.");
      throw e;
    }
  }
  function sync(matchState){
    if(!session)return Promise.resolve();
    if(!running)running=(async()=>{
      let start;
      do {start=revision;await syncOnce(matchState);matchState=null;}while(start!==revision);
    })().finally(()=>{running=null;});
    return running;
  }
  function background(){sync().catch(()=>{});}
  function record(items){
    if(!items.length)return;
    const owner=session.owner,version=lastState?.version??0;
    revision++;
    writes=writes.catch(()=>{}).then(()=>transaction("queue","readwrite",s=>{
      for(const item of items)s.add({owner,command:{...item,version,id:crypto.randomUUID()}});
    }));
    writes.then(background,()=>status("Device storage is unavailable. Your latest decision could not be saved."));
    return writes;
  }
  function changed(before,after,extraCommands=[]){
    if(before===after)return;
    const old=new Map(before.map(d=>[d.id,d])),items=[];
    for(const d of after){
      const prev=old.get(d.id);
      old.delete(d.id);
      if(prev?.choice!==d.choice)items.push({listing:d.id,action:d.starred&&d.starId?"restore-star":d.choice,starId:d.starId});
      else if(prev.starred&&!d.starred)items.push({listing:d.id,action:"unstar",starId:prev.starId});
    }
    for(const [listing,oldDecision] of old)items.push({listing,action:"remove",starId:oldDecision.starId});
    return record([...items,...extraCommands]);
  }
  function viewListing(id){
    if(!session||seen.has(id)||document.hidden)return;
    seen.add(id);
    record([{listing:id,action:"seen"}]);
  }
  async function immediate(action,listing,starId){
    const version=lastState?.version??0;
    const superLike=action==="super-like";
    const checkSuperLike=()=>{
      const nextSuperLikeAt=lastState?.nextSuperLikeAt;
      if(superLike&&nextSuperLikeAt>Date.now())
        throw Object.assign(Error("One Super Like every 24 hours."),{nextSuperLikeAt});
    };
    if(superLike){
      await writes;
      // Preserve ordering for edits to this home. Seen receipts and choices
      // on other homes can finish syncing independently of this swipe.
      const pending=await queue();
      if(pending.some(({command})=>command.listing===listing&&command.action!=="seen" ||
        command.starId&&["remove","unstar","restore-star"].includes(command.action)))await sync();
      else if(running&&lastState?.nextSuperLikeAt>Date.now())await running;
    }else await sync();
    checkSuperLike();
    const id=crypto.randomUUID();
    let result;
    try{result=await api("decision",session,{id,action,listing,starId,version,includeMatchState:true});}
    catch(error){
      if(superLike&&error.status===409){
        await sync().catch(()=>{});
        checkSuperLike();
      }
      throw error;
    }
    revision++;
    if(superLike){
      if(lastState)lastState={...lastState,nextSuperLikeAt:result.nextSuperLikeAt};
      sync(result.matchState).catch(()=>{});
      return {...result,starId:id};
    }
    await sync(result.matchState);
    return result;
  }
  async function signIn(target){
    signInSize?.disconnect();
    try{
      const retry=target.querySelector("button");
      if(retry)retry.disabled=true;
      config=await api("config");
      if(!window.google?.accounts?.id){
        if(!loginScript)loginScript=new Promise((resolve,reject)=>{
          const script=document.createElement("script");script.src="https://accounts.google.com/gsi/client";
          script.onload=resolve;script.onerror=()=>{loginScript=null;reject(Error("Google sign-in could not load."));};
          document.head.append(script);
        });
        await loginScript;
      }
      const {nonce}=await api("challenge",null,{});
      if(!target.isConnected)return;
      google.accounts.id.initialize({client_id:config.clientId,nonce,auto_select:false,callback:async({credential})=>{
        try{await changeSession(await api("login",null,{credential,nonce}));}
        catch(e){showRetry(e);}
      }});
      target.replaceChildren();
      if(target.id==="house-signin"){
        let buttonWidth;
        const fitButton=()=>{
          if(!target.isConnected){observer.disconnect();return;}
          const width=Math.min(400,target.clientWidth);
          if(width===buttonWidth||!width)return;
          buttonWidth=width;
          target.replaceChildren();
          google.accounts.id.renderButton(target,{theme:"outline",shape:"pill",size:"large",text:"signin_with",width});
        };
        const observer=new ResizeObserver(fitButton);
        signInSize=observer;
        observer.observe(target);
        fitButton();
      }else{
        google.accounts.id.renderButton(target,{theme:"filled_black",size:"large",text:"signin_with"});
      }
    }catch(e){showRetry(e);}
    function showRetry(e){
      if(!target.isConnected)return;
      signInSize?.disconnect();
      const retry=document.createElement("button");
      retry.className="secondary";retry.textContent="Retry Google sign-in";
      retry.onclick=()=>signIn(target);
      const error=document.createElement("span");
      error.setAttribute("role","status");error.textContent=e.message;
      target.replaceChildren(error,retry);
    }
  }
  async function logout(){
    await sync(); // flush offline decisions before revoking this device
    await api("logout",session,{});
    await changeSession(null);
  }
  async function notifications(test){
    if(test){const {delivery}=await api("test-push",session,{});return delivery==="accepted"?"Google accepted the test for this phone.":"Test notification queued for this phone.";}
    if(!("Notification" in window)||!("PushManager" in window))throw Error("This browser does not support phone notifications.");
    if(await Notification.requestPermission()!=="granted")throw Error("Notifications are off. You can change this in Android site settings.");
    config=await api("config");
    if(!config.pushKey)throw Error("The household notification key needs configuring.");
    await navigator.serviceWorker.register("./sw.js");
    const reg=await navigator.serviceWorker.ready;
    const key=Uint8Array.from(atob(config.pushKey.replaceAll("-","+").replaceAll("_","/")),c=>c.charCodeAt(0));
    const sub=await reg.pushManager.getSubscription()||await reg.pushManager.subscribe({userVisibleOnly:true,applicationServerKey:key});
    await api("subscribe",session,{endpoint:sub.endpoint});
    return "Phone notifications enabled.";
  }
  async function configure(path,body){
    if(!lastState)throw Error("Connect to load household settings first.");
    try{await api(path,session,body);}finally{revision++;await sync();}
  }
  async function clearPasses(){
    if(!lastState)throw Error("Connect to load household settings first.");
    await sync();
    try{await api("clear-passes",session,{version:lastState.version??0});}
    catch(e){if(e.status===404)return false;throw e;}
    revision++;
    await sync();
    return true;
  }
  async function setName(name){
    const res=await api("profile",session,{name});
    if(session){session={...session,name:res.name};await save("session",session);}
    revision++;
    await sync();
    return res;
  }
  async function createInvite(regenerate=false){
    const res=await api("invite",session,{regenerate});
    if(lastState)lastState={...lastState,invite:res};
    return res;
  }
  async function inspectInvite(code){
    return api("invite-info?code="+encodeURIComponent(code),session);
  }
  async function joinHousehold(code){
    await sync().catch(()=>{});
    const res=await api("join",session,{code});
    revision++;
    await sync();
    return res;
  }
  async function unlink(){
    await sync().catch(()=>{});
    const res=await api("unlink",session,{});
    revision++;
    await sync();
    return res;
  }
  async function wipeLocal(closeProfile){
    const registration=await navigator.serviceWorker?.getRegistration("./");
    if(registration?.scope===new URL("./",location.href).href){
      for(const note of await registration.getNotifications())note.close();
      const subscription=await registration.pushManager?.getSubscription();
      if(subscription)await subscription.unsubscribe();
      await registration.unregister();
    }
    await writes.catch(()=>{});
    await closeProfile();
    const names=(await indexedDB.databases()).map(entry=>entry.name).filter(name=>
      ["house-tinder-guest","house-tinder-v1","house-tinder-household"].includes(name)||name?.startsWith("house-tinder-profile-"));
    await Promise.all(names.map(name=>new Promise((resolve,reject)=>{
      const req=indexedDB.deleteDatabase(name);
      req.onblocked=()=>report?.("Close other timber tabs to finish erasing this phone.");
      req.onerror=()=>reject(req.error);req.onsuccess=resolve;
    })));
    for(const key of Object.keys(sessionStorage))if(key.startsWith("house-tinder."))sessionStorage.removeItem(key);
    location.reload();
  }
  async function erasePhone(closeProfile){
    if(session){
      try{await api("logout",session,{});}catch(e){if(e.status!==401)throw e;}
    }
    await wipeLocal(closeProfile);
  }
  async function deleteAccount(closeProfile){
    if(session)await api("delete-account",session,{});
    await wipeLocal(closeProfile);
  }
  let fastTimer=null;
  function pollFast(enabled){
    if(enabled&&session){
      if(!fastTimer)fastTimer=setInterval(()=>{if(!document.hidden)background();},5000);
    }else if(fastTimer){
      clearInterval(fastTimer);fastTimer=null;
    }
  }
  function listen(fn,message){
    listener=fn;report=message;
    if(!session)return;
    window.addEventListener("online",background);
    document.addEventListener("visibilitychange",()=>{if(!document.hidden)background();});
    setInterval(()=>{if(!document.hidden)background();},30000);
    background();
  }
  return {clearPasses,configure,createInvite,deleteAccount,erasePhone,init,inspectInvite,joinHousehold,connection,listen,pollFast,setName,sync,changed,unlink,viewListing,immediate,signIn,logout,notifications,
    get status(){return syncMessage;},get session(){return session;},get snapshot(){return lastState;}};
})();
