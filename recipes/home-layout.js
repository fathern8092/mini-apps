(() => {
  "use strict";

  const list = document.getElementById("recipe-list");
  const buttons = document.querySelectorAll(".layout-options button");
  const levels = Array.from(buttons, button => button.value);
  const key = "kins-cookbook.home-layout.v1";
  const root = document.documentElement;
  const motionPreference = matchMedia("(prefers-reduced-motion: no-preference)");
  let morph = null;

  function showLayout(layout) {
    list.dataset.layout = layout;
    for (const button of buttons) button.setAttribute("aria-pressed", String(button.value === layout));
  }
  function nameNearbyCards(run) {
    // Measure first, then assign names, so the browser can batch layout work.
    const nearby = [];
    for (const card of list.children) {
      if (card.hidden) continue;
      const box = card.getBoundingClientRect();
      if (box.top > innerHeight + 24) break;
      if (box.bottom < -24 || run.parts.has(card)) continue;
      const thumbnail = card.querySelector(".card-image");
      const photo = thumbnail.querySelector("img");
      const source = thumbnail.classList.contains("has-photo") && photo?.currentSrc;
      nearby.push({ card, thumbnail, source, background: source && getComputedStyle(thumbnail).backgroundColor });
    }
    for (const { card, thumbnail, source, background } of nearby) {
      const parts = [
        [card, "tile"],
        [thumbnail, "photo"],
        [card.querySelector(".card-copy"), "caption"]
      ];
      for (const [part, prefix] of parts) {
        part.style.viewTransitionName = CSS.escape("home-" + prefix + "-" + card.dataset.id);
        run.parts.add(part);
      }
      if (source) {
        // A captured square has already lost pixels that a wider thumbnail needs.
        // Paint the original into the browser's interpolated frame at every size.
        const sheet = run.styles.sheet;
        const index = sheet.insertRule(`:root::view-transition-image-pair(${thumbnail.style.viewTransitionName}) {}`);
        const style = sheet.cssRules[index].style;
        style.backgroundImage = "url(" + JSON.stringify(source) + ")";
        style.backgroundColor = background;
        thumbnail.style.viewTransitionClass = "layout-crop";
        if (card.getAttribute("role") === "checkbox") {
          thumbnail.style.setProperty("--layout-badge-name", CSS.escape("home-badge-" + card.dataset.id));
        }
      }
    }
  }
  function clearMorph(run) {
    if (morph !== run) return;
    for (const part of run.parts) {
      part.style.removeProperty("view-transition-name");
      if (part.style.viewTransitionClass === "layout-crop") {
        part.style.removeProperty("view-transition-class");
        part.style.removeProperty("--layout-badge-name");
      }
    }
    run.styles.remove();
    delete root.dataset.layoutMotion;
    delete root.dataset.layoutFrom;
    morph = null;
  }
  function stopMorph() {
    if (!morph) return;
    morph.transition.skipTransition();
    clearMorph(morph);
  }
  function chooseLayout(layout, card, y) {
    if (layout === (morph?.layout || list.dataset.layout)) return;
    stopMorph();
    if (layout === list.dataset.layout) return;
    const before = card?.getBoundingClientRect();
    function apply() {
      showLayout(layout);
      if (before && card.isConnected && !card.hidden) {
        const fraction = Math.max(0, Math.min(1, (y - before.top) / before.height));
        const after = card.getBoundingClientRect();
        window.scrollBy(0, after.top + fraction * after.height - y);
      }
      try { localStorage.setItem(key, layout); }
      catch { /* The layout still works for the current visit. */ }
    }
    if (!document.startViewTransition || !CSS.supports("view-transition-class: layout-photo") ||
        !motionPreference.matches || !list.offsetHeight || root.hasAttribute("data-card-motion")) {
      apply();
      return;
    }

    const run = { layout, parts: new Set(), styles: document.createElement("style") };
    document.head.append(run.styles);
    morph = run;
    root.dataset.layoutFrom = list.dataset.layout;
    root.dataset.layoutMotion = layout;
    nameNearbyCards(run);
    run.transition = document.startViewTransition(() => {
      if (morph !== run) return;
      apply();
      nameNearbyCards(run);
    });
    run.transition.finished.then(() => clearMorph(run), () => clearMorph(run));
  }
  try {
    const saved = localStorage.getItem(key);
    showLayout(levels.includes(saved) ? saved : "list");
  }
  catch { showLayout("list"); }
  for (const button of buttons) {
    button.addEventListener("click", () => {
      document.getElementById("options-dialog").close();
      const x = innerWidth / 4, y = innerHeight / 2;
      const card = scrollY > 0 ? document.elementFromPoint(x, y)?.closest(".recipe-card") : null;
      chooseLayout(button.value, card, y);
    });
  }
  window.addEventListener("hashchange", stopMorph);
  document.addEventListener("beforetoggle", event => {
    if (event.target instanceof HTMLDialogElement && event.newState === "open") stopMorph();
  }, true);

  function pinchLayout(spreading, x, y, target) {
    const current = levels.indexOf(morph?.layout || list.dataset.layout);
    const layout = levels[current + (spreading ? 1 : -1)];
    if (!layout) return;
    if (!list.offsetHeight || document.querySelector("dialog[open]")) return;
    // Whilst browsing further down, keep the recipe under the gesture at the same height.
    const card = document.elementFromPoint(x, y)?.closest(".recipe-card") || target.closest(".recipe-card");
    chooseLayout(layout, card, y);
  }

  // A short change in finger spacing triggers the switch while both fingers are down.
  const pinchFraction = .10;
  const minPinchPixels = 12;
  const span = (a, b) => Math.hypot(a.clientX - b.clientX, a.clientY - b.clientY);
  let initialSpan = 0, touchDone = false;
  list.addEventListener("touchstart", event => {
    if (event.touches.length === 1) { initialSpan = 0; touchDone = false; return; }
    const [a, b] = event.touches;
    if (event.touches.length !== 2 || !list.contains(a.target) || !list.contains(b.target)) {
      initialSpan = 0; touchDone = true; return;
    }
    if (!touchDone) initialSpan = span(a, b);
    if (event.cancelable) event.preventDefault();
  }, { passive: false });
  list.addEventListener("touchmove", event => {
    if (!initialSpan || touchDone || event.touches.length !== 2) return;
    if (event.cancelable) event.preventDefault();
    const [a, b] = event.touches;
    const change = span(a, b) - initialSpan;
    const threshold = Math.min(18, Math.max(minPinchPixels, initialSpan * pinchFraction));
    if (Math.abs(change) < threshold) return;
    touchDone = true;
    pinchLayout(change > 0, (a.clientX + b.clientX) / 2, (a.clientY + b.clientY) / 2, a.target);
  }, { passive: false });
  function endTouch(event) {
    if (!initialSpan && !touchDone) return;
    if (event.cancelable) event.preventDefault();
    initialSpan = 0;
    touchDone = event.touches.length > 0;
  }
  list.addEventListener("touchend", endTouch, { passive: false });
  list.addEventListener("touchcancel", endTouch, { passive: false });

  // Trackpads send a burst of Ctrl+wheel events in Chromium and Firefox.
  let lastWheel = -Infinity, wheelDelta = 0, wheelDone = false;
  list.addEventListener("wheel", event => {
    if (!event.ctrlKey) return;
    if (event.timeStamp - lastWheel > 220) { wheelDelta = 0; wheelDone = false; }
    lastWheel = event.timeStamp;
    if (wheelDone) return;
    const unit = event.deltaMode === 1 ? 16 : event.deltaMode === 2 ? innerHeight : 1;
    wheelDelta += event.deltaY * unit;
    if (Math.abs(wheelDelta) < minPinchPixels) return;
    wheelDone = true;
    pinchLayout(wheelDelta < 0, event.clientX, event.clientY, event.target);
  }, { passive: true });

  // Desktop Safari exposes trackpad pinch as a cumulative scale.
  if (!navigator.maxTouchPoints) {
    let gestureDone = false;
    list.addEventListener("gesturestart", () => { gestureDone = false; });
    list.addEventListener("gesturechange", event => {
      if (gestureDone || Math.abs(event.scale - 1) < pinchFraction) return;
      gestureDone = true;
      pinchLayout(event.scale > 1, event.clientX, event.clientY, event.target);
    });
  }
})();
