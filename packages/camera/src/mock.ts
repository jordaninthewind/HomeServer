import { readFileSync } from "node:fs";
import type { CameraStatus } from "@homeserver/shared";
import { FrameSource } from "./base.js";
import type { Logger } from "./types.js";

const TEST_PATTERN = new URL("../assets/test-pattern.jpg", import.meta.url);

export interface MockCameraOptions {
  width: number;
  height: number;
  fps: number;
  log: Logger;
}

/** A test image at up to 10 fps, for development without a camera. */
export class MockCamera extends FrameSource {
  readonly source = "mock";
  private timer: NodeJS.Timeout | undefined;

  constructor(private readonly opts: MockCameraOptions) {
    super();
  }

  start(): void {
    const image = readFileSync(TEST_PATTERN);
    this.opts.log.warn("camera: serving a test image instead of a camera (CAMERA_SOURCE=mock)");
    this.timer = setInterval(() => this.onFrame(image), 1000 / Math.min(this.opts.fps, 10));
  }

  stop(): void {
    clearInterval(this.timer);
  }

  status(): CameraStatus {
    const { width, height, fps } = this.opts;
    return { source: "mock", remote: false, live: this.live, mock: true, width, height, fps, lastFrameAt: this.lastFrameAt, restarts: 0, lastError: null };
  }
}
