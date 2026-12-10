(() => {
  "use strict";
  const dialog = document.getElementById("photo-viewer");
  const stage = dialog.querySelector(".photo-stage");
  const image = stage.querySelector("img");
  const close = document.getElementById("close-photo");
  const smaller = document.getElementById("photo-zoom-out");
  const larger = document.getElementById("photo-zoom-in");
  const maxZoom = 5;
  const pointers = new Map();
  let scale = 1, x = 0, y = 0, gesture = null;
  let opener = null;
  const clamp = (value, min, max) => Math.max(min, Math.min(max, value));

  function paint() {
    const width = stage.clientWidth, height = stage.clientHeight;
    if (!width || !height || !image.naturalWidth) return;
    const fit = Math.min(width / image.naturalWidth, height / image.naturalHeight);
    const limitX = Math.max(0, (image.naturalWidth * fit * scale - width) / 2);
    const limitY = Math.max(0, (image.naturalHeight * fit * scale - height) / 2);
    x = clamp(x, -limitX, limitX);
    y = clamp(y, -limitY, limitY);
    image.style.transform = 'translate(' + x + 'px,' + y + 'px) scale(' + scale + ')';
    smaller.disabled = scale <= 1;
    larger.disabled = scale >= maxZoom;
    stage.classList.toggle("zoomed", scale > 1);
  }

  function touchPosition() {
    const [a, b] = pointers.values();
    if (!a) return null;
    if (!b) return { x: a.x, y: a.y, distance: 0 };
    return { x: (a.x + b.x) / 2, y: (a.y + b.y) / 2, distance: Math.hypot(b.x - a.x, b.y - a.y) };
  }
  function rebase() {
    const point = touchPosition();
    gesture = point && { point, x, y, scale };
  }
  // Keep the image point under the fingers anchored as their midpoint moves.
  function transform(start, point, nextScale) {
    scale = clamp(nextScale, 1, maxZoom);
    const ratio = scale / start.scale;
    const cx = stage.clientWidth / 2, cy = stage.clientHeight / 2;
    x = point.x - cx - (start.point.x - cx - start.x) * ratio;
    y = point.y - cy - (start.point.y - cy - start.y) * ratio;
    paint();
  }
  function zoomBy(factor, point = { x: stage.clientWidth / 2, y: stage.clientHeight / 2 }) {
    transform({ x, y, scale, point }, point, scale * factor);
    rebase();
  }

  // Consume the native pinch so the browser doesn't suppress the next tap on the controls.
  stage.addEventListener("touchstart", event => {
    if (event.touches.length > 1 && event.cancelable) event.preventDefault();
  }, { passive: false });
  stage.addEventListener("pointerdown", event => {
    if (event.button !== 0 || pointers.size >= 2) return;
    pointers.set(event.pointerId, { x: event.clientX, y: event.clientY });
    stage.setPointerCapture(event.pointerId);
    rebase();
  });
  stage.addEventListener("pointermove", event => {
    if (!pointers.has(event.pointerId)) return;
    pointers.set(event.pointerId, { x: event.clientX, y: event.clientY });
    const point = touchPosition();
    const change = gesture.point.distance ? point.distance / gesture.point.distance : 1;
    transform(gesture, point, gesture.scale * change);
  });
  for (const type of ["pointerup", "pointercancel", "lostpointercapture"]) {
    stage.addEventListener(type, event => { if (pointers.delete(event.pointerId)) rebase(); });
  }
  stage.addEventListener("wheel", event => {
    event.preventDefault();
    const delta = event.deltaY * (event.deltaMode === 1 ? 16 : event.deltaMode === 2 ? stage.clientHeight : 1);
    zoomBy(Math.exp(-delta * 0.008), { x: event.clientX, y: event.clientY });
  }, { passive: false });
  dialog.addEventListener("keydown", event => {
    if (scale === 1 || event.altKey || event.ctrlKey || event.metaKey) return;
    switch (event.key) {
      case "ArrowLeft": x += 64; break;
      case "ArrowRight": x -= 64; break;
      case "ArrowUp": y += 64; break;
      case "ArrowDown": y -= 64; break;
      default: return;
    }
    event.preventDefault();
    paint(); rebase();
  });
  smaller.addEventListener("click", () => zoomBy(1 / 1.5));
  larger.addEventListener("click", () => zoomBy(1.5));
  new ResizeObserver(() => { if (dialog.open) { paint(); rebase(); } }).observe(stage);
  image.addEventListener("load", paint);

  function show(button) {
    if (dialog.open) return;
    opener = button;
    const source = button.querySelector("img");
    scale = 1; x = 0; y = 0;
    image.alt = source.alt;
    image.src = source.currentSrc || source.src;
    dialog.showModal();
    paint();
  }
  function dismiss() {
    if (!dialog.open) return;
    dialog.close();
    if (history.state?.cookbookPhoto) history.back();
  }
  close.addEventListener("click", dismiss);
  dialog.addEventListener("cancel", event => { event.preventDefault(); dismiss(); });
  dialog.addEventListener("close", () => {
    if (dialog.open) return;
    pointers.clear(); rebase();
    image.removeAttribute("src");
    image.style.removeProperty("transform");
    if (opener && !opener.isConnected) visibleTrigger(opener.dataset.photoId)?.focus({ preventScroll: true });
    opener = null;
  });
  function visibleTrigger(id) {
    return Array.from(document.querySelectorAll(".recipe-photo-trigger")).find(button =>
      button.dataset.photoId === id && button.getClientRects().length);
  }
  window.addEventListener("popstate", event => {
    const id = event.state?.cookbookPhoto;
    if (id) {
      const button = visibleTrigger(id);
      if (button) show(button);
    } else if (dialog.open) dialog.close();
  });

  window.RecipePhotoViewer = { trigger(recipe) {
    const button = document.createElement("button");
    button.type = "button";
    button.disabled = true;
    button.className = "recipe-photo-trigger";
    button.dataset.photoId = recipe.id;
    button.setAttribute("aria-label", "View full-screen photo of " + recipe.title);
    button.setAttribute("aria-haspopup", "dialog");
    button.setAttribute("aria-controls", dialog.id);
    const photo = new Image();
    photo.className = "recipe-photo";
    photo.alt = recipe.photo.alt || recipe.title;
    photo.addEventListener("error", () => { button.hidden = true; });
    photo.addEventListener("load", () => {
      button.disabled = false;
      if (history.state?.cookbookPhoto === recipe.id && button.getClientRects().length) show(button);
    });
    photo.src = recipe.photo.src;
    button.append(photo);
    button.addEventListener("click", () => {
      if (history.state?.cookbookPhoto !== recipe.id) history.pushState({ ...history.state, cookbookPhoto: recipe.id }, "");
      show(button);
    });
    return button;
  } };
})();
