// Only for notifications: a phone's browser shows none without a service
// worker. It keeps no pages and answers no requests.
self.addEventListener("notificationclick", (event) => {
  event.notification.close();
  const session = event.notification.data;
  event.waitUntil(
    self.clients.matchAll({ type: "window", includeUncontrolled: true }).then((pages) => {
      const page = pages[0];
      if (!page) return self.clients.openWindow("/");
      page.postMessage({ session });
      return page.focus();
    }),
  );
});
