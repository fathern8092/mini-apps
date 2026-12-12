"use strict";
importScripts("./account-storage.js?v=3","./notifications.js?v=2");
// This worker only handles notifications. Update click handling for installed apps too.
self.addEventListener("install",event=>event.waitUntil(self.skipWaiting()));
self.addEventListener("push",event=>event.waitUntil((async()=>{
  const {read,api}=HouseAccountStorage;
  const session=await read("session");
  if(!session)return;
  const {alerts}=await api("inbox",session);
  for(const alert of alerts){
    if((await read("session"))?.owner!==session.owner)return;
    const {kind,listing,id}=alert;
    const count=kind==="discover"?JSON.parse(listing).length:1;
    const {title,body,icon}=self.HouseNotification(kind,count);
    await self.registration.showNotification(title,{
      body,tag:id,icon,data:{listing,owner:session.owner,kind}
    });
    await api("ack",session,{id:alert.id});
  }
})()));
self.addEventListener("notificationclick",event=>{
  event.notification.close();
  event.waitUntil((async()=>{
    const session=await HouseAccountStorage.read("session");
    const url=new URL("./",self.registration.scope);
    const kind=event.notification.data?.kind;
    if(kind==="preview"||kind==="test"){
      url.searchParams.set("house-diagnostics","1");
    }else if(session && session.owner===event.notification.data?.owner){
      if(event.notification.data.kind==="discover"){
        await HouseAccountStorage.save("discover:"+session.owner,JSON.parse(event.notification.data.listing));
        url.searchParams.set("house-discover","1");
      }else url.searchParams.set("house-match",event.notification.data.listing||"");
      if(event.notification.data.kind)url.searchParams.set("house-kind",event.notification.data.kind);
    }
    await clients.openWindow(url.href);
  })());
});
