import { EventEmitter } from "node:events";
import type { CameraStatus } from "@homeserver/shared";
import type { Camera, CameraSource } from "./types.js";

/** The camera counts as live if a frame arrived this recently. */
export const LIVE_WINDOW_MS = 3_000;

/** What every adapter shares: the latest frame, waiting for frames, and subscribing to them. */
export abstract class FrameSource extends EventEmitter<{ frame: [Buffer] }> implements Camera {
  abstract readonly source: CameraSource;
  abstract start(): void;
  abstract stop(): void;
  abstract status(): CameraStatus;

  protected latest: Buffer | undefined;
  protected latestAt = 0;

  constructor() {
    super();
    // One listener per stream viewer plus internal waiters; don't warn at 10.
    this.setMaxListeners(0);
  }

  get latestFrame(): Buffer | undefined {
    return this.latest;
  }

  protected get live(): boolean {
    return this.latestAt > 0 && Date.now() - this.latestAt < LIVE_WINDOW_MS;
  }

  protected get lastFrameAt(): string | null {
    return this.latestAt ? new Date(this.latestAt).toISOString() : null;
  }

  /** Adapters call this with each new frame. */
  protected onFrame(frame: Buffer): void {
    this.latest = frame;
    this.latestAt = Date.now();
    this.emit("frame", frame);
  }

  watch(onFrame: (frame: Buffer) => void): () => void {
    this.on("frame", onFrame);
    return () => void this.off("frame", onFrame);
  }

  nextFrame(timeoutMs = 5_000): Promise<Buffer | null> {
    return new Promise((resolve) => {
      const onFrame = (frame: Buffer) => {
        clearTimeout(timer);
        resolve(frame);
      };
      const timer = setTimeout(() => {
        this.off("frame", onFrame);
        resolve(null);
      }, timeoutMs);
      this.once("frame", onFrame);
    });
  }

  async snapshot(timeoutMs = 2_000, maxAgeMs = 2_000): Promise<Buffer | null> {
    if (this.latest && Date.now() - this.latestAt <= maxAgeMs) return this.latest;
    return this.nextFrame(timeoutMs);
  }
}
