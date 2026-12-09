import { createECDH, createHash } from "node:crypto";
import { readFileSync } from "node:fs";
import { chmod, mkdir, rename, writeFile } from "node:fs/promises";
import path from "node:path";
import type { FastifyBaseLogger } from "fastify";
import type { NotificationEvent, PushDevice, PushMessage, PushSubscriptionData } from "@homeserver/shared";

export const NOTIFICATION_EVENTS: readonly NotificationEvent[] = ["spot", "unknown", "offline"];
const MAX_DEVICES = 20;

/**
 * Only real browser push services. The server POSTs to whatever endpoint a subscription names, so without
 * this anyone who can reach the UI could make it send requests into the tailnet.
 */
const PUSH_HOSTS = [
  "fcm.googleapis.com", // Chrome, Edge on Android, Samsung Internet
  ".push.apple.com", // Safari, and iPhone home-screen apps
  ".push.services.mozilla.com", // Firefox
  ".notify.windows.com", // Edge on Windows
];

export function validateSubscription(sub: PushSubscriptionData): string | null {
  let url: URL;
  try {
    url = new URL(sub.endpoint);
  } catch {
    return "subscription endpoint is not a URL";
  }
  const host = url.hostname;
  const known = PUSH_HOSTS.some((h) => (h.startsWith(".") ? host.endsWith(h) : host === h));
  if (url.protocol !== "https:" || !known) return `not a known push service: ${host}`;
  if (!sub.keys?.p256dh || !sub.keys?.auth) return "subscription keys are missing";
  return null;
}

export const deviceId = (endpoint: string) => createHash("sha256").update(endpoint).digest("hex");

interface StoredSubscription {
  endpoint: string;
  keys: { p256dh: string; auth: string };
}

interface StoredDevice {
  id: string;
  subscription: StoredSubscription;
  events: NotificationEvent[];
  createdAt: string;
}

interface VapidKeys {
  publicKey: string;
  privateKey: string;
}

/** How a message should be delivered; see RFC 8030 (Web Push) and RFC 8292 (VAPID). */
export interface SendOptions {
  vapidDetails: { subject: string; publicKey: string; privateKey: string };
  /** Seconds the push service keeps an undelivered message. */
  TTL: number;
  urgency: "very-low" | "low" | "normal" | "high";
  /** At most 32 URL-safe base64 characters; a newer message with the same topic replaces an undelivered one. */
  topic?: string;
  timeout: number;
}

/**
 * Delivers one message to one browser's push service. Should reject with an error carrying the push
 * service's `statusCode` when it refuses, so dropped subscriptions (404, 410) can be removed.
 */
export type Sender = (subscription: StoredSubscription, payload: string, options: SendOptions) => Promise<unknown>;

/**
 * TODO(push): actually send. This needs, per RFC 8291/8292:
 *   1. a VAPID JWT (ES256, signed with `vapidDetails.privateKey`) for the endpoint's origin, sent as
 *      `Authorization: vapid t=<jwt>, k=<publicKey>`;
 *   2. the payload encrypted with aes128gcm for the subscription's p256dh and auth keys;
 *   3. a POST to `subscription.endpoint` with TTL, Urgency and Topic headers, rejecting with the
 *      response's statusCode on failure.
 * Node's crypto has everything needed (ECDH P-256, HKDF, AES-GCM, ES256), so no library is required.
 * The `web-push` package did this before; it was removed because it broke the build.
 */
const notImplemented: Sender = async () => {
  throw new NotImplementedError("sending notifications isn't built yet");
};

export interface PushServiceOptions {
  /** Keys and subscriptions are kept here. */
  dir: string;
  /** Contact for push services, as mailto: or https:. Apple rejects some placeholders, so set a real one. */
  subject: string;
  log: FastifyBaseLogger;
  /** Delivers messages. Defaults to a stub that isn't built yet (see notImplemented); tests pass their own. */
  sender?: Sender;
}

