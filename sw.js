// Lets phones install RP Summit and open it even on a bad connection.
// Always asks the internet first, so updates show at once. Never touches Firebase, the admin page or the TV page.
const V = "202612221002";
const CACHE = "rp-summit-" + V;
self.addEventListener("install", e => { self.skipWaiting(); e.waitUntil(caches.open(CACHE).then(c => c.addAll(["./", "css/style.css", "favicon.svg", "icons/icon-192.png"])).catch(() => {})); });
self.addEventListener("activate", e => e.waitUntil((async () => {
  for (const k of await caches.keys()) if (k.startsWith("rp-summit-") && k !== CACHE) await caches.delete(k);
  await self.clients.claim();
})()));
self.addEventListener("fetch", e => {
  const r = e.request, u = new URL(r.url);
  if (r.method !== "GET" || u.origin !== location.origin || !u.href.startsWith(self.registration.scope) || /\/(admin|tv)\.html$/.test(u.pathname)) return;
  const page = r.mode === "navigate", key = page ? new URL("./", self.registration.scope).href : r;
  e.respondWith((async () => {
    const cache = await caches.open(CACHE);
    if (!page && u.searchParams.has("v")) { const hit = await cache.match(r); if (hit) return hit; }
    try {
      const res = page ? await fetch(r.url, { cache: "no-cache" }) : await fetch(r);
      if (res.ok) cache.put(key, res.clone());
      return res;
    } catch (err) {
      const hit = await cache.match(key, { ignoreSearch: page });
      if (hit) return hit;
      throw err;
    }
  })());
});
