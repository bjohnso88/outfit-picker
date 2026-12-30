// Only shows notifications. Nothing is cached, so private photos and data never linger here.
self.addEventListener("install", () => self.skipWaiting());
self.addEventListener("activate", (e) => e.waitUntil(self.clients.claim()));

self.addEventListener("push", (e) => {
  let d = {};
  try { d = e.data.json(); } catch {}
  e.waitUntil(self.registration.showNotification(d.title || "Outfit Picker", { body: d.body || "", tag: "outfit", icon: "/icon-192.png" }));
});

self.addEventListener("notificationclick", (e) => {
  e.notification.close();
  e.waitUntil(self.clients.matchAll({ type: "window", includeUncontrolled: true }).then((list) => {
    const app = list.find((c) => !new URL(c.url).pathname.startsWith("/demo"));
    return app ? app.focus() : self.clients.openWindow("/");
  }));
});
