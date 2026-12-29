
/* =========================================================
   NOVA V23 — SERVICE WORKER
   Offline caching + notification infrastructure
========================================================= */

const CACHE_NAME = "nova-shell-v23";

const APP_FILES = [
  "./",
  "./index.html",
  "./style.css",
  "./app.js",
  "./manifest.json"
];

/* =========================================================
   INSTALL
========================================================= */

self.addEventListener("install", event => {
  event.waitUntil(
    caches.open(CACHE_NAME)
      .then(cache => cache.addAll(APP_FILES))
  );

  self.skipWaiting();
});

/* =========================================================
   ACTIVATE
========================================================= */

self.addEventListener("activate", event => {
  event.waitUntil(
    caches.keys().then(keys =>
      Promise.all(
        keys
          .filter(key =>
            key.startsWith("nova-shell-") &&
            key !== CACHE_NAME
          )
          .map(key => caches.delete(key))
      )
    ).then(() => self.clients.claim())
  );
});

/* =========================================================
   FETCH — OFFLINE SUPPORT
========================================================= */

self.addEventListener("fetch", event => {
  const request = event.request;

  if (request.method !== "GET") return;

  const url = new URL(request.url);

  // Only handle requests from NOVA's own origin.
  if (url.origin !== self.location.origin) return;

  // Navigation: try network first, then offline cache.
  if (request.mode === "navigate") {
    event.respondWith(
      fetch(request)
        .then(response => {
          if (response.ok) {
            const copy = response.clone();

            caches.open(CACHE_NAME).then(cache => {
              cache.put("./index.html", copy);
            });
          }

          return response;
        })
        .catch(async () => {
          return (
            await caches.match("./index.html")
          ) || Response.error();
        })
    );

    return;
  }

  // Other local files: cache first.
  event.respondWith(
    caches.match(request).then(cached => {
      if (cached) return cached;

      return fetch(request).then(response => {
        if (response.ok) {
          const copy = response.clone();

          caches.open(CACHE_NAME).then(cache => {
            cache.put(request, copy);
          });
        }

        return response;
      });
    })
  );
});

/* =========================================================
   PUSH NOTIFICATIONS
========================================================= */

self.addEventListener("push", event => {
  let data = {};

  if (event.data) {
    try {
      data = event.data.json();
    } catch {
      data = {
        title: "NOVA",
        body: event.data.text()
      };
    }
  }

  const title = data.title || "NOVA Notification";

  const options = {
    body: data.body || "You have a new notification.",
    tag: data.tag || "nova-notification",
    data: {
      url: data.url || "./"
    },
    renotify: false
  };

  event.waitUntil(
    self.registration.showNotification(title, options)
  );
});

/* =========================================================
   NOTIFICATION CLICK
========================================================= */

self.addEventListener("notificationclick", event => {
  event.notification.close();

  event.waitUntil(
    (async () => {
      let targetURL = new URL("./", self.location.origin);

      try {
        const requestedURL = new URL(
          event.notification.data?.url || "./",
          self.location.origin
        );

        // Only allow navigation within NOVA's own origin.
        if (requestedURL.origin === self.location.origin) {
          targetURL = requestedURL;
        }
      } catch {
        // Keep the default NOVA homepage.
      }

      const windows = await self.clients.matchAll({
        type: "window",
        includeUncontrolled: true
      });

      for (const client of windows) {
        if ("focus" in client) {
          await client.focus();

          if (client.url !== targetURL.href) {
            await client.navigate(targetURL.href);
          }

          return;
        }
      }

      if (self.clients.openWindow) {
        await self.clients.openWindow(targetURL.href);
      }
    })()
  );
});
