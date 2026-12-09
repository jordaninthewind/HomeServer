import { CAMERA_SOURCES, type CameraFormat, type CameraSource } from "./types.js";

/** Everything any adapter needs. Each one reads only its own fields. */
export interface CameraSettings {
  source: CameraSource;
  /** usb: the V4L2 device, or null to find the first USB camera each time capture starts. */
  device: string | null;
  /** usb: "mjpeg" (passed through, almost no CPU) or "raw" (for cameras without MJPEG; ffmpeg encodes). */
  format: CameraFormat;
  /** usb, rpicam, mock: the mode to capture in. A remote camera reports its own. */
  width: number;
  height: number;
  fps: number;
  /** remote: the capture service (apps/infra), e.g. http://homepi:5100. */
  url: string;
}

export interface ReadOptions {
  /** Used when CAMERA_SOURCE isn't set. */
  defaultSource: CameraSource;
  /** The sources this app can use, if not all of them. */
  allowed?: readonly CameraSource[];
}

type Env = Record<string, string | undefined>;

/**
 * Camera settings from environment variables (CAMERA_SOURCE, CAMERA_DEVICE, …; see .env.example).
 * Throws with a message naming the variable when one is invalid, so a typo stops startup instead of
 * quietly using another camera.
 */
export function readCameraSettings(env: Env, { defaultSource, allowed = CAMERA_SOURCES }: ReadOptions): CameraSettings {
  const text = (name: string) => env[name]?.trim() || undefined;

  const int = (name: string, fallback: number) => {
    const raw = text(name);
    if (raw === undefined) return fallback;
    const value = Number(raw);
    if (!Number.isInteger(value) || value <= 0) throw new Error(`${name} must be a positive whole number, got "${raw}"`);
    return value;
  };

  const oneOf = <T extends string>(name: string, values: readonly T[], fallback: T): T => {
    const raw = text(name)?.toLowerCase();
    if (raw === undefined) return fallback;
    if (!(values as readonly string[]).includes(raw)) throw new Error(`${name} must be one of ${values.join(", ")}, got "${raw}"`);
    return raw as T;
  };

  // CAMERA_MOCK=true is the older way to ask for the test image.
  const mock = ["1", "true", "yes"].includes(text("CAMERA_MOCK")?.toLowerCase() ?? "");
  const source = mock ? "mock" : oneOf("CAMERA_SOURCE", allowed, defaultSource);

  return {
    source,
    device: text("CAMERA_DEVICE") ?? null,
    format: oneOf<CameraFormat>("CAMERA_FORMAT", ["mjpeg", "raw"], "mjpeg"),
    width: int("CAMERA_WIDTH", 1280),
    height: int("CAMERA_HEIGHT", 720),
    fps: int("CAMERA_FPS", 30),
    url: (text("CAMERA_URL") ?? "http://127.0.0.1:5100").replace(/\/+$/, ""),
  };
}
