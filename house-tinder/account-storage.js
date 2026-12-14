"use strict";
// Shared by the foreground app and its notification service worker.
self.HouseAccountStorage = (() => {
  const origin = "https://sleevenote.thedosullivan.workers.dev";
  let opening;
  function database() {
    if (!opening) opening = new Promise((resolve,reject) => {
      const request=indexedDB.open("house-tinder-household",1);
      request.onupgradeneeded=()=>{
        request.result.createObjectStore("keys");
        const queue=request.result.createObjectStore("queue",{keyPath:"seq",autoIncrement:true});
        queue.createIndex("owner","owner");
      };
      request.onsuccess=()=>{request.result.onversionchange=()=>{request.result.close();opening=null;};resolve(request.result);};
      request.onerror=()=>{opening=null;reject(request.error);};
    });
    return opening;
  }
  async function transaction(store,mode,work) {
    const db=await database();
    return new Promise((resolve,reject)=>{
      const tx=db.transaction(store,mode);
      const request=work(tx.objectStore(store));
      tx.oncomplete=()=>resolve(request?.result);
      tx.onabort=()=>reject(tx.error||Error("Device storage unavailable"));
    });
  }
  const read=key=>transaction("keys","readonly",s=>s.get(key));
  const save=(key,value)=>transaction("keys","readwrite",s=>s.put(value,key));
  async function api(path,session,body) {
    const response=await fetch(origin+"/house-tinder/account/"+path,{
      method:body===undefined?"GET":"POST",credentials:"omit",redirect:"error",cache:"no-store",
      headers:{...(session?{Authorization:"Bearer "+session.token}:{}),...(body===undefined?{}:{"Content-Type":"application/json"})},
      body:JSON.stringify(body),signal:AbortSignal.timeout(12000)
    });
    const result=await response.json();
    if(!response.ok)throw Object.assign(Error(result.error||"Could not reach timber."),{status:response.status});
    return result;
  }
  return {origin,transaction,read,save,api};
})();
