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
  const raw = process.env[name]?.toLowerCase();
  if (raw === undefined || raw === "") return fallback;
  return raw === "1" || raw === "true" || raw === "yes";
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

  camera: {
    width: int("CAMERA_WIDTH", 1280),
    height: int("CAMERA_HEIGHT", 720),
    fps: int("CAMERA_FPS", 30),
    /** Serve a test image instead of running rpicam-vid (for development off the Pi). */
    mock: bool("CAMERA_MOCK", false),
  },

  snapshotDir: dir("SNAPSHOT_DIR", "snapshots"),
  /** Default seconds between timelapse frames (0 = paused). Changing it in the UI overrides this. */
  timelapseIntervalSeconds: int("TIMELAPSE_INTERVAL", 60),
  /** Snapshots older than this are deleted; 0 keeps them forever. */
  snapshotRetentionDays: int("SNAPSHOT_RETENTION_DAYS", 7),

  /** Settings changed from the UI are saved here. */
  settingsFile: path.join(dir("DATA_DIR", "data"), "settings.json"),
  /** Spot detector region, references and their frames. */
  detectorDir: path.join(dir("DATA_DIR", "data"), "detector"),

  /** Built web UI. Missing in development, where Vite serves the UI instead. */
  webDist: dir("WEB_DIST", "apps/web/dist"),
} as const;

export type Config = typeof config;
