import assert from "node:assert/strict";
import { chmodSync, mkdtempSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import path from "node:path";
import { test, type TestContext } from "node:test";
import { LocalCamera } from "../src/local.js";
import { log, until } from "./helpers.js";

/** A LocalCamera running `script` (Node source) in place of ffmpeg. */
function fakeCamera(t: TestContext, script: string): LocalCamera {
  const dir = mkdtempSync(path.join(tmpdir(), "camera-"));
  const command = path.join(dir, "fake-ffmpeg.cjs");
  writeFileSync(command, `#!${process.execPath}\n${script}`);
  chmodSync(command, 0o755);
  const camera = new LocalCamera({ source: "usb", device: "/dev/video-test", format: "mjpeg", width: 1, height: 1, fps: 1, log, command, stallMs: 1_000, killGraceMs: 200 });
  t.after(() => {
    camera.stop();
    rmSync(dir, { recursive: true });
  });
  camera.start();
  return camera;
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
