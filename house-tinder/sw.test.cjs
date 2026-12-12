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
});
