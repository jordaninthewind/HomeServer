// Service worker: shows parking notifications pushed by the server. It caches nothing, so the
// UI is always the latest build.

self.addEventListener("install", () => self.skipWaiting());
self.addEventListener("activate", (event) => event.waitUntil(self.clients.claim()));

self.addEventListener("push", (event) => {
  let message = {};
  try {
    message = event.data ? event.data.json() : {};
  } catch {
    message = { body: event.data ? event.data.text() : "" };
  }
  event.waitUntil(
    self.registration.showNotification(message.title || "HomeServer", {
      body: message.body || "",
      // A newer parking notification replaces the older one, but still alerts.
      tag: message.tag || "homeserver",
      renotify: Boolean(message.tag),
      icon: "/icon-192.png",
      timestamp: Date.now(),
      data: { url: message.url || "/" },
    }),
  );
});

self.addEventListener("notificationclick", (event) => {
  event.notification.close();
  const url = new URL(event.notification.data?.url || "/", self.location.origin).href;
  event.waitUntil(
    (async () => {
      const windows = await self.clients.matchAll({ type: "window", includeUncontrolled: true });
      const open = windows.find((w) => new URL(w.url).origin === self.location.origin);
      if (!open) return self.clients.openWindow(url);
      await open.focus();
      if (open.url !== url && "navigate" in open) await open.navigate(url).catch(() => {});
    })(),
  );
});

// Browsers sometimes replace a subscription; move this device's settings over to the new one.
self.addEventListener("pushsubscriptionchange", (event) => {
  event.waitUntil(
    (async () => {
      const old = event.oldSubscription;
      const next =
        event.newSubscription ||
        (old && (await self.registration.pushManager.subscribe(old.options)));
      if (!old || !next) return;
      const oldId = await deviceId(old.endpoint);
      const found = await fetch(`/api/push/devices/${oldId}`);
      if (!found.ok) return;
      const { events } = await found.json();
      const newId = await deviceId(next.endpoint);
      await fetch(`/api/push/devices/${newId}`, {
        method: "PUT",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({ subscription: next.toJSON(), events }),
      });
      await fetch(`/api/push/devices/${oldId}`, { method: "DELETE" });
    })(),
  );
});

async function deviceId(endpoint) {
  const hash = await crypto.subtle.digest("SHA-256", new TextEncoder().encode(endpoint));
  return [...new Uint8Array(hash)].map((b) => b.toString(16).padStart(2, "0")).join("");
}
