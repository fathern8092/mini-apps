"use strict";
importScripts("./account-storage.js?v=2");
self.addEventListener("push",event=>event.waitUntil((async()=>{
  const {read,api}=HouseAccountStorage;
  const session=await read("session");
  if(!session)return;
  const {alerts}=await api("inbox",session);
  for(const alert of alerts){
    if((await read("session"))?.owner!==session.owner)return;
    const {kind,listing,id}=alert;
    const titles={
      star:"Your partner Super Liked a home",
      match:"It’s a match!",
      test:"House Tinder notifications are on"
    };
    let title=titles[kind];
    let body=listing?"Tap to see the home.":"Your phone is ready.";
    if(kind==="discover"){
      const count=JSON.parse(listing).length;
      title=count===1?"A new home to explore":count+" new homes to explore";
      body="Your search has new results. Tap to open Discover.";
    }
    await self.registration.showNotification(title,{
      body,tag:id,icon:"icon-192.png?art=house",data:{listing,owner:session.owner,kind}
    });
    await api("ack",session,{id:alert.id});
  }
})()));
self.addEventListener("notificationclick",event=>{
  event.notification.close();
  event.waitUntil((async()=>{
    const session=await HouseAccountStorage.read("session");
    const url=new URL("./",self.registration.scope);
    if(session && session.owner===event.notification.data?.owner){
      if(event.notification.data.kind==="discover"){
        await HouseAccountStorage.save("discover:"+session.owner,JSON.parse(event.notification.data.listing));
        url.searchParams.set("house-discover","1");
      }else url.searchParams.set("house-match",event.notification.data.listing||"");
      if(event.notification.data.kind)url.searchParams.set("house-kind",event.notification.data.kind);
    }
    await clients.openWindow(url.href);
  })());
});
