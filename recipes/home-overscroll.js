(() => {
  "use strict";

  const list = document.getElementById("recipe-list");
  const home = document.getElementById("home-view");
  const shell = home.closest(".app-shell");
  const motion = matchMedia("(prefers-reduced-motion: no-preference)");
  let edge = 0, pull = 0, rows = [], touch = null, wheelTimer;
  const resistance = 190; // Drag distance in CSS pixels for half of the available stretch.
  const stretch = 0.024;

  // Adapted from Ralph Thomas's Gravitas.js src/Spring.js, Copyright 2014 Ralph Thomas.
  // Apache-2.0 (licenses/gravitas.txt). Sample its underdamped, zero-velocity return
  // once so the browser can animate transforms without a JavaScript loop per frame.
  const returnMs = 700;
  const decay = 9.5; // damping / (2 * mass), for mass 1 and stiffness 400
  const frequency = Math.sqrt(400 - decay * decay);
  const intervals = Math.ceil(returnMs * 60 / 1000);
  const spring = Array.from({ length: intervals + 1 }, (_, i) => {
    if (i === intervals) return 0;
    const seconds = i / intervals * returnMs / 1000;
    return Math.exp(-decay * seconds) *
      (Math.cos(frequency * seconds) + decay / frequency * Math.sin(frequency * seconds));
  });

  function clear() {
    clearTimeout(wheelTimer);
    for (const { card, animation } of rows) {
      animation?.cancel();
      card.style.removeProperty("transform");
    }
    rows = [];
    edge = pull = 0;
  }

  function available() {
    return motion.matches && !(window.visualViewport?.scale > 1) && !home.hidden && list.offsetHeight > 0 &&
      !document.querySelector("dialog[open]") && !document.documentElement.hasAttribute("data-card-motion");
  }

  function atEdge(direction) {
    const scroller = document.scrollingElement;
    return direction > 0 ? scroller.scrollTop <= 1 :
      scroller.scrollHeight - scroller.clientHeight - scroller.scrollTop <= 1;
  }

  // Measure only the rows at this end. Transforms leave the grid and scroll range intact.
  function collect(direction) {
    const bounds = list.getBoundingClientRect();
    const cards = list.children;
    for (let i = direction > 0 ? 0 : cards.length - 1; i >= 0 && i < cards.length; i += direction) {
      const card = cards[i];
      if (card.hidden) continue;
      const rect = card.getBoundingClientRect();
      if (direction > 0 ? rect.top > innerHeight + 32 : rect.bottom < -32) break;
      const fromEdge = direction > 0 ? rect.top - bounds.top : bounds.bottom - rect.bottom;
      const travel = Math.min(120, 18 + fromEdge * 0.17);
      rows.push({ card, offset: direction * travel });
    }
    if (direction < 0 && rows.length) {
      // Shift a short stack together so it can open its gaps without covering the search bar.
      const top = rows[rows.length - 1];
      const clearance = 8 + document.scrollingElement.scrollTop + top.card.getBoundingClientRect().top - bounds.top;
      const shift = Math.max(0, -top.offset - clearance);
      for (const row of rows) row.offset += shift;
    }
  }

  function transform(offset, strength) {
    return `translateY(${offset * strength}px) scaleY(${1 + stretch * strength})`;
  }

  function strength() {
    return pull / (resistance + Math.abs(pull));
  }

  function paint() {
    const amount = strength();
    for (const { card, offset } of rows) {
      card.style.transform = transform(offset, amount);
    }
  }

  function catchReturn() {
    const animation = rows[0]?.animation;
    if (!animation) return;
    // Read the displayed position before cancelling, including the inward rebound.
    const matrix = getComputedStyle(rows[0].card).transform;
    const amount = matrix === "none" ? 0 : (new DOMMatrixReadOnly(matrix).m22 - 1) / stretch;
    pull = resistance * amount / (1 - Math.abs(amount));
    for (const row of rows) {
      row.animation.cancel();
      row.animation = null;
    }
    paint();
  }

  function move(delta) {
    if (!delta) return;
    if (edge && !atEdge(edge)) clear();
    if (!edge) {
      const direction = Math.sign(delta);
      if (!atEdge(direction)) return;
      collect(direction);
      if (!rows.length) return;
      edge = direction;
    }
    catchReturn();
    const outward = edge * delta;
    pull = Math.min(500, pull + outward);
    if (pull <= 0 && outward < 0) clear();
    else paint();
  }

  function release() {
    if (!pull) { clear(); return; }
    if (rows[0]?.animation) return;
    const amount = strength();
    for (const row of rows) {
      const frames = spring.map(sample => ({ transform: transform(row.offset, sample * amount) }));
      row.animation = row.card.animate(frames, { duration: returnMs, fill: "both" });
      row.card.style.removeProperty("transform");
    }
    const returning = rows[0].animation;
    returning.onfinish = () => { if (rows[0]?.animation === returning) clear(); };
  }

  // Touch events continue after native scrolling takes ownership of the pointer.
  // Passive listeners observe the drag without delaying scrolling or pinch zoom.
  const passive = { passive: true };
  shell.addEventListener("touchstart", event => {
    if (event.touches.length !== 1 || !available() || event.target.closest("header, button, input")) {
      touch = null;
      clear();
      return;
    }
    clearTimeout(wheelTimer);
    catchReturn();
    const { clientX: x, clientY: y } = event.touches[0];
    touch = { x, y, lastY: y, vertical: false };
  }, passive);
  shell.addEventListener("touchmove", event => {
    if (!touch) return;
    if (event.touches.length !== 1 || !available()) { touch = null; clear(); return; }
    const { clientX: x, clientY: y } = event.touches[0];
    if (!touch.vertical) {
      if (Math.max(Math.abs(x - touch.x), Math.abs(y - touch.y)) < 8) return;
      if (Math.abs(x - touch.x) >= Math.abs(y - touch.y)) { touch = null; release(); return; }
      touch.vertical = true;
    }
    move(y - touch.lastY);
    touch.lastY = y;
  }, passive);
  function endTouch() { touch = null; release(); }
  shell.addEventListener("touchend", endTouch, passive);
  shell.addEventListener("touchcancel", endTouch, passive);

  shell.addEventListener("wheel", event => {
    if (touch || event.ctrlKey || Math.abs(event.deltaX) >= Math.abs(event.deltaY) ||
        event.target.closest("header, button, input") || !available()) return;
    const unit = event.deltaMode === 1 ? 16 : event.deltaMode === 2 ? innerHeight : 1;
    move(-event.deltaY * unit);
    clearTimeout(wheelTimer);
    if (pull) wheelTimer = setTimeout(release, 85);
  }, passive);

  function reset() { touch = null; clear(); }
  document.addEventListener("beforetoggle", event => {
    if (event.target instanceof HTMLDialogElement && event.newState === "open") reset();
  }, true);
  motion.addEventListener("change", reset);
  window.addEventListener("blur", reset);
  window.addEventListener("hashchange", reset);
  document.addEventListener("visibilitychange", reset);
})();
