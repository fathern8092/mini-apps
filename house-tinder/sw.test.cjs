const assert = require("node:assert/strict");
const test = require("node:test");
const fs = require("node:fs");
const vm = require("node:vm");

test("new-home push groups the batch and opens Discover for the same account",async()=>{
  const handlers={},storage=new Map();
  const alert={kind:"discover",id:"update",listing:JSON.stringify(["a","b"])};
  let notification,opened;
  const HouseAccountStorage={
    read:async()=>({owner:"one"}),
    api:async path=>path==="inbox"?{alerts:[alert]}:{},
    save:async(key,value)=>storage.set(key,value)
  };
  const self={
    addEventListener:(name,fn)=>{handlers[name]=fn;},
    registration:{
      scope:"https://example.test/mini-apps/house-tinder/",
      showNotification:async(title,options)=>{notification={title,...options,close(){}};}
    }
  };
  const clients={openWindow:async url=>{opened=new URL(url);}};
  vm.runInNewContext(fs.readFileSync(__dirname+"/notifications.js","utf8"),{self});
  vm.runInNewContext(fs.readFileSync(__dirname+"/sw.js","utf8"),{
    self,clients,HouseAccountStorage,URL,importScripts(){}
  });
  let work;
  const waitUntil=promise=>{work=promise;};
  handlers.push({waitUntil});
  await work;
  assert.equal(notification.title,"2 new homes to explore");
  handlers.notificationclick({notification,waitUntil});
  await work;
  assert.equal(opened.searchParams.get("house-discover"),"1");
  assert.equal(opened.searchParams.has("house-match"),false);
  assert.equal(JSON.stringify(storage.get("discover:one")),alert.listing);
  for(const kind of ["preview","test"]){
    notification.data={kind,listing:null,owner:"one"};
    handlers.notificationclick({notification,waitUntil});
    await work;
    assert.equal(opened.search,"?house-diagnostics=1");
  }
  for(const kind of ["match","star"]){
    notification.data={kind,listing:"c",owner:"one"};
    handlers.notificationclick({notification,waitUntil});
    await work;
    assert.equal(opened.searchParams.get("house-match"),"c");
    assert.equal(opened.searchParams.get("house-kind"),kind);
  }
});

test("diagnostics and push use the same notification wording",()=>{
  const self={};
  vm.runInNewContext(fs.readFileSync(__dirname+"/notifications.js","utf8"),{self});
  assert.equal(self.HouseNotification("match").title,"It’s a match!");
  assert.equal(self.HouseNotification("star").title,"Your partner Super Liked a home");
  assert.equal(self.HouseNotification("discover").title,"A new home to explore");
  assert.equal(self.HouseNotification("discover",3).title,"3 new homes to explore");
  assert.equal(self.HouseNotification("test").body,"Your phone is ready.");
});

test("account storage clears a failed IndexedDB open promise so later calls can retry",async()=>{
  let attempts=0;
  const store={get:()=>{const req={result:"ok"};queueMicrotask(()=>req.onsuccess?.());return req;}};
  const indexedDB={
    open(){
      attempts++;
      const req={};
      queueMicrotask(()=>{
        if(attempts===1){req.error=new Error("transient open error");req.onerror?.();}
        else{
          req.result={
            transaction:()=>{
              const tx={objectStore:()=>store};
              queueMicrotask(()=>tx.oncomplete?.());
              return tx;
            }
          };
          req.onsuccess?.();
        }
      });
      return req;
    }
  };
  const self={};
  vm.runInNewContext(fs.readFileSync(__dirname+"/account-storage.js","utf8"),{self,indexedDB});
  await assert.rejects(self.HouseAccountStorage.read("session"),/transient open error/);
  assert.equal(await self.HouseAccountStorage.read("session"),"ok");
  assert.equal(attempts,2);
});
