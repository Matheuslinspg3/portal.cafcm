/* Web Push only: never cache authenticated pages or data. */
self.addEventListener("install", (event) => event.waitUntil(self.skipWaiting()));
self.addEventListener("activate", (event) => event.waitUntil(self.clients.claim()));

self.addEventListener("push", (event) => {
  let data = {};
  try { data = event.data?.json() || {}; } catch { /* Always display a safe generic notification. */ }
  const test = data.type === "test";
  const urgent = data.level === "urgent";
  const tag = typeof data.tag === "string" && /^[a-zA-Z0-9_-]{1,80}$/.test(data.tag) ? data.tag : "cafcm";
  event.waitUntil(self.registration.showNotification(test ? "Portal CAFCM — teste" : "Portal CAFCM", {
    body: test ? "Notificações ativadas neste dispositivo." : urgent ? "Há um alerta urgente no portal. Abra para consultar." : "Há uma nova notificação no portal. Abra para consultar.",
    icon: "/icons/pwa-192.png",
    tag,
    data: { path: "/notificacoes" }
  }));
});

self.addEventListener("notificationclick", (event) => {
  event.notification.close();
  event.waitUntil((async () => {
    const target = new URL("/notificacoes", self.location.origin).href;
    const windows = await self.clients.matchAll({ type: "window", includeUncontrolled: true });
    const existing = windows.find(client => new URL(client.url).origin === self.location.origin &&
      new URL(client.url).pathname === "/notificacoes");
    if (existing) return existing.focus();
    // Do not navigate existing forms away from unsaved work.
    return self.clients.openWindow(target);
  })());
});
