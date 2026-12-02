import type { NotificationEvent, PushDevice, PushSubscriptionData } from "@homeserver/shared";
import { api } from "./api";

/** Why this browser can or can't get notifications. */
export type PushSupport = "ok" | "insecure" | "ios-install" | "unsupported";

export function pushSupport(): PushSupport {
  // Service workers and push only exist on HTTPS (or localhost), e.g. the ngrok address, not a bare IP.
  if (!window.isSecureContext) return "insecure";
  if ("serviceWorker" in navigator && "PushManager" in window && "Notification" in window) return "ok";
  // iPhones only allow it in an app added to the Home Screen.
  const ios = /iPhone|iPad|iPod/.test(navigator.userAgent) || (navigator.platform === "MacIntel" && navigator.maxTouchPoints > 1);
  const standalone = window.matchMedia("(display-mode: standalone)").matches;
  return ios && !standalone ? "ios-install" : "unsupported";
}

export function registerServiceWorker(): void {
  if (!("serviceWorker" in navigator) || !window.isSecureContext) return;
  navigator.serviceWorker.register("/sw.js").catch((err: unknown) => console.warn("service worker:", err));
}

async function registration(): Promise<ServiceWorkerRegistration> {
  const timeout = new Promise<never>((_, reject) =>
    setTimeout(() => reject(new Error("the service worker didn't start; reload the page and try again")), 10_000),
  );
  return Promise.race([navigator.serviceWorker.ready, timeout]);
}

/** The server knows a device by the SHA-256 of its push endpoint. */
async function deviceId(endpoint: string): Promise<string> {
  const hash = await crypto.subtle.digest("SHA-256", new TextEncoder().encode(endpoint));
  return [...new Uint8Array(hash)].map((b) => b.toString(16).padStart(2, "0")).join("");
}

function base64UrlToBytes(value: string): Uint8Array<ArrayBuffer> {
  const base64 = (value + "=".repeat((4 - (value.length % 4)) % 4)).replace(/-/g, "+").replace(/_/g, "/");
  return Uint8Array.from(atob(base64), (c) => c.charCodeAt(0));
}

function sameKey(a: ArrayBuffer | null | undefined, b: Uint8Array): boolean {
  if (!a || a.byteLength !== b.length) return false;
  const view = new Uint8Array(a);
  return view.every((byte, i) => byte === b[i]);
}

/** This browser's settings on the server, or null if it isn't getting notifications. */
export async function loadDevice(): Promise<PushDevice | null> {
  const sub = await (await registration()).pushManager.getSubscription();
  if (!sub) return null;
  try {
    return await api.pushDevice(await deviceId(sub.endpoint));
  } catch {
    return null; // e.g. the server's data was reset; turning it on again fixes it
  }
}

/**
 * Turn notifications on for this browser (or change which ones). Call from a click: browsers only ask for
 * permission in response to one.
 */
export async function enablePush(events: NotificationEvent[]): Promise<PushDevice> {
  if (Notification.permission !== "granted") {
    const permission = await Notification.requestPermission();
    if (permission !== "granted") throw new Error("notifications are blocked for this site in the browser's settings");
  }
  const [reg, { publicKey }] = await Promise.all([registration(), api.pushConfig()]);
  const key = base64UrlToBytes(publicKey);
  let sub = await reg.pushManager.getSubscription();
  // A subscription made for other server keys can't be used; replace it.
  if (sub && !sameKey(sub.options.applicationServerKey, key)) {
    await sub.unsubscribe();
    sub = null;
  }
  sub ??= await reg.pushManager.subscribe({ userVisibleOnly: true, applicationServerKey: key });
  return api.savePushDevice(await deviceId(sub.endpoint), sub.toJSON() as PushSubscriptionData, events);
}

export async function disablePush(): Promise<void> {
  const sub = await (await registration()).pushManager.getSubscription();
  if (!sub) return;
  const id = await deviceId(sub.endpoint);
  await sub.unsubscribe();
  await api.deletePushDevice(id);
}

export async function testPush(): Promise<void> {
  const sub = await (await registration()).pushManager.getSubscription();
  if (!sub) throw new Error("notifications aren't on for this device");
  await api.testPushDevice(await deviceId(sub.endpoint));
}
