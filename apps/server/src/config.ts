import { config as loadEnv } from "dotenv";
import { homedir } from "node:os";
import path from "node:path";
import { fileURLToPath } from "node:url";

// This file lives at apps/server/{src,dist}/config.*, so the repo root is three levels up.
export const REPO_ROOT = path.resolve(path.dirname(fileURLToPath(import.meta.url)), "../../..");

loadEnv({ path: path.join(REPO_ROOT, ".env"), quiet: true });

function int(name: string, fallback: number): number {
  const raw = process.env[name];
  if (raw === undefined || raw === "") return fallback;
  const value = Number(raw);
  if (!Number.isFinite(value)) throw new Error(`${name} must be a number, got "${raw}"`);
  return value;
}

function bool(name: string, fallback: boolean): boolean {
  const raw = process.env[name]?.trim().toLowerCase();
  if (raw === undefined || raw === "") return fallback;
  if (["1", "true", "yes", "on"].includes(raw)) return true;
  if (["0", "false", "no", "off"].includes(raw)) return false;
  throw new Error(`${name} must be true or false, got "${raw}"`);
}

/** Expand a leading ~ and resolve relative paths against the repo root (not the cwd). */
function dir(name: string, fallback: string): string {
  let value = process.env[name] || fallback;
  if (value === "~" || value.startsWith("~/")) value = path.join(homedir(), value.slice(1));
  return path.resolve(REPO_ROOT, value);
}

const production = process.env.NODE_ENV === "production";

export const config = {
  production,
  host: process.env.HOST || "0.0.0.0",
  port: int("PORT", 5000),
  logLevel: process.env.LOG_LEVEL || (production ? "info" : "debug"),

  /**
   * Whether this server uses a camera at all. Off, it doesn't load the camera code, and live view,
   * timelapse and parking are unavailable; photos already taken and notifications settings remain.
   * Which camera is set by CAMERA_SOURCE and friends, read by @homeserver/camera (see .env.example).
   */
  cameraEnabled: bool("CAMERA_ENABLED", true),

  /**
   * The Pi capture service (apps/infra), reached over Tailscale: its MagicDNS name or Tailscale IP,
   * e.g. http://homepi:5100. Its camera is used with CAMERA_SOURCE=remote; its sensors always.
   */
  infraUrl: (process.env.CAMERA_URL || "http://127.0.0.1:5100").replace(/\/+$/, ""),

  snapshotDir: dir("SNAPSHOT_DIR", "snapshots"),
  /** Default seconds between timelapse frames (0 = paused). Changing it in the UI overrides this. */
  timelapseIntervalSeconds: int("TIMELAPSE_INTERVAL", 60),
  /** Snapshots older than this are deleted; 0 keeps them forever. */
  snapshotRetentionDays: int("SNAPSHOT_RETENTION_DAYS", 7),
  /** The oldest snapshots are deleted while they take more than this; 0 for no limit. */
  snapshotMaxBytes: int("SNAPSHOT_MAX_MB", 0) * 1_000_000,
  /** Snapshots aren't saved while the disk has less free than this. */
  snapshotMinFreeBytes: int("SNAPSHOT_MIN_FREE_MB", 500) * 1_000_000,

  /** Settings changed from the UI are saved here. */
  settingsFile: path.join(dir("DATA_DIR", "data"), "settings.json"),
  /** Spot detector region, references and their frames. */
  detectorDir: path.join(dir("DATA_DIR", "data"), "detector"),
  /** Cached gallery thumbnails; safe to delete. */
  thumbnailDir: path.join(dir("DATA_DIR", "data"), "thumbnails"),

  /** Notification keys and the devices that turned notifications on. */
  pushDir: path.join(dir("DATA_DIR", "data"), "push"),
  /**
   * Contact address push services see (mailto: or https:). Apple's rejects some made-up ones,
   * so set your own if iPhone notifications fail.
   */
  pushSubject: process.env.PUSH_SUBJECT || "mailto:homeserver@example.com",

  /** Built web UI. Missing in development, where Vite serves the UI instead. */
  webDist: dir("WEB_DIST", "apps/web/dist"),
} as const;

export type Config = typeof config;
