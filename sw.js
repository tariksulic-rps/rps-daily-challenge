// Lets phones install RP Summit and open it even on a bad connection.
// Always asks the internet first, so updates show at once. Never touches Firebase, the admin page or the TV page.
const V = "202612220803";
const CACHE = "rp-summit-" + V;
self.addEventListener("install", e => { self.skipWaiting(); e.waitUntil(caches.open(CACHE).then(c => c.addAll(["./", "css/style.css", "favicon.svg", "icons/icon-192.png"])).catch(() => {})); });
self.addEventListener("activate", e => e.waitUntil((async () => {
  for (const k of await caches.keys()) if (k.startsWith("rp-summit-") && k !== CACHE) await caches.delete(k);
  await self.clients.claim();
})()));
// A reminder arrives (sent by notifications/Code.gs): show it. A tap opens the game.
self.addEventListener("push", e => {
  let m = {}; try { m = e.data.json(); } catch {}
  e.waitUntil(self.registration.showNotification(m.title || "RP Summit", { body: m.body || "Open the app to see today's climb.", icon: "icons/icon-192.png", badge: "icons/badge.png", tag: m.tag || "rps", data: m.url || "./?app=1" }));
});
self.addEventListener("notificationclick", e => {
  e.notification.close();
  e.waitUntil((async () => {
    const open = (await self.clients.matchAll({ type: "window", includeUncontrolled: true })).filter(c => !/\/(admin|tv)\.html/.test(c.url) && c.url.startsWith(self.registration.scope))[0];
    return open ? open.focus() : self.clients.openWindow(new URL(e.notification.data || "./", self.registration.scope).href);
  })());
});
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
