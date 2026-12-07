(() => {
  "use strict";

  const list = document.getElementById("recipe-list");
  const home = document.getElementById("home-view");
  const shell = home.closest(".app-shell");
  const motion = matchMedia("(prefers-reduced-motion: no-preference)");
  let edge = 0, pull = 0, rows = [], touch = null, wheelTimer;
  const resistance = 105;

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
      let travel = Math.min(32, 5 + fromEdge * 0.052);
      // A short list can reach both ends. Leave room for its header on an upward pull.
      if (direction < 0) travel = Math.min(travel, 8 + rect.top - bounds.top);
      rows.push({ card, offset: direction * travel });
    }
  }

  function paint() {
    const strength = pull / (resistance + pull);
    for (const { card, offset } of rows) {
      card.style.transform = `translateY(${offset * strength}px) scaleY(${1 + 0.018 * strength})`;
    }
  }

  function catchReturn() {
    const animation = rows[0]?.animation;
    if (!animation) return;
    const progress = animation.effect.getComputedTiming().progress ?? 1;
    const strength = Math.max(0, 1 - progress) * pull / (resistance + pull);
    pull = resistance * strength / (1 - strength);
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
    pull = Math.max(0, Math.min(500, pull + edge * delta));
    if (pull) paint();
    else clear();
  }

  function release() {
    if (!pull || rows[0]?.animation) return;
    for (const row of rows) {
      row.animation = row.card.animate([{ transform: row.card.style.transform }, { transform: "none" }],
        { duration: 240, easing: "cubic-bezier(.2,.85,.3,1.12)" });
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
