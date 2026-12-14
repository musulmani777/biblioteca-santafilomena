const CACHE_NAME = "biblioteca-santa-filomena-pages-v15";
const APP_BASE = new URL("./", self.registration.scope);
const CONFIG_URL = new URL("static/config.js?v=8", APP_BASE).href;
const APP_SCRIPT_URL = new URL("app.js?v=13", APP_BASE).href;
const APP_SHELL = [
    APP_BASE.href,
    new URL("manifest.webmanifest", APP_BASE).href,
    new URL("static/icon-192.png", APP_BASE).href,
    new URL("static/icon-512.png", APP_BASE).href,
    new URL("static/logo-biblioteca-cra.png", APP_BASE).href,
    CONFIG_URL,
    APP_SCRIPT_URL
  ];

self.addEventListener("install", (event) => {
    event.waitUntil(
          caches.open(CACHE_NAME)
            .then((cache) => cache.addAll(APP_SHELL))
            .then(() => self.skipWaiting())
        );
});

self.addEventListener("activate", (event) => {
    event.waitUntil(
          caches.keys()
            .then((keys) => Promise.all(
                      keys.filter((key) => key.indexOf("biblioteca-santa-filomena-pages-") === 0 && key !== CACHE_NAME).map((key) => caches.delete(key))
                    ))
            .then(() => self.clients.claim())
        );
});

self.addEventListener("sync", (event) => {
    if (event.tag !== "biblioteca-offline-queue") return;
    event.waitUntil(
          self.clients.matchAll({ type: "window", includeUncontrolled: true })
            .then((clients) => Promise.all(
                      clients.map((client) => client.postMessage({
                                  type: "BIBLIOTECA_FLUSH_OFFLINE_QUEUE"
                      }))
                    ))
        );
});

self.addEventListener("fetch", (event) => {
    const request = event.request;
    const url = new URL(request.url);
    if (request.method !== "GET" || url.origin !== self.location.origin) return;

                        if (url.href === CONFIG_URL) {
                              event.respondWith(
                                      fetch(request).then(async (response) => {
                                                if (response.ok) {
                                                            await caches.open(CACHE_NAME).then((cache) => cache.put(request, response.clone()));
                                                }
                                                return response;
                                      }).catch(async () => (await caches.match(request)) || Response.error())
                                    );
                              return;
                        }

                        if (request.mode === "navigate") {
                              event.respondWith(
                                      fetch(request).then(async (response) => {
                                                if (response.ok && url.href === APP_BASE.href) {
                                                            await caches.open(CACHE_NAME).then((cache) => cache.put(APP_BASE.href, response.clone()));
                                                }
                                                return response;
                                      }).catch(async () => (await caches.match(APP_BASE.href)) || Response.error())
                                    );
                              return;
                        }

                        event.respondWith(
                              caches.match(request).then((cached) => cached || fetch(request))
                            );
});
