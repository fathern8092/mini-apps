"use strict";
window.HouseTinderLikesData = (() => {
  const C = window.HouseTinderCore;
  const sorts = {
    recent: {label:"Recent", direction:-1}, price: {label:"Price", direction:1},
    value: {label:"£/sq ft", direction:1}, size: {label:"Size", direction:-1},
    station: {label:"Station", direction:1}, listed: {label:"Listed", direction:-1}
  };
  const count = n => Number.isFinite(n) && n >= 0 ? n : null;
  const positive = n => n > 0 ? count(n) : null;

  function entries(state, geodata, localities) {
    return state.decisions.flatMap((decision, index) => {
      if (decision.choice !== "like" || !decision.property) return [];
      const p = decision.property;
      const [town, street] = String(p.address || "").split(" · ");
      const address = street ? {area:town, street} : C.cardLocation(p.address, localities, true);
      const age = C.listingAge(p.firstListedDate);
      const distance = C.stationDistance(p, geodata);
      const saved = Date.parse(decision.at);
      return [{id:decision.id, p, index, address, age, distance, starred:decision.starred === true,
        recent:Number.isFinite(saved) ? saved : null, price:positive(p.price), value:C.pricePerSqFt(p),
        size:positive(p.sizeSqFt), station:distance?.miles ?? null, listed:age ? -age.days : null,
        beds:count(p.bedrooms), baths:count(p.bathrooms)}];
    });
  }
  function ordered(rows, key, direction) {
    return [...rows].sort((a, b) => {
      if ((a[key] === null) !== (b[key] === null)) return a[key] === null ? 1 : -1;
      return direction * (a[key] - b[key]) || (key === "recent" ? direction : -1) * (a.index - b.index);
    });
  }
  function winners(rows) {
    const best = {};
    for (const [key, direction] of Object.entries({price:1,value:1,size:-1,beds:-1,station:1})) {
      const valid = rows.filter(r => r[key] !== null && (key !== "beds" || r.baths !== null));
      const compare = (a,b) => direction * (a[key] - b[key] || (key === "beds" ? a.baths - b.baths : 0));
      const ranked = valid.sort(compare);
      best[key] = new Set();
      if (ranked.length >= 2 && compare(ranked[0], ranked.at(-1)) !== 0) {
        for (const r of ranked) if (compare(ranked[0], r) === 0) best[key].add(r.id);
      }
    }
    return best;
  }
  function restoreDecision(state, decision, index) {
    if (state.decisions.some(d => d.id === decision.id)) return state;
    const current = state.listings.find(p => p.id === decision.id);
    const decisions = state.decisions.slice();
    const later = decisions.findIndex(d => d.at && decision.at && d.at > decision.at);
    decisions.splice(later < 0 ? Math.min(index, decisions.length) : Math.min(index, later), 0,
      {...decision, property:current || decision.property});
    return {...state, decisions};
  }
  return {sorts, entries, ordered, winners, restoreDecision};
})();
