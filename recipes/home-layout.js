(() => {
  "use strict";

  const list = document.getElementById("recipe-list");
  const buttons = document.querySelectorAll(".layout-options button");
  const key = "kins-cookbook.home-layout.v1";

  function showLayout(layout) {
    list.dataset.layout = layout;
    for (const button of buttons) button.setAttribute("aria-pressed", String(button.value === layout));
  }
  function chooseLayout(layout) {
    showLayout(layout);
    try { localStorage.setItem(key, layout); }
    catch { /* The layout still works for the current visit. */ }
  }
  try { showLayout(localStorage.getItem(key) === "grid" ? "grid" : "list"); }
  catch { showLayout("list"); }
  for (const button of buttons) {
    button.addEventListener("click", () => {
      chooseLayout(button.value);
      document.getElementById("options-dialog").close();
    });
  }

  function pinchLayout(spreading, x, y, target) {
    const layout = spreading ? "grid" : "list";
    if (layout === list.dataset.layout || !list.offsetHeight || document.querySelector("dialog[open]")) return;
    // Whilst browsing further down, keep the recipe under the gesture at the same height.
    const card = document.elementFromPoint(x, y)?.closest(".recipe-card") || target.closest(".recipe-card");
    const before = scrollY > 0 && list.contains(card) && card.getBoundingClientRect();
    chooseLayout(layout);
    if (before) {
      const fraction = Math.max(0, Math.min(1, (y - before.top) / before.height));
      const after = card.getBoundingClientRect();
      window.scrollBy(0, after.top + fraction * after.height - y);
    }
  }

  // Wait for deliberate separation; parallel two-finger motion is not a pinch.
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
    if (Math.abs(change) < Math.max(20, initialSpan * .18)) return;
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
    if (Math.abs(wheelDelta) < 18) return;
    wheelDone = true;
    pinchLayout(wheelDelta < 0, event.clientX, event.clientY, event.target);
  }, { passive: true });

  // Desktop Safari exposes trackpad pinch as a cumulative scale.
  if (!navigator.maxTouchPoints) {
    let gestureDone = false;
    list.addEventListener("gesturestart", () => { gestureDone = false; });
    list.addEventListener("gesturechange", event => {
      if (gestureDone || Math.abs(event.scale - 1) < .18) return;
      gestureDone = true;
      pinchLayout(event.scale > 1, event.clientX, event.clientY, event.target);
    });
  }
})();
