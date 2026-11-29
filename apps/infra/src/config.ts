import { config as loadEnv } from "dotenv";
import path from "node:path";
import { fileURLToPath } from "node:url";

// This file lives at apps/infra/{src,dist}/config.*, so the repo root is three levels up.
const REPO_ROOT = path.resolve(path.dirname(fileURLToPath(import.meta.url)), "../../..");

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

const production = process.env.NODE_ENV === "production";

export const config = {
  production,
  /**
   * Address to listen on. "tailscale" means this machine's Tailscale IPv4 address, so only devices
   * on your tailnet can reach the camera. That's the default in production; development defaults
   * to 127.0.0.1 so `pnpm dev` works on a machine without Tailscale.
   */
  host: process.env.INFRA_HOST || (production ? "tailscale" : "127.0.0.1"),
  port: int("INFRA_PORT", 5100),
  logLevel: process.env.LOG_LEVEL || (production ? "info" : "debug"),

  camera: {
    width: int("CAMERA_WIDTH", 1280),
    height: int("CAMERA_HEIGHT", 720),
    fps: int("CAMERA_FPS", 30),
    /** Serve a test image instead of running rpicam-vid (for development off the Pi). */
    mock: bool("CAMERA_MOCK", false),
  },
} as const;
