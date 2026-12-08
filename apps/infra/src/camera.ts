import { spawn, type ChildProcess } from "node:child_process";
import { EventEmitter } from "node:events";
import { readFileSync } from "node:fs";
import path from "node:path";
import { createMjpegParser, MAX_FRAME_BYTES } from "@homeserver/mjpeg";
import type { CameraStatus } from "@homeserver/shared";
import { captureCommand, findUsbCamera, type CameraFormat, type CameraSource } from "./capture.js";
import type { Logger } from "./log.js";

const RESTART_DELAY_MAX_MS = 30_000;
/** A run longer than this counts as healthy and resets the restart backoff. */
const HEALTHY_RUN_MS = 60_000;
/** The camera counts as live if a frame arrived this recently. */
const LIVE_WINDOW_MS = 3_000;
/** Restart the capture process if it's running but delivers no frames for this long. */
const STALL_MS = 10_000;
/** How long a stalled capture process gets to exit after SIGTERM before SIGKILL. */
const KILL_GRACE_MS = 2_000;
const MOCK_IMAGE = new URL("../assets/test-pattern.jpg", import.meta.url);

export interface CameraOptions {
  source: CameraSource;
  /** USB only: the V4L2 device, or null to find the first USB camera. */
  device: string | null;
  format: CameraFormat;
  width: number;
  height: number;
  fps: number;
  mock: boolean;
  log: Logger;
  /** Overrides for tests: the program run in place of ffmpeg/rpicam-vid, and the USB device lookup. */
  command?: string;
  findDevice?: () => string | null;
  stallMs?: number;
  killGraceMs?: number;
}

/**
 * Runs the capture process (ffmpeg for a USB camera, rpicam-vid for a Pi camera module), parses MJPEG
 * frames from its stdout, and restarts it with backoff whenever it exits or stops delivering frames.
 * Emits "frame" with each JPEG.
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
    const { log, stallMs = STALL_MS, killGraceMs = KILL_GRACE_MS, findDevice = findUsbCamera } = this.opts;
    const startedAt = Date.now();
    const stderrTail: string[] = [];
    let finished = false;
    let stalled = false;

    // Look for the USB camera each time, so one plugged in (or back in) later is picked up.
    const device = this.opts.source === "usb" ? (this.opts.device ?? findDevice()) : "";
    if (device === null) {
      this.lastError = "no USB camera found (nothing in /dev/v4l/by-id); plug one in or set CAMERA_DEVICE";
      log.error(`camera: ${this.lastError}`);
      this.scheduleRestart(startedAt);
      return;
    }
    const capture = captureCommand(this.opts, device);
    const command = this.opts.command ?? capture.command;
    const name = path.basename(capture.command);
    if (this.restarts === 0) log.info(`camera: ${name} ${capture.args.join(" ")}`);

    const proc = spawn(command, capture.args, { stdio: ["ignore", "pipe", "pipe"] });
    this.proc = proc;

    // The capture process can hang without exiting; killing it triggers the normal restart below.
    const stallTimer = setTimeout(() => {
      stalled = true;
      log.warn(`camera: no frames for ${stallMs / 1000}s; killing ${name}`);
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

    // A failed spawn (e.g. ffmpeg not installed) emits "error" and may or may not
    // also emit "close"; handle whichever comes first, once.
    const finish = (reason: string) => {
      if (finished) return;
      finished = true;
      clearTimeout(stallTimer);
      clearTimeout(this.killTimer);
      if (this.stopping) return;
      this.lastError = stalled
        ? `${name} sent no frames for ${stallMs / 1000}s`
        : explain(stderrTail.at(-1) ?? reason, this.opts.format, device);
      log.error(`camera: ${name} ${reason}; last output:\n${stderrTail.join("\n") || "(none)"}`);
      this.scheduleRestart(startedAt);
    };
    proc.on("error", (err) => finish(`failed: ${err.message}`));
    proc.on("close", (code, signal) => finish(`exited (code ${code}, signal ${signal})`));
  }

  private scheduleRestart(startedAt: number): void {
    if (Date.now() - startedAt > HEALTHY_RUN_MS) this.restartDelayMs = 1_000;
    const delay = this.restartDelayMs;
    this.opts.log.info(`camera: restarting capture in ${delay / 1000}s`);
    this.restartTimer = setTimeout(() => {
      this.restarts++;
      this.spawnProcess();
    }, delay);
    this.restartDelayMs = Math.min(delay * 2, RESTART_DELAY_MAX_MS);
  }

  private startMock(): void {
    const image = readFileSync(MOCK_IMAGE);
    const fps = Math.min(this.opts.fps, 10);
    this.opts.log.warn("camera: CAMERA_MOCK is on; serving a test image instead of the camera");
    this.mockTimer = setInterval(() => this.onFrame(image), 1000 / fps);
  }
}

/** Add a hint to the common USB failures, since ffmpeg's own messages don't say what to change. */
export function explain(message: string, format: CameraFormat, device: string): string {
  if (/ENOENT/.test(message) && /ffmpeg/.test(message)) return `${message} (install it: sudo apt install ffmpeg)`;
  if (/Permission denied/i.test(message)) return `${message} (add the service's user to the "video" group)`;
  if (/No such file or directory/i.test(message) && device) return `${message} (is the camera plugged in? Check CAMERA_DEVICE)`;
  if (/Device or resource busy/i.test(message)) return `${message} (another program is using the camera)`;
  if (/proper format|Invalid argument|not supported/i.test(message) && format === "mjpeg") {
    return `${message} (the camera may not offer MJPEG at this size and rate: see v4l2-ctl --list-formats-ext, or try CAMERA_FORMAT=raw)`;
  }
  return message;
}
