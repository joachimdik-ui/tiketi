const CACHE_NAME = "tiketi-mobile-v16";
const CORE_ASSETS = [
  "./",
  "./index.html",
  "./style.css",
  "./app.js",
  "./assets/js/config.js",
  "./manifest.webmanifest",
  "./assets/icons/ticket-logo.png",
  "./assets/icons/ticket-logo-maskable.png",
  "./assets/logo-tiketi.png",
  "./assets/logo-tiketi-white.png"
];

self.addEventListener("install", (event) => {
  event.waitUntil(caches.open(CACHE_NAME).then((cache) => cache.addAll(CORE_ASSETS)));
  self.skipWaiting();
});

self.addEventListener("activate", (event) => {
  event.waitUntil(
    caches.keys().then((keys) =>
      Promise.all(keys.filter((key) => key !== CACHE_NAME).map((key) => caches.delete(key)))
    )
  );
  self.clients.claim();
});

self.addEventListener("fetch", (event) => {
  if (event.request.method !== "GET") return;
  const requestUrl = new URL(event.request.url);
  const screen = requestUrl.searchParams.get("screen");
  const restrictedScreen = ["qr-scan", "scan-access", "organizer-staff", "staff-event", "ticket-scanner", "scan-result", "scan-history", "order", "payment", "payment-confirmation", "payment-result", "event-tracking", "payouts", "payout-detail", "admin-payouts"].includes(screen);
  if (restrictedScreen) {
    event.respondWith(fetch(event.request).catch(() => new Response("Connexion requise", {
      status: 503,
      headers: { "Content-Type": "text/plain; charset=utf-8" }
    })));
    return;
  }
  event.respondWith(
    fetch(event.request)
      .then((response) => {
        if (response && response.ok && new URL(event.request.url).origin === self.location.origin) {
          const copy = response.clone();
          caches.open(CACHE_NAME).then((cache) => cache.put(event.request, copy));
        }
        return response;
      })
      .catch(() => caches.match(event.request).then((cached) => cached || caches.match("./index.html")))
  );
});
