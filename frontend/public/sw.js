// Only for notices, which come here from the server (internal/push). It keeps
// no pages and answers no requests.

// At once in the place of an older one, which may not know what a push is.
self.addEventListener("install", () => self.skipWaiting());
self.addEventListener("activate", (event) => event.waitUntil(self.clients.claim()));

self.addEventListener("push", (event) => {
  const { title, text, host, session } = event.data.json();
  // The tag: of one conversation only the latest stays.
  event.waitUntil(self.registration.showNotification(title, { body: text, tag: `${host} ${session}`, renotify: true, data: { host, session } }));
});

self.addEventListener("notificationclick", (event) => {
  event.notification.close();
  const { host, session } = event.notification.data;
  event.waitUntil(
    (async () => {
      // Left for the page to find (onChosen in src/notify.ts), which may
      // have to load first.
      const cache = await caches.open("pressed");
      await cache.put("/pressed", new Response(JSON.stringify({ host, session, at: Date.now() })));
      const [page] = await self.clients.matchAll({ type: "window", includeUncontrolled: true });
      if (!page) return self.clients.openWindow("/");
      page.postMessage("pressed");
      return page.focus();
    })(),
  );
});
