import type { CameraStatus } from "@homeserver/shared";

/** Where frames come from. Each has an adapter in this package; see `createCamera`. */
export type CameraSource = "usb" | "rpicam" | "mock" | "remote";
export const CAMERA_SOURCES: readonly CameraSource[] = ["usb", "rpicam", "mock", "remote"];

/** What a USB camera is asked to send; see capture.ts. */
export type CameraFormat = "mjpeg" | "raw";

/** The logger the adapters write to. Fastify's logger and apps/infra's both fit. */
export interface Logger {
  debug(msg: string): void;
  info(msg: string): void;
  warn(msg: string): void;
  error(msg: string): void;
}

/**
 * A camera, whichever adapter is behind it. This is all the server and the capture service use,
 * so adding a kind of camera means adding an adapter, not changing them.
 */
export interface Camera {
  readonly source: CameraSource;
  start(): void;
  stop(): void;
  /** The most recent frame (a JPEG), if any. It may be stale: check `status().live`. */
  readonly latestFrame: Buffer | undefined;
  status(): CameraStatus;
  /**
   * Every frame at full rate, for live viewers. Returns an unsubscribe function. A remote camera only
   * streams at full rate while someone is watching, so use this rather than listening for frames.
   */
  watch(onFrame: (frame: Buffer) => void): () => void;
  /** The next frame, or null if none arrives within `timeoutMs`. */
  nextFrame(timeoutMs?: number): Promise<Buffer | null>;
  /** A frame no older than `maxAgeMs`, waiting up to `timeoutMs` for one. Null rather than a stale frame. */
  snapshot(timeoutMs?: number, maxAgeMs?: number): Promise<Buffer | null>;
}
