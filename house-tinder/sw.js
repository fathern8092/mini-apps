"use strict";
importScripts("./account-storage.js");
self.addEventListener("push",event=>event.waitUntil((async()=>{
  const {read,api}=HouseAccountStorage;
  const session=await read("session");
  if(!session)return;
  const {alerts}=await api("inbox",session);
  for(const alert of alerts){
    if((await read("session"))?.owner!==session.owner)return;
    const title={star:"Your partner Super Liked a home",match:"It’s a match!",test:"House Tinder notifications are on"}[alert.kind];
    await self.registration.showNotification(title,{body:alert.listing?"Tap to see the home.":"Your phone is ready.",tag:alert.id,
      icon:"icon-192.png?art=house",data:{listing:alert.listing,owner:session.owner}});
    await api("ack",session,{id:alert.id});
  }
})()));
self.addEventListener("notificationclick",event=>{
  event.notification.close();
  event.waitUntil((async()=>{
    const session=await HouseAccountStorage.read("session");
    const url=new URL("./",self.registration.scope);
    if(session && session.owner===event.notification.data?.owner){
      url.searchParams.set("house-match",event.notification.data.listing||"");
    }
    await clients.openWindow(url.href);
  })());
});
