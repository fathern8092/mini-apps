"use strict";

// One controller owns the visible card until it leaves the deck.
window.HouseSwipe = function houseSwipe(card, under, {commit, advance}) {
  const pass = document.querySelector(".glow-pass");
  const like = document.querySelector(".glow-like");
  const stamp = card.querySelector(".swipe-stamp");
  const motion = matchMedia("(prefers-reduced-motion: reduce)");
  const lifetime = new AbortController();
  const options = {signal: lifetime.signal};
  const clamp = (value, min, max) => Math.max(min, Math.min(max, value));
  let width = card.offsetWidth;
  let pointer = null;
  let frame = 0;
  let x = 0, y = 0, tilt = 1;
  let returning = false, exiting = false, suppressClick = false;
  const animations = [];

  function transform(dx, dy, angle) {
    return `translate3d(${dx}px, ${dy}px, 0) rotate(${angle}deg)`;
  }

  function showChoice(direction, strength) {
    const isLike = direction > 0;
    like.style.opacity = isLike ? strength : 0;
    pass.style.opacity = isLike ? 0 : strength;
    const label = isLike ? "LIKE" : "NOPE";
    if (stamp.textContent !== label) stamp.textContent = label;
    stamp.classList.toggle("pass", !isLike);
    stamp.style.opacity = strength;
  }

  function paint() {
    const strength = Math.min(1, Math.abs(x) / (width * .28));
    const angle = motion.matches ? 0 : clamp(x / width * 18 * tilt, -16, 16);
    card.style.transform = transform(x, y, angle);
    showChoice(x, strength);
    if (under) {
      const depth = motion.matches ? 0 : 1 - strength;
      under.style.transform = `translateY(${6 * depth}px) scale(${1 - .025 * depth})`;
    }
  }

  function stopFrame() {
    cancelAnimationFrame(frame);
    frame = 0;
    returning = false;
  }

  function snapBack() {
    stopFrame();
    const start = performance.now(), startX = x, startY = y;
    returning = true;
    function step(now) {
      // Critically damped return, sampled by elapsed time on any refresh rate.
      const t = Math.max(0, now - start) / 36;
      const remaining = motion.matches || t > 8 ? 0 : (1 + t) * Math.exp(-t);
      x = startX * remaining;
      y = startY * remaining;
      paint();
      if (remaining) frame = requestAnimationFrame(step);
      else stopFrame();
    }
    step(start);
  }

  function choose(choice, vx = 0, vy = 0) {
    if (exiting || pointer) return;
    stopFrame();
    exiting = true;
    paint();
    commit(choice);
    if (motion.matches) { advance(); return; }

    const direction = choice === "like" ? 1 : -1;
    // Clear the clipped app even when the grab point is at a rotated corner.
    const travel = Math.max(card.closest(".app").clientWidth + card.offsetHeight * .45, Math.abs(x) + 80);
    const endX = direction * travel;
    const remaining = Math.abs(endX - x);
    const speed = clamp(Math.abs(vx), 1.35, 4);
    const duration = clamp(remaining / speed, 155, 340);
    const endY = y + clamp(vy * duration * .55, -width * .55, width * .55);
    const timing = {duration, easing: "cubic-bezier(.18,.42,.54,1)", fill: "forwards"};
    const flight = card.animate([
      {transform: card.style.transform},
      {transform: transform(endX, endY, direction * tilt * 19)}
    ], timing);
    animations.push(flight);
    if (under) animations.push(under.animate([
      {transform: under.style.transform}, {transform: "none"}
    ], timing));
    const glow = direction > 0 ? like : pass;
    animations.push(glow.animate([
      {opacity: Number(glow.style.opacity)}, {opacity: .95, offset: .24}, {opacity: 0}
    ], timing));
    stamp.textContent = direction > 0 ? "LIKE" : "NOPE";
    stamp.classList.toggle("pass", direction < 0);
    stamp.style.opacity = 1;
    flight.onfinish = advance;
  }

  card.addEventListener("pointerdown", event => {
    if (exiting || pointer || !event.isPrimary || event.button !== 0) return;
    suppressClick = false;
    if (event.target.closest(".photo-nav,.details-link")) return;
    const rect = card.parentElement.getBoundingClientRect();
    width = rect.width;
    if (!returning) {
      const grabX = event.clientX - rect.left, grabY = event.clientY - rect.top;
      card.style.transformOrigin = `${grabX}px ${grabY}px`;
      tilt = grabY < rect.height / 2 ? 1 : -1;
    }
    stopFrame();
    // Keep capture on the original hit target, including nested photo controls.
    // Transferring it mid-drag emits a bubbling lostpointercapture on touchscreens.
    const target = event.target;
    target.setPointerCapture(event.pointerId);
    pointer = {id: event.pointerId, target, startX: event.clientX, startY: event.clientY,
      baseX: x, baseY: y, dragging: false, samples: [event]};
  }, options);

  function sample(event) {
    const samples = pointer.samples;
    samples.push(event);
    while (samples.length > 1 && event.timeStamp - samples[0].timeStamp > 85) samples.shift();
    x = pointer.baseX + event.clientX - pointer.startX;
    y = pointer.baseY + event.clientY - pointer.startY;
  }

  function move(event) {
    if (!pointer || event.pointerId !== pointer.id) return;
    if (!pointer.dragging) {
      const dx = Math.abs(event.clientX - pointer.startX);
      const dy = Math.abs(event.clientY - pointer.startY);
      // Wait for horizontal intent. Native pan-y sends pointercancel for a scroll.
      if (dx < 5 || dx < dy) return;
      pointer.dragging = true;
      suppressClick = true;
      card.classList.add("dragging");
    }
    for (const point of event.getCoalescedEvents?.() || []) sample(point);
    sample(event);
    if (!frame) frame = requestAnimationFrame(() => { frame = 0; paint(); });
  }

  function release(pointerId, upEvent) {
    if (!pointer || pointer.id !== pointerId) return;
    const {dragging, samples} = pointer;
    if (dragging && upEvent) sample(upEvent);
    pointer = null;
    card.classList.remove("dragging");
    stopFrame();
    if (!dragging && !x && !y) return;
    if (!upEvent || !dragging) { snapBack(); return; }
    const first = samples[0];
    const elapsed = Math.max(1, upEvent.timeStamp - first.timeStamp);
    const vx = (upEvent.clientX - first.clientX) / elapsed;
    const vy = (upEvent.clientY - first.clientY) / elapsed;
    const flick = Math.abs(x) >= 22 && Math.abs(vx) >= .55 &&
      Math.sign(vx) === Math.sign(x) && Math.abs(vx) > Math.abs(vy);
    if (flick || Math.abs(x) >= Math.min(115, width * .28)) {
      choose(x > 0 ? "like" : "pass", vx, vy);
    } else snapBack();
  }

  // A second finger cancels the drag before a pinch can become a decision.
  window.addEventListener("pointerdown", event => {
    if (pointer && event.pointerType === "touch" && !event.isPrimary) {
      suppressClick = true;
      release(pointer.id);
    }
  }, options);
  window.addEventListener("pointermove", move, options);
  window.addEventListener("pointerup", e => release(e.pointerId, e), options);
  window.addEventListener("pointercancel", e => release(e.pointerId), options);
  card.addEventListener("lostpointercapture", e => {
    if (e.target === pointer?.target) release(e.pointerId);
  }, options);
  card.addEventListener("click", event => {
    if (suppressClick && event.detail) {
      event.preventDefault();
      event.stopPropagation();
      suppressClick = false;
    }
  }, {...options, capture: true});

  return {
    choose,
    get exiting() { return exiting; },
    get busy() { return !!pointer || returning || exiting; },
    destroy() {
      lifetime.abort();
      stopFrame();
      for (const animation of animations) {
        animation.onfinish = null;
        animation.cancel();
      }
      if (under) under.style.removeProperty("transform");
      pass.style.opacity = like.style.opacity = 0;
    }
  };
};
