"use strict";

// Only the application shell is cached. Recipes and saves always use the server.
const CACHE_PREFIX = "kins-cookbook-";
const CACHE_NAME = CACHE_PREFIX + "v144";
const SCOPE = new URL(self.registration.scope);
const SHELL = [
  "./", "./index.html", "./style.css", "./style.css?v=photo-before-actions", "./model.js", "./model.js?v=compact-sort", "./home-selection.js", "./home-selection.js?v=library-selection", "./home-overscroll.js", "./home-overscroll.js?v=pull-360", "./home-layout.js?v=card-edges", "./app.js", "./app.js?v=photo-before-actions", "../shared/connection.js", "../shared/connection.js?v=generate-photo", "./recipe-photo.mjs", "./edit-ai.mjs", "./edit-ai.mjs?v=recipe-header-tools", "../shared/recipe-edit-format.mjs", "../shared/recipe-edit-format.mjs?v=inline-steps",
  "./shopping.css", "./shopping.css?v=drawer-actions", "./shopping.js", "./shopping.js?v=semantic-staples", "./meal-model.js?v=semantic-staples", "./meal-ai.js?v=semantic-staples", "./meal-ui.js?v=plan-exclusion", "./shopping-ai.js", "./shopping-ai.js?v=products-2", "../shared/shopping-products.mjs", "./shopping-ui.js", "./shopping-ui.js?v=drawer-actions",
  // Existing installed pages can still request the unversioned stylesheet.
  "./create.css", "./create.css?v=edit-photo-row", "./create-ai.js", "./create-save.js", "./create-save.js?v=ai-edit", "./create-ui.js", "./create-ui.js?v=generate-photo", "./form-fields.js", "./form-fields.js?v=edit-photo-row",
  "./fonts/google-sans-latin.woff2", "./fonts/google-sans-latin-italic.woff2",
  "./fonts/google-sans-latin-ext.woff2", "./fonts/google-sans-latin-ext-italic.woff2",
  "./manifest.webmanifest", "./icon-192.png?v=tomato-1", "./icon-512.png?v=tomato-1",
  "./icon-maskable-512.png?v=tomato-1"
].map(path => new URL(path, SCOPE).href);
const SHELL_URLS = new Set(SHELL);

async function fetchShell(request) {
  const controller = new AbortController();
  const timer = setTimeout(() => controller.abort(), 6000);
  try {
    const response = await fetch(request, { signal: controller.signal, cache: "no-cache" });
    if (!response.ok) throw new Error("Could not load the application shell.");
    // Cover the full transfer, including scripts that block app startup.
    await response.clone().arrayBuffer();
    return response;
  } finally {
    clearTimeout(timer);
  }
}

async function putQuietly(cache, key, response) {
  try { await cache.put(key, response); } catch { /* The online response remains usable. */ }
}

self.addEventListener("install", event => {
  event.waitUntil((async () => {
    const cache = await caches.open(CACHE_NAME);
    await Promise.all(SHELL.map(async key => {
      await cache.put(key, await fetchShell(new Request(key)));
    }));
    await self.skipWaiting();
  })());
});

self.addEventListener("activate", event => {
  event.waitUntil((async () => {
    for (const name of await caches.keys()) {
      // This also removes v1's offline recipe cache.
      if (name.startsWith("family-table-") || (name.startsWith(CACHE_PREFIX) && name !== CACHE_NAME)) await caches.delete(name);
    }
    await self.clients.claim();
  })());
});

async function shellResponse(request, key) {
  const cache = await caches.open(CACHE_NAME);
  try {
    // New navigation receives the current client; only the shell falls back.
    const response = await fetchShell(request);
    await putQuietly(cache, key, response.clone());
    return response;
  } catch (error) {
    const cached = await cache.match(key);
    if (cached) return cached;
    throw error;
  }
}

self.addEventListener("fetch", event => {
  if (event.request.method !== "GET") return;
  const url = new URL(event.request.url);
  if (url.origin !== SCOPE.origin) return;
  const key = SHELL_URLS.has(url.href) ? url.href : url.origin + url.pathname;
  // The allowlist deliberately excludes recipe JSON, photos and every API URL.
  if (SHELL_URLS.has(key)) event.respondWith(shellResponse(event.request, key));
});
