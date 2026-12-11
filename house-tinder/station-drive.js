"use strict";
// Only the location of the single visible home goes to the private Worker.
// Route results are part of the current view, never a listing or saved history.
window.StationDrive = (function () {
  function origin(p) {
    const miles = window.HouseTinderCore.distanceMiles(p);
    if (miles !== null && miles <= 45) return {latitude:p.latitude,longitude:p.longitude};
    const text = value => typeof value === "string" ? value.trim() : "";
    const address = text(p.address), postcode = text(p.postcode), outcode = text(p.outcode);
    return address || postcode ? {address,postcode,outcode} : null;
  }
  function describe(route) {
    const {distanceMeters:m, durationSeconds:s, source} = route || {};
    if (!Number.isSafeInteger(m) || m < 0 || m > 300000 ||
        !Number.isFinite(s) || s < 0 || s > 86400 ||
        !["pin","street","postcode"].includes(source)) return null;
    const miles = m < 81 && m > 0 ? "<0.1" : (m / 1609.344).toFixed(1);
    const minutes = s < 30 && s > 0 ? "<1" : Math.round(s / 60);
    const location = source === "pin" ? "Listing pin" : source === "postcode" ? "Postcode estimate" : "Street estimate";
    return {miles,minutes,location};
  }
  function create(request, update, delay = 180) {
    let active;
    function reset() {
      if (!active) return;
      clearTimeout(active.timer);
      active.controller.abort();
      active = null;
    }
    function show(p) {
      const payload = p && origin(p);
      const id = payload && JSON.stringify([p.id,payload]);
      if (!id) { reset(); update(null); return; }
      if (active?.id === id) { update(active.result); return; }
      reset();
      const entry = active = {id,controller:new AbortController()};
      update(undefined);
      // Skip passing cards and repeated repaints while the feed settles.
      entry.timer = setTimeout(async () => {
        let result = null;
        try { result = describe(await request(payload, entry.controller)); }
        catch { /* Keep swipes usable even when the route is unavailable. */ }
        if (active !== entry) return;
        entry.result = result;
        update(result);
      }, delay);
    }
    return {show,reset,failed:()=>active?.result===null};
  }
  return {create,origin,describe};
})();