/** Sends Web Push notifications to the browsers that turned them on. */
export class PushService {
  readonly publicKey: string;
  private readonly vapid: VapidKeys & { subject: string };
  private readonly file: string;
  private readonly log: FastifyBaseLogger;
  private readonly sender: Sender;
  private devices: StoredDevice[];
  private writing: Promise<void> = Promise.resolve();
  /** Set when the keys were just made; saved by init(). */
  private newKeys: VapidKeys | null = null;
  private readonly keyFile: string;
  private readonly dir: string;

  constructor(opts: PushServiceOptions) {
    this.dir = opts.dir;
    this.file = path.join(opts.dir, "devices.json");
    this.keyFile = path.join(opts.dir, "vapid.json");
    this.log = opts.log;
    this.sender = opts.sender ?? notImplemented;
    const keys = this.loadKeys();
    this.vapid = { ...keys, subject: opts.subject };
    this.publicKey = keys.publicKey;
    this.devices = this.loadDevices();
  }

  /** Save newly made keys before anyone subscribes with them. */
  async init(): Promise<void> {
    if (!this.newKeys) return;
    await this.write(this.keyFile, this.newKeys, 0o600);
    this.newKeys = null;
    this.log.info(`push: made new VAPID keys in ${this.keyFile}`);
  }

  get(id: string): PushDevice | null {
    const device = this.devices.find((d) => d.id === id);
    return device ? publicDevice(device) : null;
  }

  /** Add a device, or change what it hears about. */
  save(subscription: PushSubscriptionData, events: NotificationEvent[]): Promise<PushDevice> {
    return this.update(() => {
      const id = deviceId(subscription.endpoint);
      const existing = this.devices.find((d) => d.id === id);
      if (!existing && this.devices.length >= MAX_DEVICES) throw new PushError(`at most ${MAX_DEVICES} devices can get notifications`);
      const device: StoredDevice = {
        id,
        subscription: { endpoint: subscription.endpoint, keys: { p256dh: subscription.keys.p256dh, auth: subscription.keys.auth } },
        events: NOTIFICATION_EVENTS.filter((e) => events.includes(e)),
        createdAt: existing?.createdAt ?? new Date().toISOString(),
      };
      this.devices = existing ? this.devices.map((d) => (d.id === id ? device : d)) : [...this.devices, device];
      return publicDevice(device);
    });
  }

  remove(id: string): Promise<boolean> {
    return this.update(() => {
      const before = this.devices.length;
      this.devices = this.devices.filter((d) => d.id !== id);
      return this.devices.length < before;
    });
  }

  /** False until sending is built (see notImplemented). */
  get canSend(): boolean {
    return this.sender !== notImplemented;
  }

  /** Send to every device that wants any of `events`. Never throws; failures are logged. */
  async notify(message: PushMessage, events: readonly NotificationEvent[]): Promise<void> {
    const targets = this.devices.filter((d) => d.events.some((e) => events.includes(e)));
    if (targets.length === 0) return;
    if (!this.canSend) {
      // TODO(push): remove once sending is built.
      this.log.info(`push: not sent, sending isn't built yet: "${message.title}"`);
      return;
    }
    this.log.info(`push: "${message.title}" to ${targets.length} device${targets.length === 1 ? "" : "s"}`);
    await Promise.all(targets.map((d) => this.deliver(d, message).catch(() => {})));
  }

  /** Send a test notification to one device. Throws if the push service refuses it. */
  async test(id: string): Promise<boolean> {
    const device = this.devices.find((d) => d.id === id);
    if (!device) return false;
    await this.deliver(device, { title: "HomeServer", body: "Notifications are working.", tag: "test", url: "/#settings" });
    return true;
  }

