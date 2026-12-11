"use strict";
(async function renderLocation() {
  const status = document.getElementById("map-status");
  const params = new URLSearchParams(location.hash.slice(1));
  async function findAddress(address) {
    const search = new URLSearchParams({q:address, countrycode:"gb", lat:"51.318", lon:"-0.557", limit:"1"});
    try {
      const response = await fetch("https://photon.komoot.io/api/?"+search, {signal:AbortSignal.timeout(6000)});
      if (response.ok) {
        const result = (await response.json()).features?.[0];
        if (result?.geometry?.type === "Point") {
          const [lon, lat] = result.geometry.coordinates;
          return [lat, lon];
        }
      }
    } catch { /* Use the listed postcode when the street lookup is unavailable. */ }
    const postcode = address.match(/\b[A-Z]{1,2}\d[A-Z\d]?\s*\d[A-Z]{2}\b/i);
    if (!postcode) return null;
    const response = await fetch("https://api.postcodes.io/postcodes/"+encodeURIComponent(postcode[0]), {signal:AbortSignal.timeout(6000)});
    if (!response.ok) return null;
    const {result} = await response.json();
    return [result.latitude, result.longitude];
  }
  try {
    const point = params.has("pin") ? params.get("pin").split(",").map(Number) : await findAddress(params.get("address") || "");
    if (!window.L || point?.length !== 2 || !point.every(Number.isFinite)) throw Error();
    const map = L.map("map", {zoomControl:false, scrollWheelZoom:false}).setView(point, 15);
    map.attributionControl.setPrefix(false);
    const tiles = L.tileLayer("https://basemaps.cartocdn.com/dark_all/{z}/{x}/{y}.png", {
      maxZoom:19,
      attribution:'© <a href="https://www.openstreetmap.org/copyright" target="_blank" rel="noopener noreferrer">OpenStreetMap</a> · © <a href="https://carto.com/attributions" target="_blank" rel="noopener noreferrer">CARTO</a>'
    });
    tiles.once("tileload", () => { status.hidden = true; });
    tiles.on("tileerror", () => { status.textContent = "Map tiles unavailable."; });
    tiles.addTo(map);
    const pin = L.divIcon({className:"pin-marker", html:'<div class="home-pin"></div>', iconSize:[22,22], iconAnchor:[11,26]});
    L.marker(point, {icon:pin, interactive:false, keyboard:false}).addTo(map);
  } catch {
    status.textContent = "Map preview unavailable.";
  }
})();
