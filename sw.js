// Offline: cache the app files. Live data calls go straight to their providers (not cached here);
// the app keeps its own last-saved copy and labels it.
const SHELL = "og-pages-v1";
const FILES = ["./", "index.html", "style.css", "app.js", "live.js", "satcodec.js", "icon.svg", "manifest.json",
  "vendor/leaflet.js", "vendor/leaflet.css"];
self.addEventListener("install", (e) => { e.waitUntil(caches.open(SHELL).then((c) => c.addAll(FILES))); self.skipWaiting(); });
self.addEventListener("activate", (e) => {
  e.waitUntil(caches.keys().then((k) => Promise.all(k.filter((x) => x !== SHELL).map((x) => caches.delete(x)))));
  self.clients.claim();
});
self.addEventListener("fetch", (e) => {
  const u = new URL(e.request.url);
  if (e.request.method !== "GET" || u.origin !== location.origin) return;
  e.respondWith(fetch(e.request).then((r) => { const c = r.clone(); caches.open(SHELL).then((x) => x.put(e.request, c)); return r; })
    .catch(() => caches.match(e.request)));
});
