import { config as loadEnv } from "dotenv";
import path from "node:path";
import { fileURLToPath } from "node:url";
import { readCameraSettings } from "@homeserver/camera";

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

  /**
   * The camera this service captures from and serves (CAMERA_SOURCE: usb, rpicam or mock; see .env.example).
   * "remote" isn't allowed here: this service is what a remote camera connects to.
   */
  camera: readCameraSettings(process.env, { defaultSource: "usb", allowed: ["usb", "rpicam", "mock"] }),
} as const;
