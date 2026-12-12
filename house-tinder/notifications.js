"use strict";
// Keep Diagnostics and the installed app's push messages in sync.
self.HouseNotification = (kind,count=1)=>{
  const icon="icon-192.png?art=house";
  switch(kind){
    case "star":return {icon,title:"Your partner Super Liked a home",body:"Tap to see the home."};
    case "match":return {icon,title:"It’s a match!",body:"Tap to see the home."};
    case "discover":return {icon,title:count===1?"A new home to explore":count+" new homes to explore",
      body:"Your search has new results. Tap to open Discover."};
    case "test":return {icon,title:"House Tinder notifications are on",body:"Your phone is ready."};
  }
};
