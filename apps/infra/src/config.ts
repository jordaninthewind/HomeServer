import { config as loadEnv } from "dotenv";
import path from "node:path";
import { fileURLToPath } from "node:url";
import type { CameraFormat, CameraSource } from "./capture.js";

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

function oneOf<T extends string>(name: string, values: readonly T[], fallback: T): T {
  const raw = process.env[name]?.toLowerCase();
  if (raw === undefined || raw === "") return fallback;
  if (!(values as readonly string[]).includes(raw)) throw new Error(`${name} must be one of ${values.join(", ")}, got "${raw}"`);
  return raw as T;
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
    /** "usb" for a USB webcam (via ffmpeg), "rpicam" for a Pi camera module (via rpicam-vid). */
    source: oneOf<CameraSource>("CAMERA_SOURCE", ["usb", "rpicam"], "usb"),
    /** USB only: the V4L2 device. Empty finds the first USB camera, each time capture starts. */
    device: process.env.CAMERA_DEVICE || null,
    /** USB only: "mjpeg" (passed through, almost no CPU) or "raw" (for cameras without MJPEG; ffmpeg encodes). */
    format: oneOf<CameraFormat>("CAMERA_FORMAT", ["mjpeg", "raw"], "mjpeg"),
    width: int("CAMERA_WIDTH", 1280),
    height: int("CAMERA_HEIGHT", 720),
    fps: int("CAMERA_FPS", 30),
    /** Serve a test image instead of using a camera (for development off the Pi). */
    mock: bool("CAMERA_MOCK", false),
  },
} as const;
