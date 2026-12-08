import assert from "node:assert/strict";
import { chmodSync, mkdtempSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import path from "node:path";
import { test, type TestContext } from "node:test";
import { Camera } from "../src/camera.js";

const noop = () => {};
const log = { debug: noop, info: noop, warn: noop, error: noop };

/** A Camera running `script` (Node source) in place of rpicam-vid. */
function fakeCamera(t: TestContext, script: string): Camera {
  const dir = mkdtempSync(path.join(tmpdir(), "camera-"));
  const command = path.join(dir, "fake-rpicam-vid.cjs");
  writeFileSync(command, `#!${process.execPath}\n${script}`);
  chmodSync(command, 0o755);
  const camera = new Camera({ source: "usb", device: "/dev/video-test", format: "mjpeg", width: 1, height: 1, fps: 1, mock: false, log, command, stallMs: 1_000, killGraceMs: 200 });
  t.after(() => {
    camera.stop();
    rmSync(dir, { recursive: true });
  });
  camera.start();
  return camera;
}

async function until(condition: () => boolean, what: string): Promise<void> {
  const deadline = Date.now() + 10_000;
  while (!condition()) {
    if (Date.now() > deadline) throw new Error(`timed out waiting for: ${what}`);
    await new Promise((r) => setTimeout(r, 20));
  }
}

const SEND = "const send = () => process.stdout.write(Buffer.from([0xff, 0xd8, 1, 2, 0xff, 0xd9]));";

test("restarts a process that sends frames and then hangs", async (t) => {
  const camera = fakeCamera(t, `${SEND} send(); setInterval(() => {}, 1000);`);
  await until(() => camera.status().restarts >= 1, "a restart");
  assert.match(camera.status().lastError ?? "", /no frames/);
});

test("kills a hung process that ignores SIGTERM", async (t) => {
  const camera = fakeCamera(t, `process.on("SIGTERM", () => {}); setTimeout(() => process.exit(), 20000);`);
  await until(() => camera.status().restarts >= 1, "a restart");
  // stop() only sends SIGTERM, which the restarted process ignores too.
  (camera as unknown as { proc: { kill(s: string): void } }).proc.kill("SIGKILL");
});

test("leaves a process that keeps sending frames alone", async (t) => {
  const camera = fakeCamera(t, `${SEND} send(); setInterval(send, 100);`);
  await new Promise((r) => setTimeout(r, 2_500));
  assert.equal(camera.status().live, true);
  assert.equal(camera.status().restarts, 0);
});
