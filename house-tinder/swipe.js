"use strict";

// One controller owns the visible card until it leaves the deck.
window.HouseSwipe = function houseSwipe(card, under, {commit, advance, browse=false}) {
  const glows = browse ? {} : {
    pass:document.querySelector(".glow-pass"), like:document.querySelector(".glow-like"),
    "super-like":document.querySelector(".glow-super")
  };
  const buttons = {};
  for (const name of Object.keys(glows)) buttons[name] = document.querySelector(".actions .action."+name);
  let activeChoice = null;
  const scroller = card.closest(".scroll-content");
  const header = scroller.querySelector(".app-header");
  function checkSpace() {
    card.classList.toggle("scrollable-summary", card.offsetHeight + header.offsetHeight > scroller.clientHeight + 1);
  }
  const sizeObserver = new ResizeObserver(checkSpace);
  for (const el of [scroller,header,card]) sizeObserver.observe(el);
  checkSpace();
  const stamp = card.querySelector(".swipe-stamp");
  const motion = matchMedia("(prefers-reduced-motion: reduce)");
  const lifetime = new AbortController();
  const options = {signal: lifetime.signal};
  const clamp = (value, min, max) => Math.max(min, Math.min(max, value));
  let width = card.offsetWidth, height = card.offsetHeight;
  let pointer = null;
  let frame = 0;
  let x = 0, y = 0, tilt = 1;
  let returning = false, exiting = false, suppressClick = false;
  const animations = [];

  function transform(dx, dy, angle) {
    return `translate3d(${dx}px, ${dy}px, 0) rotate(${angle}deg)`;
  }

  function dragChoice() {
    if (!browse && y < -Math.abs(x) * 1.25) return "super-like";
    if (x && Math.abs(x) >= Math.abs(y)) return x > 0 ? "like" : "pass";
    return null;
  }

  function showChoice(choice, strength) {
    if (browse) return;
    for (const [name, glow] of Object.entries(glows)) glow.style.opacity = name === choice ? strength : 0;
    if (choice !== activeChoice) {
      if (activeChoice) buttons[activeChoice].style.removeProperty("--swipe-strength");
      activeChoice = choice;
      stamp.className = "swipe-stamp"+(choice ? " "+choice : "");
      if (choice) {
        stamp.replaceChildren(buttons[choice].querySelector(".icon").cloneNode(true));
        if (choice === "super-like") stamp.append("SUPER LIKE");
      } else stamp.replaceChildren();
    }
    if (choice) buttons[choice].style.setProperty("--swipe-strength",strength);
    if (choice === "super-like") card.style.setProperty("--star-strength",strength);
    else card.style.removeProperty("--star-strength");
    stamp.style.opacity = strength;
  }

  function distanceToCommit(choice) {
    return choice === "super-like" ? clamp(height * .23, 82, 145) : Math.min(115, width * .28);
  }

  function paint() {
    const choice = dragChoice();
    const vertical = choice === "super-like";
    const strength = choice ? Math.min(1, (vertical ? -y : Math.abs(x)) / distanceToCommit(choice)) : 0;
    const angle = motion.matches ? 0 : clamp(x / width * (vertical ? 5 : 18) * tilt, -16, 16);
    card.style.transform = transform(x, y, angle);
    showChoice(choice, strength);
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

  async function choose(choice, vx = 0, vy = 0) {
    if (exiting || pointer) return;
    stopFrame();
    exiting = true;
    paint();
    const accepted = browse || await commit(choice);
    if (lifetime.signal.aborted) return;
    if (!accepted) {
      exiting = false;
      snapBack();
      return;
    }
    if (motion.matches) { advance(); return; }

    const app = card.closest(".app");
    const vertical = choice === "super-like";
    const direction = choice === "pass" ? -1 : 1;
    // Clear the clipped app even when the grab point is at a rotated corner.
    const travel = vertical ? Math.max(app.clientHeight, height) + 80 : app.clientWidth + height * .45;
    const delta = vertical ? y : x;
    const end = Math.max(travel, Math.abs(delta) + 80) * (vertical ? -1 : direction);
    const speed = clamp(Math.abs(vertical ? vy : vx), 1.35, 4);
    const duration = clamp(Math.abs(end - delta) / speed, 155, 340);
    const endX = vertical ? x + clamp(vx * duration * .4, -width * .25, width * .25) : end;
    const endY = vertical ? end : y + clamp(vy * duration * .55, -width * .55, width * .55);
    const timing = {duration, easing: "cubic-bezier(.18,.42,.54,1)", fill: "forwards"};
    const flight = card.animate([
      {transform: card.style.transform},
      {transform: transform(endX, endY, vertical ? 0 : direction * tilt * 19)}
    ], timing);
    animations.push(flight);
    flight.onfinish = advance;
    if (under) animations.push(under.animate([
      {transform: under.style.transform}, {transform: "none"}
    ], timing));
    if (browse) return;
    const glow = glows[choice];
    const opacity = Number(glow.style.opacity);
    showChoice(choice, 1);
    animations.push(glow.animate([
      {opacity}, {opacity: .95, offset: .24}, {opacity: 0}
    ], timing));
  }

  card.addEventListener("pointerdown", event => {
    if (exiting || pointer || !event.isPrimary || event.button !== 0) return;
    suppressClick = false;
    if (event.target.closest(".photo-nav,.details-link")) return;
    const rect = card.parentElement.getBoundingClientRect();
    width = rect.width;
    height = rect.height;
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
      if (Math.max(dx, dy) < 7) return;
      // Overflowing summaries still support native vertical scrolling on touch.
      if (event.pointerType === "touch" && dy > dx && card.classList.contains("scrollable-summary") &&
          pointer.target.closest(".card-copy")) return;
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
    const choice = dragChoice();
    if (!choice) { snapBack(); return; }
    const vertical = choice === "super-like";
    const distance = vertical ? -y : Math.abs(x);
    const flick = vertical
      ? distance >= 48 && vy < -.7 && -vy > Math.abs(vx) * 1.25
      : distance >= 22 && Math.abs(vx) >= .55 && Math.sign(vx) === Math.sign(x) && Math.abs(vx) > Math.abs(vy);
    if (flick || distance >= distanceToCommit(choice)) choose(choice, vx, vy);
    else snapBack();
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
      sizeObserver.disconnect();
      stopFrame();
      for (const animation of animations) {
        animation.onfinish = null;
        animation.cancel();
      }
      if (under) under.style.removeProperty("transform");
      showChoice(null, 0);
    }
  };
};
