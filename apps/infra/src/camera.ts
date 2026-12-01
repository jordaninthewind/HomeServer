import { spawn, type ChildProcess } from "node:child_process";
import { EventEmitter } from "node:events";
import { readFileSync } from "node:fs";
import { createMjpegParser, MAX_FRAME_BYTES } from "@homeserver/mjpeg";
import type { CameraStatus } from "@homeserver/shared";
import type { Logger } from "./log.js";

const RESTART_DELAY_MAX_MS = 30_000;
/** A run longer than this counts as healthy and resets the restart backoff. */
const HEALTHY_RUN_MS = 60_000;
/** The camera counts as live if a frame arrived this recently. */
const LIVE_WINDOW_MS = 3_000;
/** Restart rpicam-vid if it's running but delivers no frames for this long. */
const STALL_MS = 10_000;
/** How long a stalled rpicam-vid gets to exit after SIGTERM before SIGKILL. */
const KILL_GRACE_MS = 2_000;
const MOCK_IMAGE = new URL("../assets/test-pattern.jpg", import.meta.url);

export interface CameraOptions {
  width: number;
  height: number;
  fps: number;
  mock: boolean;
  log: Logger;
  /** Overrides for tests. */
  command?: string;
  stallMs?: number;
  killGraceMs?: number;
}

/**
 * Runs rpicam-vid, parses MJPEG frames from its stdout, and restarts it with
 * backoff whenever it exits or stops delivering frames. Emits "frame" with each JPEG.
 */
export class Camera extends EventEmitter<{ frame: [Buffer] }> {
  private proc: ChildProcess | undefined;
  private restartTimer: NodeJS.Timeout | undefined;
  private mockTimer: NodeJS.Timeout | undefined;
  private stallTimer: NodeJS.Timeout | undefined;
  private killTimer: NodeJS.Timeout | undefined;
  private stopping = false;
  private restartDelayMs = 1_000;
  private latest: Buffer | undefined;
  private latestAt = 0;
  private restarts = 0;
  private lastError: string | null = null;

  constructor(private readonly opts: CameraOptions) {
    super();
    // One listener per stream viewer plus internal waiters; don't warn at 10.
    this.setMaxListeners(0);
  }

  start(): void {
    if (this.opts.mock) this.startMock();
    else this.spawnProcess();
  }

  stop(): void {
    this.stopping = true;
    clearTimeout(this.restartTimer);
    clearInterval(this.mockTimer);
    clearTimeout(this.stallTimer);
    if (this.proc && this.proc.exitCode === null) this.proc.kill("SIGTERM");
  }

  /** The most recent frame, if any (may be stale). */
  get latestFrame(): Buffer | undefined {
    return this.latest;
  }

  status(): CameraStatus {
    return {
      live: this.latestAt > 0 && Date.now() - this.latestAt < LIVE_WINDOW_MS,
      mock: this.opts.mock,
      width: this.opts.width,
      height: this.opts.height,
      fps: this.opts.fps,
      lastFrameAt: this.latestAt ? new Date(this.latestAt).toISOString() : null,
      restarts: this.restarts,
      lastError: this.lastError,
    };
  }

  /** Resolve with the next frame, or null if none arrives within `timeoutMs`. */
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

  /**
   * A recent frame (no older than `maxAgeMs`), waiting up to `timeoutMs` for one.
   * Returns null rather than a stale frame from a dead camera.
   */
  async snapshot(timeoutMs = 2_000, maxAgeMs = 2_000): Promise<Buffer | null> {
    if (this.latest && Date.now() - this.latestAt <= maxAgeMs) return this.latest;
    return this.nextFrame(timeoutMs);
  }

  private onFrame(frame: Buffer): void {
    this.latest = frame;
    this.latestAt = Date.now();
    this.emit("frame", frame);
  }

  private spawnProcess(): void {
    const {
      width, height, fps, log,
      command = "rpicam-vid", stallMs = STALL_MS, killGraceMs = KILL_GRACE_MS,
    } = this.opts;
    const startedAt = Date.now();
    const stderrTail: string[] = [];
    let finished = false;
    let stalled = false;

    const proc = spawn(
      command,
      [
        "--nopreview",
        "--timeout", "0",
        "--codec", "mjpeg",
        "--width", String(width),
        "--height", String(height),
        "--framerate", String(fps),
        "--output", "-",
      ],
      { stdio: ["ignore", "pipe", "pipe"] },
    );
    this.proc = proc;

    // rpicam-vid can hang without exiting; killing it triggers the normal restart below.
    const stallTimer = setTimeout(() => {
      stalled = true;
      log.warn(`camera: no frames for ${stallMs / 1000}s; killing rpicam-vid`);
      proc.kill("SIGTERM");
      this.killTimer = setTimeout(() => proc.kill("SIGKILL"), killGraceMs);
    }, stallMs);
    this.stallTimer = stallTimer;

    const parse = createMjpegParser(
      (frame) => {
        if (!stalled && !finished && !this.stopping) stallTimer.refresh();
        this.onFrame(frame);
      },
      () => log.warn(`camera: no frame end within ${MAX_FRAME_BYTES} bytes; discarding`),
    );
    proc.stdout?.on("data", parse);
    // Keep only the last few lines so a failure can be explained without log spam.
    proc.stderr?.setEncoding("utf8").on("data", (text: string) => {
      for (const line of text.split("\n")) {
        if (!line.trim()) continue;
        stderrTail.push(line.trimEnd());
        if (stderrTail.length > 20) stderrTail.shift();
      }
    });

    // A failed spawn (e.g. rpicam-vid not installed) emits "error" and may or may not
    // also emit "close"; handle whichever comes first, once.
    const finish = (reason: string) => {
      if (finished) return;
      finished = true;
      clearTimeout(stallTimer);
      clearTimeout(this.killTimer);
      if (this.stopping) return;
      this.lastError = stalled ? `rpicam-vid sent no frames for ${stallMs / 1000}s` : (stderrTail.at(-1) ?? reason);
      log.error(`camera: rpicam-vid ${reason}; last output:\n${stderrTail.join("\n") || "(none)"}`);
      this.scheduleRestart(startedAt);
    };
    proc.on("error", (err) => finish(`failed: ${err.message}`));
    proc.on("close", (code, signal) => finish(`exited (code ${code}, signal ${signal})`));
  }

  private scheduleRestart(startedAt: number): void {
    if (Date.now() - startedAt > HEALTHY_RUN_MS) this.restartDelayMs = 1_000;
    const delay = this.restartDelayMs;
    this.opts.log.info(`camera: restarting rpicam-vid in ${delay / 1000}s`);
    this.restartTimer = setTimeout(() => {
      this.restarts++;
      this.spawnProcess();
    }, delay);
    this.restartDelayMs = Math.min(delay * 2, RESTART_DELAY_MAX_MS);
  }

  private startMock(): void {
    const image = readFileSync(MOCK_IMAGE);
    const fps = Math.min(this.opts.fps, 10);
    this.opts.log.warn("camera: CAMERA_MOCK is on; serving a test image instead of rpicam-vid");
    this.mockTimer = setInterval(() => this.onFrame(image), 1000 / fps);
  }
}
