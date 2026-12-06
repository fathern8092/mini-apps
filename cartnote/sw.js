const cacheName = "cartnote-shell-v10";
const files = ["./", "./app.js", "./style.css", "./market.js", "./recognition.js", "./artwork.js", "./art-points.json", "./art-variants.json", "./titles.json", "./covers.json", "./editions.json", "./manifest.webmanifest", "./cartridge.webp", "./icon-192.png?art=2", "./icon-512.png?art=2"];
const resources = new Set(files.map(path => new URL(path, self.registration.scope).href));
self.addEventListener("install", event => event.waitUntil(caches.open(cacheName).then(cache => cache.addAll(files.map(path => new Request(path, { cache: "reload" })))).then(() => self.skipWaiting())));
self.addEventListener("activate", event => event.waitUntil((async () => {
  for (const key of await caches.keys()) if (key.startsWith("cartnote-shell-") && key !== cacheName) await caches.delete(key);
  await self.clients.claim();
})()));
self.addEventListener("fetch", event => {
  if (event.request.method !== "GET") return;
  const url = new URL(event.request.url);
  if (url.origin !== self.location.origin) return;
  const root = self.registration.scope;
  const page = event.request.mode === "navigate" && (url.pathname === new URL(root).pathname || url.pathname === new URL("index.html", root).pathname);
  if (!page && !resources.has(url.href)) return;
  event.respondWith((async () => {
    const cache = await caches.open(cacheName);
    const key = page ? root : url.href;
    const cached = await cache.match(key);
    if (cached) return cached;
    const response = await fetch(event.request);
    if (response.ok) await cache.put(key,response.clone());
    return response;
  })());
});
