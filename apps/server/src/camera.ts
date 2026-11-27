import { spawn, type ChildProcess } from "node:child_process";
import { EventEmitter } from "node:events";
import { readFileSync } from "node:fs";
import type { FastifyBaseLogger } from "fastify";
import type { CameraStatus } from "@homeserver/shared";

const JPEG_SOI = Buffer.from([0xff, 0xd8]);
const JPEG_EOI = Buffer.from([0xff, 0xd9]);
/** If this much data arrives without a complete frame, the stream is corrupt: drop it. */
const MAX_BUFFER = 8 * 1024 * 1024;
const RESTART_DELAY_MAX_MS = 30_000;
/** A run longer than this counts as healthy and resets the restart backoff. */
const HEALTHY_RUN_MS = 60_000;
/** The camera counts as live if a frame arrived this recently. */
const LIVE_WINDOW_MS = 3_000;
const MOCK_IMAGE = new URL("../assets/test-pattern.jpg", import.meta.url);

export interface CameraOptions {
  width: number;
  height: number;
  fps: number;
  mock: boolean;
  log: FastifyBaseLogger;
}

/**
 * Splits a byte stream into JPEG frames. The returned function takes chunks as they
 * arrive and calls `onFrame` with each complete frame.
 */
export function createMjpegParser(
  onFrame: (frame: Buffer) => void,
  onOverflow: () => void = () => {},
): (chunk: Buffer) => void {
  let buf: Buffer = Buffer.alloc(0);
  return (chunk) => {
    buf = buf.length ? Buffer.concat([buf, chunk]) : chunk;
    for (;;) {
      const start = buf.indexOf(JPEG_SOI);
      if (start === -1) {
        // Keep the last byte: it may be the first half of a marker.
        buf = buf.subarray(Math.max(0, buf.length - 1));
        return;
      }
      const end = buf.indexOf(JPEG_EOI, start + 2);
      if (end === -1) {
        if (start > 0) buf = buf.subarray(start);
        if (buf.length > MAX_BUFFER) {
          onOverflow();
          buf = Buffer.alloc(0);
        }
        return;
      }
      // Copy so the frame doesn't pin the (larger) chunk it was sliced from.
      onFrame(Buffer.from(buf.subarray(start, end + 2)));
      buf = buf.subarray(end + 2);
    }
  };
}

/**
 * Runs rpicam-vid, parses MJPEG frames from its stdout, and restarts it with
 * backoff whenever it exits. Emits "frame" with each JPEG.
 */
export class Camera extends EventEmitter<{ frame: [Buffer] }> {
  private proc: ChildProcess | undefined;
  private restartTimer: NodeJS.Timeout | undefined;
  private mockTimer: NodeJS.Timeout | undefined;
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
    const { width, height, fps, log } = this.opts;
    const startedAt = Date.now();
    const stderrTail: string[] = [];
    let finished = false;

    const proc = spawn(
      "rpicam-vid",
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

    const parse = createMjpegParser(
      (frame) => this.onFrame(frame),
      () => log.warn(`camera: no frame end within ${MAX_BUFFER} bytes; discarding`),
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
      if (this.stopping) return;
      this.lastError = stderrTail.at(-1) ?? reason;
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
