const CACHE = "caremate-univ-v25";
const ASSETS = ["./", "index.html", "security.js?v=1", "styles.css?v=19", "intro.css?v=2", "intro.js?v=1", "app.js?v=71", "auth.js?v=10", "session.js?v=1", "store.js?v=17", "exam.js?v=15", "admin.js?v=16", "notices.js?v=5", "shuffle.js?v=1", "upload.js?v=1", "firebase.js?v=8", "push.js?v=1", "manifest.json", "assets/cmu-icon.png"];
self.addEventListener("install", (event) => event.waitUntil(caches.open(CACHE).then((cache) => cache.addAll(ASSETS)).then(() => self.skipWaiting())));
self.addEventListener("activate", (event) => event.waitUntil(caches.keys().then((keys) => Promise.all(keys.filter((key) => key !== CACHE).map((key) => caches.delete(key)))).then(() => self.clients.claim())));
self.addEventListener("fetch", (event) => {
  if (event.request.method !== "GET" || new URL(event.request.url).origin !== location.origin) return;
  event.respondWith(fetch(event.request).then((response) => { const copy = response.clone(); caches.open(CACHE).then((cache) => cache.put(event.request, copy)); return response; }).catch(() => caches.match(event.request)));
});
self.addEventListener("notificationclick", (event) => {
  event.notification.close();
  const fallback = new URL("./?page=admin", self.location.href).href;
  let target = fallback;
  try {
    const candidate = new URL(event.notification.data?.url || fallback, self.location.origin);
    if (candidate.origin === self.location.origin) target = candidate.href;
  } catch (_) {}
  event.waitUntil(clients.matchAll({ type: "window", includeUncontrolled: true }).then((windows) => {
    const existing = windows.find((client) => new URL(client.url).origin === self.location.origin && new URL(client.url).pathname.startsWith("/CareMateUniv/"));
    if (existing) return existing.navigate(target).then(() => existing.focus());
    return clients.openWindow(target);
  }));
});

self.addEventListener('push', event => {
  let payload;
  try { payload = event.data.json(); } catch { return; }
  const url = new URL(payload.url || './?page=notices', self.location.href);
  if (url.origin !== self.location.origin || !url.pathname.startsWith('/CareMateUniv/')) return;
  event.waitUntil(self.registration.showNotification(payload.title || 'CareMateUniv', {
    body: payload.body || '', icon: 'assets/cmu-icon.png', badge: 'assets/cmu-icon.png',
    tag: payload.tag || 'cmu-notice', data: { url: url.href },
  }));
});
