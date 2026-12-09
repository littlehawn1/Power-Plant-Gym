/* Power Plant service worker: offline app shell + update-on-request.
   Bump VERSION on every release; the new version activates on its own and the app reloads into it when no workout is in progress. */
const VERSION = "0.13.2";
const SHELL = `pp-shell-${VERSION}`;
const RUNTIME = "pp-runtime";
const ASSETS = ["./", "index.html", "styles.css", "app.js", "exercises.js", "victory.js", "brand/logo.png", "videos.js", "program.js", "sample.js", "supabase.js", "cloud.js", "messages.js", "manifest.webmanifest", "icons/icon-192.png", "icons/icon-512.png", "icons/maskable-512.png"];

self.addEventListener("install", (e) => {
  // Take over as soon as the new files are cached, so updates apply on their own.
  e.waitUntil(caches.open(SHELL).then((c) => c.addAll(ASSETS)).then(() => self.skipWaiting()));
});

self.addEventListener("activate", (e) => {
  e.waitUntil((async () => {
    for (const k of await caches.keys()) if (k.startsWith("pp-shell-") && k !== SHELL) await caches.delete(k);
    await self.clients.claim();
  })());
});

self.addEventListener("message", (e) => {
  if (e.data === "skipWaiting") self.skipWaiting();
});

// "Rest is up" notification buttons (shown on Android and Wear OS): pass them to the open app, or open it.
self.addEventListener("notificationclick", (e) => {
  e.notification.close();
  e.waitUntil((async () => {
    const cs = await self.clients.matchAll({ type: "window", includeUncontrolled: true });
    if (e.action && cs.length) { for (const c of cs) c.postMessage({ pp: "watch", act: e.action }); return; }
    if (cs.length) return cs[0].focus();
    return self.clients.openWindow("./#workout");
  })());
});

self.addEventListener("fetch", (e) => {
  const req = e.request;
  if (req.method !== "GET") return;
  const url = new URL(req.url);
  if (url.origin === location.origin && url.pathname.includes("/videos/")) return; // videos stream from the network (range requests)
  if (url.origin === location.origin) {
    // App shell: cache first (the shell version controls updates), network fallback.
    e.respondWith((async () => {
      const cached = req.mode === "navigate" ? (await caches.match("index.html")) : await caches.match(req, { ignoreSearch: true });
      return cached || fetch(req);
    })());
    return;
  }
  // Fonts and libraries from CDNs: serve cached copy, refresh in the background.
  if (/fonts\.(googleapis|gstatic)\.com|cdnjs\.cloudflare\.com/.test(url.host)) {
    e.respondWith((async () => {
      const cache = await caches.open(RUNTIME);
      const cached = await cache.match(req);
      const net = fetch(req).then((res) => { if (res && (res.ok || res.type === "opaque")) cache.put(req, res.clone()); return res; }).catch(() => cached);
      return cached || net;
    })());
  }
});
