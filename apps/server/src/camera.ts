import { EventEmitter } from "node:events";
import type { FastifyBaseLogger } from "fastify";
import { createMjpegParser, MAX_FRAME_BYTES } from "@homeserver/mjpeg";
import type { CameraStatus } from "@homeserver/shared";

/** The camera counts as live if a frame arrived this recently. */
const LIVE_WINDOW_MS = 3_000;
/** How often to fetch a single frame while nobody is watching the live stream. */
const POLL_MS = 1_000;
/** How often to refresh the Pi's camera status (resolution, restarts, errors). */
const STATUS_MS = 5_000;
const STREAM_RETRY_MS = 2_000;
/** Reconnect the live stream if it delivers nothing for this long (e.g. the Pi lost power mid-stream). */
const STREAM_STALL_MS = 5_000;
/** While the stream is open, go back to polling single frames once the newest is this old. */
const STREAM_STALE_MS = 2_000;
const REQUEST_TIMEOUT_MS = 4_000;

export interface RemoteCameraOptions {
  /** Base URL of the Pi capture service (apps/infra), e.g. http://homepi:5100. */
  url: string;
  log: FastifyBaseLogger;
  /** Overrides STREAM_STALL_MS (for tests). */
  streamStallMs?: number;
}

/**
 * The Pi's camera, reached over Tailscale through the capture service in apps/infra.
 *
 * To keep traffic from the Pi low, the full-rate MJPEG stream is only held open while at least
 * one viewer is `watch()`ing. The rest of the time a single frame is fetched every second, which
 * is all the detector, timelapse and snapshots need. Emits "frame" with each JPEG either way.
 */
export class RemoteCamera extends EventEmitter<{ frame: [Buffer] }> {
  private readonly url: string;
  private readonly log: FastifyBaseLogger;
  private readonly streamStallMs: number;
  private latest: Buffer | undefined;
  private latestAt = 0;
  private remote: CameraStatus | null = null;
  private reachError: string | null = null;
  private viewers = 0;
  private stream: AbortController | null = null;
  private pollTimer: NodeJS.Timeout | undefined;
  private statusTimer: NodeJS.Timeout | undefined;
  private stopped = false;

  constructor(opts: RemoteCameraOptions) {
    super();
    this.url = opts.url.replace(/\/+$/, "");
    this.log = opts.log;
    this.streamStallMs = opts.streamStallMs ?? STREAM_STALL_MS;
    // One listener per stream viewer plus internal waiters; don't warn at 10.
    this.setMaxListeners(0);
  }

  start(): void {
    this.log.info(`camera: using the Pi capture service at ${this.url}`);
    void this.pollStatus();
    void this.pollFrame();
  }

  stop(): void {
    this.stopped = true;
    clearTimeout(this.pollTimer);
    clearTimeout(this.statusTimer);
    this.stream?.abort();
  }

  /** The most recent frame, if any (may be stale). */
  get latestFrame(): Buffer | undefined {
    return this.latest;
  }

  status(): CameraStatus {
    const base: CameraStatus = this.remote ?? {
      live: false,
      mock: false,
      width: 1280,
      height: 720,
      fps: 30,
      lastFrameAt: null,
      restarts: 0,
      lastError: null,
    };
    return {
      ...base,
      // Live means frames are reaching *this* server, not just that the Pi has them.
      live: this.latestAt > 0 && Date.now() - this.latestAt < LIVE_WINDOW_MS,
      lastFrameAt: this.latestAt ? new Date(this.latestAt).toISOString() : base.lastFrameAt,
      lastError: this.reachError ?? base.lastError,
    };
  }

  /** Subscribe to every frame at full rate (opens the live stream from the Pi). Returns an unsubscribe function. */
  watch(onFrame: (frame: Buffer) => void): () => void {
    this.on("frame", onFrame);
    if (++this.viewers === 1) this.openStream();
    let done = false;
    return () => {
      if (done) return;
      done = true;
      this.off("frame", onFrame);
      if (--this.viewers === 0) {
        this.stream?.abort();
        this.stream = null;
      }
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

  private unreachable(err: unknown): void {
    const message = `Can't reach the Pi at ${this.url}: ${(err as Error).message}`;
    if (this.reachError !== message) this.log.warn(`camera: ${message}`);
    this.reachError = message;
  }

  private reachable(): void {
    if (this.reachError) this.log.info("camera: Pi capture service is reachable again");
    this.reachError = null;
  }

  private async pollStatus(): Promise<void> {
    try {
      const res = await fetch(`${this.url}/status`, { signal: AbortSignal.timeout(REQUEST_TIMEOUT_MS) });
      if (!res.ok) throw new Error(`${res.status} ${res.statusText}`);
      this.remote = ((await res.json()) as { camera: CameraStatus }).camera;
      this.reachable();
    } catch (err) {
      this.unreachable(err);
    }
    if (!this.stopped) this.statusTimer = setTimeout(() => void this.pollStatus(), STATUS_MS);
  }

  private async pollFrame(): Promise<void> {
    // While the live stream is flowing it already delivers every frame.
    if (!this.stream || Date.now() - this.latestAt > STREAM_STALE_MS) {
      try {
        const res = await fetch(`${this.url}/frame.jpg`, { signal: AbortSignal.timeout(REQUEST_TIMEOUT_MS) });
        // 503 means the Pi is up but its camera has no frame; /status explains why.
        if (res.ok) this.onFrame(Buffer.from(await res.arrayBuffer()));
        else await res.body?.cancel();
      } catch (err) {
        this.unreachable(err);
      }
    }
    if (!this.stopped) this.pollTimer = setTimeout(() => void this.pollFrame(), POLL_MS);
  }

  private openStream(): void {
    const controller = new AbortController();
    this.stream = controller;
    this.log.debug("camera: opening the live stream from the Pi");

    // A connection that died without closing never ends by itself, so give up on a silent one.
    // Timed per stream: polled frames keep `latestAt` fresh and would hide the stall.
    const stall = setTimeout(
      () => controller.abort(new Error(`no frames for ${this.streamStallMs} ms`)),
      this.streamStallMs,
    );

    const parse = createMjpegParser(
      (frame) => {
        stall.refresh();
        this.onFrame(frame);
      },
      () => this.log.warn(`camera: no frame end within ${MAX_FRAME_BYTES} bytes; discarding`),
    );

    void (async () => {
      try {
        const res = await fetch(`${this.url}/stream`, { signal: controller.signal });
        if (!res.ok || !res.body) throw new Error(`${res.status} ${res.statusText}`);
        for await (const chunk of res.body) parse(Buffer.from(chunk));
        throw new Error("stream ended");
      } catch (err) {
        if (this.stream !== controller || this.stopped) return; // the last viewer left, or shutting down
        // A stall doesn't mean the Pi is unreachable (its camera may be down); /status tells which.
        if (controller.signal.aborted) this.log.debug(`camera: live stream stalled (${(err as Error).message})`);
        else this.unreachable(err);
      } finally {
        clearTimeout(stall);
      }
      // Still wanted: reconnect after a pause (the 1 s frame poll covers the gap).
      if (this.stream === controller && !this.stopped) {
        this.stream = null;
        setTimeout(() => {
          if (this.viewers > 0 && !this.stream && !this.stopped) this.openStream();
        }, STREAM_RETRY_MS);
      }
    })();
  }
}
