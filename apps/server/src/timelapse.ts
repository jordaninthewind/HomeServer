import type { FastifyBaseLogger } from "fastify";
import type { TimelapseStatus } from "@homeserver/shared";
import type { RemoteCamera } from "./camera.js";
import { pruneSnapshots, saveSnapshot } from "./snapshots.js";

const PRUNE_INTERVAL_MS = 60 * 60 * 1000;

export interface TimelapseOptions {
  camera: RemoteCamera;
  dir: string;
  intervalSeconds: number;
  retentionDays: number;
  log: FastifyBaseLogger;
}

/** Saves a frame every `intervalSeconds` (changeable while running) and prunes old snapshots hourly. */
export class Timelapse {
  private intervalSeconds: number;
  private captureTimer: NodeJS.Timeout | undefined;
  private pruneTimer: NodeJS.Timeout | undefined;
  private nextCaptureAt: number | null = null;
  private lastCaptureAt: number | null = null;
  private capturing = false;

  constructor(private readonly opts: TimelapseOptions) {
    this.intervalSeconds = opts.intervalSeconds;
  }

  start(): void {
    this.schedule();
    if (this.opts.retentionDays > 0) {
      void this.prune();
      this.pruneTimer = setInterval(() => void this.prune(), PRUNE_INTERVAL_MS);
    }
  }

  stop(): void {
    clearTimeout(this.captureTimer);
    clearInterval(this.pruneTimer);
    this.nextCaptureAt = null;
  }

  /** Change the interval. The next capture is rescheduled from now; 0 pauses. */
  setInterval(seconds: number): void {
    if (seconds === this.intervalSeconds) return;
    this.intervalSeconds = seconds;
    this.opts.log.info(seconds ? `timelapse: interval set to ${seconds}s` : "timelapse: paused");
    this.schedule();
  }

  status(): TimelapseStatus {
    const iso = (ms: number | null) => (ms === null ? null : new Date(ms).toISOString());
    return {
      intervalSeconds: this.intervalSeconds,
      nextCaptureAt: iso(this.nextCaptureAt),
      lastCaptureAt: iso(this.lastCaptureAt),
    };
  }

  // A setTimeout chain rather than setInterval, so a new interval takes effect immediately.
  private schedule(): void {
    clearTimeout(this.captureTimer);
    if (this.intervalSeconds <= 0) {
      this.nextCaptureAt = null;
      return;
    }
    const delay = this.intervalSeconds * 1000;
    this.nextCaptureAt = Date.now() + delay;
    this.captureTimer = setTimeout(() => {
      void this.capture();
      this.schedule();
    }, delay);
  }

  private async capture(): Promise<void> {
    if (this.capturing) return; // previous capture still waiting on the camera
    this.capturing = true;
    const { camera, dir, log } = this.opts;
    try {
      const frame = await camera.snapshot(5_000);
      if (!frame) {
        log.warn("timelapse: snapshot returned no frame");
        return;
      }
      const snapshot = await saveSnapshot(frame, dir, "timelapse");
      this.lastCaptureAt = Date.now();
      log.info(`timelapse: saved ${snapshot.name}`);
    } catch (err) {
      log.error({ err }, "timelapse: error saving snapshot");
    } finally {
      this.capturing = false;
    }
  }

  private async prune(): Promise<void> {
    try {
      const n = await pruneSnapshots(this.opts.dir, this.opts.retentionDays);
      if (n) this.opts.log.info(`timelapse: pruned ${n} old snapshots`);
    } catch (err) {
      this.opts.log.error({ err }, "timelapse: error pruning snapshots");
    }
  }
}