  private async deliver(device: StoredDevice, message: PushMessage): Promise<void> {
    try {
      await this.sender(device.subscription, JSON.stringify(message), {
        vapidDetails: this.vapid,
        // Old news isn't worth delivering: a phone that was off for hours gets the latest instead.
        TTL: 60 * 60,
        urgency: "high",
        // A newer message with the same topic replaces one still waiting for the phone.
        topic: message.tag,
        timeout: 10_000,
      });
    } catch (err) {
      if (err instanceof NotImplementedError) throw err;
      const status = (err as { statusCode?: number }).statusCode;
      if (status === 404 || status === 410) {
        // The browser unsubscribed, or the app was removed: stop sending to it.
        this.log.info(`push: device ${device.id.slice(0, 8)} is no longer subscribed; removed it`);
        await this.remove(device.id).catch(() => {});
      } else {
        this.log.warn({ err }, `push: could not notify device ${device.id.slice(0, 8)}`);
      }
      throw err;
    }
  }

  /** Change the device list and save it, one change at a time; the list only changes once it's saved. */
  private update<T>(change: () => T): Promise<T> {
    const run = this.writing.then(async () => {
      const previous = this.devices;
      const result = change();
      try {
        await this.write(this.file, this.devices);
      } catch (err) {
        this.devices = previous;
        throw err;
      }
      return result;
    });
    this.writing = run.then(() => {}, () => {});
    return run;
  }

  private async write(file: string, data: unknown, mode?: number): Promise<void> {
    await mkdir(this.dir, { recursive: true });
    const tmp = `${file}.tmp`;
    await writeFile(tmp, JSON.stringify(data, null, 2) + "\n", { mode });
    if (mode !== undefined) await chmod(tmp, mode);
    await rename(tmp, file);
  }

  private loadKeys(): VapidKeys {
    try {
      const keys = JSON.parse(readFileSync(this.keyFile, "utf8")) as Partial<VapidKeys> | null;
      if (typeof keys?.publicKey === "string" && typeof keys.privateKey === "string") {
        return { publicKey: keys.publicKey, privateKey: keys.privateKey };
      }
      throw new Error("missing publicKey or privateKey");
    } catch (err) {
      if ((err as NodeJS.ErrnoException).code !== "ENOENT") {
        // New keys would silently cut off every subscribed device, so don't start instead.
        throw new Error(`push: can't read ${this.keyFile} (${(err as Error).message}). Fix or delete it; deleting means turning notifications on again on each device.`);
      }
    }
    this.newKeys = generateVapidKeys();
    return this.newKeys;
  }

  private loadDevices(): StoredDevice[] {
    let raw: unknown;
    try {
      raw = JSON.parse(readFileSync(this.file, "utf8"));
    } catch (err) {
      if ((err as NodeJS.ErrnoException).code !== "ENOENT") this.log.warn({ err }, `push: could not read ${this.file}; no devices`);
      return [];
    }
    if (!Array.isArray(raw)) return [];
    return raw.filter(
      (d): d is StoredDevice =>
        !!d &&
        typeof d.id === "string" &&
        typeof d.createdAt === "string" &&
        Array.isArray(d.events) &&
        !!d.subscription &&
        validateSubscription(d.subscription) === null &&
        deviceId(d.subscription.endpoint) === d.id,
    );
  }
}

/** An error caused by the request, not the server. */
export class PushError extends Error {}

/** TODO(push): remove once sending is built. */
export class NotImplementedError extends Error {}

/**
 * A VAPID key pair: a P-256 key, as URL-safe base64 of the uncompressed public point (65 bytes) and
 * the private scalar (32 bytes). Browsers subscribe with the public key.
 */
export function generateVapidKeys(): VapidKeys {
  const ecdh = createECDH("prime256v1");
  ecdh.generateKeys();
  return {
    publicKey: ecdh.getPublicKey().toString("base64url"),
    // The scalar can have leading zero bytes, which getPrivateKey() drops.
    privateKey: Buffer.from(ecdh.getPrivateKey("hex").padStart(64, "0"), "hex").toString("base64url"),
  };
}

const publicDevice = (d: StoredDevice): PushDevice => ({ id: d.id, events: d.events, createdAt: d.createdAt });
