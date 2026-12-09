import assert from "node:assert/strict";
import { mkdirSync, mkdtempSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import path from "node:path";
import { test } from "node:test";
import { captureCommand, findUsbCamera } from "../src/capture.js";
import { explain, LocalCamera } from "../src/local.js";
import { log } from "./helpers.js";
const settings = { width: 1280, height: 720, fps: 30 };

test("a USB camera's MJPEG is passed through, with the Huffman tables added", () => {
  const { command, args } = captureCommand({ ...settings, source: "usb", format: "mjpeg" }, "/dev/video0");
  assert.equal(command, "ffmpeg");
  const joined = args.join(" ");
  assert.match(joined, /-f v4l2 -input_format mjpeg -video_size 1280x720 -framerate 30 -i \/dev\/video0/);
  assert.match(joined, /-c:v copy -bsf:v mjpeg2jpeg -f mjpeg -$/);
});

test("a camera without MJPEG is encoded by ffmpeg", () => {
  const { args } = captureCommand({ ...settings, source: "usb", format: "raw" }, "/dev/video0");
  const joined = args.join(" ");
  assert.match(joined, /-input_format yuyv422/);
  assert.match(joined, /-c:v mjpeg -q:v 5/);
  assert.doesNotMatch(joined, /copy/);
});

test("a Pi camera module still uses rpicam-vid", () => {
  const { command, args } = captureCommand({ ...settings, source: "rpicam", format: "mjpeg" }, "");
  assert.equal(command, "rpicam-vid");
  assert.deepEqual(args.slice(-8), ["--width", "1280", "--height", "720", "--framerate", "30", "--output", "-"]);
});

test("finds the first USB camera by its stable name", (t) => {
  const dir = mkdtempSync(path.join(tmpdir(), "v4l-"));
  t.after(() => rmSync(dir, { recursive: true }));
  assert.equal(findUsbCamera(path.join(dir, "missing")), null);
  assert.equal(findUsbCamera(dir), null);
  // Each camera has a metadata node (index1) too, which can't capture.
  for (const n of ["usb-Logitech_C920_AB12-video-index1", "usb-Logitech_C920_AB12-video-index0", "platform-csi-video-index0"]) {
    writeFileSync(path.join(dir, n), "");
  }
  mkdirSync(path.join(dir, "usb-Zzz_Cam-video-index0"));
  assert.equal(findUsbCamera(dir), path.join(dir, "usb-Logitech_C920_AB12-video-index0"));
});

test("with no USB camera, it says so and keeps looking", async (t) => {
  let looks = 0;
  const camera = new LocalCamera({
    ...settings, source: "usb", device: null, format: "mjpeg", log,
    command: "/nonexistent", findDevice: () => (looks++, null),
  });
  t.after(() => camera.stop());
  camera.start();
  assert.match(camera.status().lastError ?? "", /no USB camera found/);
  assert.equal(looks, 1);
  await new Promise((r) => setTimeout(r, 1_100)); // first retry after 1s
  assert.equal(looks, 2);
});

test("common failures get a hint", () => {
  assert.match(explain("failed: spawn ffmpeg ENOENT", "mjpeg", "/dev/video0"), /apt install ffmpeg/);
  assert.match(explain("failed: spawn rpicam-vid ENOENT", "mjpeg", ""), /apt install rpicam-apps/);
  assert.match(explain("/dev/video0: Permission denied", "mjpeg", "/dev/video0"), /"video" group/);
  assert.match(explain("/dev/video0: Device or resource busy", "mjpeg", "/dev/video0"), /another program/);
  assert.match(explain("[video4linux2,v4l2 @ 0x1] Cannot find a proper format for codec 'mjpeg'", "mjpeg", "/dev/video0"), /CAMERA_FORMAT=raw/);
  assert.equal(explain("something else", "mjpeg", "/dev/video0"), "something else");
});
