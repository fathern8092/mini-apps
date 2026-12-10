(function () {
  "use strict";
  const connection = window.MiniAppsConnection;
  const $ = id => document.getElementById(id);
  const defaultAddress = "https://sleevenote.thedosullivan.workers.dev";
  let busy = false, dirty = false, ownChange = false, generation = 0, controller;

  function message(text, error = false) {
    $("connection-message").textContent = text;
    $("connection-message").hidden = !text;
    $("connection-message").classList.toggle("error", error);
    $("connection-message").setAttribute("role", error ? "alert" : "status");
  }

  function savedState() {
    const saved = connection.read();
    $("saved-state").textContent = dirty ? "Unsaved changes" : saved ? "Connection saved" : "Not connected";
    $("saved-state").classList.toggle("connected", !!saved && !dirty);
    $("disconnect").hidden = !saved;
    return saved;
  }

  function populate() {
    const saved = savedState();
    $("service-url").value = saved?.url || defaultAddress;
    $("access-code").value = saved?.token || "";
  }

  function setBusy(value) {
    busy = value;
    for (const id of ["service-url", "access-code", "save-connection", "disconnect", "show-code"]) $(id).disabled = value;
    $("connection-form").setAttribute("aria-busy", String(value));
    $("save-connection").textContent = value ? "Checking…" : "Check & save";
  }

  function features(data) {
    const labels = {
      "sleevenote.scan": "Record identification",
      "sleevenote.album-match": "Album research and recommendations",
      "kart-klub.scan": "Game identification",
      "recipes.shopping-list": "Shopping-list ingredient matching",
      "recipes.parse": "Pasted recipe organisation",
      "recipes.photo": "Recipe photo generation"
    };
    const available = (data.capabilities || []).filter(name => labels[name]);
    if (data.shoppingList && !available.includes("recipes.shopping-list")) available.push("recipes.shopping-list");
    $("feature-list").replaceChildren(...available.map(name => {
      const li = document.createElement("li"); li.textContent = labels[name]; return li;
    }));
    $("checked-features").hidden = !available.length;
  }

  function edited() {
    dirty = true;
    savedState();
    message("");
    $("checked-features").hidden = true;
  }

  $("service-url").addEventListener("input", edited);
  $("access-code").addEventListener("input", edited);
  $("show-code").addEventListener("click", () => {
    const show = $("access-code").type === "password";
    $("access-code").type = show ? "text" : "password";
    $("show-code").textContent = show ? "Hide" : "Show";
    $("show-code").setAttribute("aria-label", show ? "Hide access code" : "Show access code");
    $("show-code").setAttribute("aria-pressed", String(show));
  });

  $("connection-form").addEventListener("submit", async event => {
    event.preventDefault();
    if (busy) return;
    let address = $("service-url").value.trim();
    try { const url = new URL(address); if (url.pathname === "/" && !url.search && !url.hash && !url.username && !url.password) address = url.origin; } catch { /* Shared validation explains invalid input. */ }
    const next = { url: address, token: $("access-code").value.trim() };
    const ownGeneration = ++generation;
    controller = new AbortController();
    setBusy(true);
    message("Checking the connection…");
    $("checked-features").hidden = true;
    try {
      const data = await connection.check(next, { signal: controller.signal });
      if (ownGeneration !== generation) return;
      ownChange = true;
      const result = connection.save(next);
      ownChange = false;
      dirty = false;
      populate();
      features(data);
      message(result.persistent ? "Connection checked and saved. Return to any app to use it." : "Connection checked, but this browser blocked saving it. It is available only on this settings page; allow browser storage before connecting the other apps.", !result.persistent);
      if (!result.persistent) $("saved-state").textContent = "Not saved to this browser";
    } catch (error) {
      ownChange = false;
      if (ownGeneration !== generation || error?.name === "AbortError") return;
      message(error?.message || "The connection could not be checked. Your saved connection has been kept.", true);
    } finally {
      if (ownGeneration === generation) { controller = null; setBusy(false); }
    }
  });

  $("disconnect").addEventListener("click", () => {
    generation++;
    controller?.abort(); controller = null;
    ownChange = true;
    const result = connection.clear();
    ownChange = false;
    dirty = false;
    populate();
    $("access-code").type = "password";
    $("show-code").textContent = "Show";
    $("show-code").setAttribute("aria-label", "Show access code");
    $("show-code").setAttribute("aria-pressed", "false");
    $("checked-features").hidden = true;
    message(result.persistent ? "Disconnected on this browser." : "Disconnected on this page, but the browser blocked clearing the saved connection. Allow browser storage, then disconnect again to clear it for the other apps.", !result.persistent);
    if (!result.persistent) $("disconnect").hidden = false;
  });

  connection.onChange(() => {
    if (ownChange) return;
    if (busy) {
      generation++; controller?.abort(); controller = null;
      setBusy(false);
      message("The saved connection changed in another app. Check your details and save again.", true);
    }
    if (!dirty) populate(); else savedState();
    $("checked-features").hidden = true;
  });
  populate();
})();
