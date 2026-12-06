"use strict";

// Bump this version whenever a release changes the application shell.
const CACHE_NAME = "family-table-v1";
const CACHE_PREFIX = "family-table-";
const SCOPE = new URL(self.registration.scope);
const RECIPE_URL = new URL("./recipes.json", SCOPE).href;
const SHELL = [
  "./", "./index.html", "./style.css", "./model.js", "./app.js",
  "./recipes.json", "./manifest.webmanifest", "./icon-192.png", "./icon-512.png"
].map(path => new URL(path, SCOPE).href);
const SHELL_URLS = new Set(SHELL);

// The app and offline cache accept exactly the same recipe format.
importScripts("./model.js");

async function fetchWithTimeout(request) {
  const controller = new AbortController();
  const timer = setTimeout(() => controller.abort(), 6000);
  try {
    return await fetch(request, { signal: controller.signal, cache: "no-cache" });
  } finally {
    clearTimeout(timer);
  }
}

async function fetchValid(request, key) {
  const response = await fetchWithTimeout(request);
  if (!response.ok) throw new Error("Could not load " + key);
  if (key === RECIPE_URL) {
    RecipeModel.normalizeCatalogue(await response.clone().json());
  }
  return response;
}

async function putQuietly(cache, key, response) {
  try { await cache.put(key, response); } catch { /* The live response still works if storage is full. */ }
}

self.addEventListener("install", event => {
  event.waitUntil((async () => {
    const cache = await caches.open(CACHE_NAME);
    // Photos are optional and are cached only when viewed; a missing photo can
    // never prevent the complete, usable application shell from installing.
    await Promise.all(SHELL.map(async key => {
      const response = await fetchValid(new Request(key), key);
      await cache.put(key, response);
    }));
    await self.skipWaiting();
  })());
});

self.addEventListener("activate", event => {
  event.waitUntil((async () => {
    for (const name of await caches.keys()) {
      if (name.startsWith(CACHE_PREFIX) && name !== CACHE_NAME) await caches.delete(name);
    }
    await self.clients.claim();
  })());
});

async function recipeResponse(request) {
  const cache = await caches.open(CACHE_NAME);
  try {
    const response = await fetchValid(request, RECIPE_URL);
    await putQuietly(cache, RECIPE_URL, response.clone());
    return response;
  } catch (error) {
    const cached = await cache.match(RECIPE_URL);
    if (!cached) throw error;
    const headers = new Headers(cached.headers);
    headers.set("X-Family-Table-Cache", "1");
    return new Response(cached.body, { status: cached.status, statusText: cached.statusText, headers });
  }
}

async function shellResponse(request, key, event) {
  const cache = await caches.open(CACHE_NAME);
  const cached = await cache.match(key);
  if (cached) {
    // Serve immediately offline; refresh the cache for the next opening.
    event.waitUntil(fetchValid(request, key)
      .then(response => putQuietly(cache, key, response))
      .catch(() => {}));
    return cached;
  }
  const response = await fetchValid(request, key);
  await putQuietly(cache, key, response.clone());
  return response;
}

self.addEventListener("fetch", event => {
  if (event.request.method !== "GET") return;
  const url = new URL(event.request.url);
  if (url.origin !== SCOPE.origin || !url.pathname.startsWith(SCOPE.pathname)) return;
  // Ignore cache-busting query strings when choosing the stored resource.
  const key = url.origin + url.pathname;
  if (key === RECIPE_URL) {
    event.respondWith(recipeResponse(event.request));
    return;
  }
  const ownPhoto = event.request.destination === "image";
  if (SHELL_URLS.has(key) || ownPhoto) {
    event.respondWith(shellResponse(event.request, key, event));
  }
});
