import type { DetectorKind, NotificationEvent, PushMessage } from "@homeserver/shared";

/** A settled detector state: what's in the spot, and since when. */
export interface SpotState {
  kind: DetectorKind;
  label: string | null;
  since: string | null;
}

export interface Alert {
  message: PushMessage;
  /** Devices that asked for any of these get it. */
  events: NotificationEvent[];
}

const same = (a: SpotState, b: SpotState) => a.kind === b.kind && a.label === b.label;
const seen = (s: SpotState) => s.kind === "match" || s.kind === "unknown";

/** "Our car", or "not recognized" for something that matches no reference. */
const describeState = (s: SpotState) => (s.kind === "match" ? (s.label ?? "") : "not recognized");
const eventFor = (s: SpotState): NotificationEvent => (s.kind === "match" ? "spot" : "unknown");
const titleFor = (s: SpotState) => (s.kind === "match" ? `Parking spot: ${s.label}` : "Parking spot: not recognized");

/** Time between two ISO dates, as "4 min", "2h 5m" or "3 days". */
export function formatDuration(from: string | null, to: string | null): string | null {
  if (!from || !to) return null;
  const minutes = Math.floor((Date.parse(to) - Date.parse(from)) / 60_000);
  if (!Number.isFinite(minutes) || minutes < 0) return null;
  if (minutes < 1) return "under a minute";
  if (minutes < 60) return `${minutes} min`;
  const hours = Math.floor(minutes / 60);
  if (hours < 48) return minutes % 60 ? `${hours}h ${minutes % 60}m` : `${hours}h`;
  return `${Math.floor(hours / 24)} days`;
}

/**
 * The notification for going from the last state people were told about (`from`) to `to`, or null if there's
 * nothing new. `lastSeen` is the last state seen with the camera working, so coming back online can say
 * whether anything changed meanwhile.
 */
export function describeChange(from: SpotState | null, lastSeen: SpotState | null, to: SpotState, now: string): Alert | null {
  // With nothing to compare against (first setup), or while the setup is incomplete, there's no news.
  if (!from || from.kind === "unconfigured" || to.kind === "unconfigured" || same(from, to)) return null;
  const message = (title: string, body: string, tag: string): PushMessage => ({ title, body, tag, url: "/#parking" });

  if (to.kind === "offline") {
    const before = seen(from) ? ` Last seen: ${describeState(from)}.` : "";
    return {
      events: ["offline"],
      message: message("Camera offline", `No picture from the camera for ${formatDuration(to.since, now) ?? "a while"}.${before}`, "camera"),
    };
  }

  if (from.kind === "offline") {
    const away = formatDuration(from.since, to.since);
    const offlineFor = away ? ` Offline for ${away}.` : "";
    if (lastSeen && same(lastSeen, to)) {
      return {
        events: ["offline"],
        message: message("Camera back online", `Parking spot: ${describeState(to)}, as before.${offlineFor}`, "camera"),
      };
    }
    const before = lastSeen ? `Was ${describeState(lastSeen)} before the camera went offline.` : "The camera is back online.";
    return {
      events: ["offline", eventFor(to)],
      message: message(titleFor(to), `${before}${offlineFor}`, "parking"),
    };
  }

  const was = formatDuration(from.since, to.since);
  return {
    events: [eventFor(to)],
    message: message(titleFor(to), `Was ${describeState(from)}${was ? ` for ${was}` : ""}.`, "parking"),
  };
}

export interface ParkingAlertsOptions {
  /** The state already known at startup (restored from disk), so a change during a restart is still reported. */
  initial: SpotState;
  /** Last state seen with the camera working, if `initial` is offline. */
  lastSeen?: SpotState | null;
  send: (alert: Alert) => void;
  /** At most one notification per this long; changes in between are combined into the next one. */
  cooldownMs?: number;
  /** The camera must be offline this long before anyone is told, so a quick reboot goes unnoticed. */
  offlineDelayMs?: number;
}

/**
 * Turns detector changes into notifications, without flooding: a spot that flickers between two states
 * (say, at dusk) sends one notification per cooldown with the latest state, or none if it ended where it began.
 */
export class ParkingAlerts {
  private notified: SpotState;
  private lastSeen: SpotState | null;
  private current: SpotState;
  private lastSentAt = -Infinity;
  private timer: NodeJS.Timeout | null = null;
  private readonly send: (alert: Alert) => void;
  private readonly cooldownMs: number;
  private readonly offlineDelayMs: number;

  constructor(opts: ParkingAlertsOptions) {
    this.notified = this.current = opts.initial;
    this.lastSeen = seen(opts.initial) ? opts.initial : (opts.lastSeen ?? null);
    this.send = opts.send;
    this.cooldownMs = opts.cooldownMs ?? 60_000;
    this.offlineDelayMs = opts.offlineDelayMs ?? 120_000;
  }

  /** A new settled state. Changes made by editing the setup aren't news, so they reset the baseline instead. */
  update(state: SpotState, cause: "observed" | "config"): void {
    this.current = state;
    if (cause === "config") {
      this.clearTimer();
      this.notified = state;
      if (seen(state)) this.lastSeen = state;
      return;
    }
    this.schedule();
  }

  stop(): void {
    this.clearTimer();
  }

  private schedule(): void {
    this.clearTimer();
    const now = Date.now();
    let due = this.lastSentAt + this.cooldownMs;
    if (this.current.kind === "offline" && this.current.since) {
      due = Math.max(due, Date.parse(this.current.since) + this.offlineDelayMs);
    }
    if (due <= now) this.flush();
    else this.timer = setTimeout(() => this.flush(), due - now);
  }

  private flush(): void {
    this.timer = null;
    const alert = describeChange(this.notified, this.lastSeen, this.current, new Date().toISOString());
    this.notified = this.current;
    if (seen(this.current)) this.lastSeen = this.current;
    if (!alert) return;
    this.lastSentAt = Date.now();
    this.send(alert);
  }

  private clearTimer(): void {
    if (this.timer) clearTimeout(this.timer);
    this.timer = null;
  }
}
