// Works offline: every file of the app is cached. Online, the newest version is fetched first
// (falling back to the cache after 3 seconds), so updates show up on the next open.
// Requests to Supabase are never touched.
const CACHE = "ascent-__VERSION__";
const FILES = ["./", "index.html", "app.css", "app.js", "manifest.webmanifest", "icons/icon-180.png", "icons/icon-192.png", "icons/icon-512.png",
  "syllabus.js", "subtopics.js", "fsrs.js", "study-logic.js", "practice-bank.js", "practice-logic.js", "sync-logic.js", "sync.js", "calendar-share.js"];

self.addEventListener("install", e => {
  e.waitUntil(caches.open(CACHE).then(c => c.addAll(FILES)).then(() => self.skipWaiting()));
});
self.addEventListener("activate", e => {
  e.waitUntil(caches.keys().then(keys => Promise.all(keys.filter(k => k !== CACHE).map(k => caches.delete(k)))).then(() => self.clients.claim()));
});
self.addEventListener("fetch", e => {
  const req = e.request;
  if (req.method !== "GET" || new URL(req.url).origin !== location.origin) return;
  e.respondWith((async () => {
    const cache = await caches.open(CACHE);
    const net = fetch(req).then(r => { if (r.ok) cache.put(req, r.clone()); return r; });
    const slow = new Promise(ok => setTimeout(ok, 3000));
    try {
      const r = await Promise.race([net, slow.then(() => null)]);
      if (r) return r;
    } catch {}
    const hit = await cache.match(req, { ignoreSearch: true });
    return hit || net;
  })());
});
