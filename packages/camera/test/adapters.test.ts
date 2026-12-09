import assert from "node:assert/strict";
import { test } from "node:test";
import { createCamera, LocalCamera, MockCamera, readCameraSettings, RemoteCamera } from "../src/index.js";
import { log } from "./helpers.js";

test("CAMERA_SOURCE picks the adapter, and each app has its own default", () => {
  const pick = (env: Record<string, string>, defaultSource: "usb" | "remote") =>
    createCamera(readCameraSettings(env, { defaultSource }), log);

  const usb = pick({ CAMERA_SOURCE: "usb" }, "remote");
  assert.ok(usb instanceof LocalCamera);
  assert.equal(usb.source, "usb");
  assert.equal(pick({ CAMERA_SOURCE: "RPiCam" }, "usb").source, "rpicam");
  assert.ok(pick({ CAMERA_SOURCE: "mock" }, "usb") instanceof MockCamera);
  assert.ok(pick({ CAMERA_SOURCE: "remote" }, "usb") instanceof RemoteCamera);
  // Unset or empty: the app's default (the server uses a remote camera, the Pi service a USB one).
  assert.ok(pick({}, "remote") instanceof RemoteCamera);
  assert.equal(pick({ CAMERA_SOURCE: "" }, "usb").source, "usb");
  // The older switch still gives the test image.
  assert.ok(pick({ CAMERA_SOURCE: "usb", CAMERA_MOCK: "true" }, "usb") instanceof MockCamera);
});

test("settings are read from the environment, with defaults", () => {
  assert.deepEqual(readCameraSettings({}, { defaultSource: "usb" }), {
    source: "usb", device: null, format: "mjpeg", width: 1280, height: 720, fps: 30, url: "http://127.0.0.1:5100",
  });
  const s = readCameraSettings(
    { CAMERA_DEVICE: "/dev/video2", CAMERA_FORMAT: "raw", CAMERA_WIDTH: "640", CAMERA_HEIGHT: "480", CAMERA_FPS: "15", CAMERA_URL: "http://homepi:5100/" },
    { defaultSource: "usb" },
  );
  assert.deepEqual(s, { source: "usb", device: "/dev/video2", format: "raw", width: 640, height: 480, fps: 15, url: "http://homepi:5100" });
});

test("a bad value stops startup with the variable's name", () => {
  const read = (env: Record<string, string>) => () => readCameraSettings(env, { defaultSource: "usb", allowed: ["usb", "rpicam", "mock"] });
  assert.throws(read({ CAMERA_SOURCE: "webcam" }), /CAMERA_SOURCE must be one of usb, rpicam, mock, got "webcam"/);
  assert.throws(read({ CAMERA_SOURCE: "remote" }), /CAMERA_SOURCE must be one of/);
  assert.throws(read({ CAMERA_FORMAT: "h264" }), /CAMERA_FORMAT/);
  assert.throws(read({ CAMERA_WIDTH: "wide" }), /CAMERA_WIDTH must be a positive whole number/);
});

test("the test image camera sends frames and says what it is", async (t) => {
  const camera = new MockCamera({ width: 1280, height: 720, fps: 30, log });
  t.after(() => camera.stop());
  camera.start();
  const frame = await camera.nextFrame(1_000);
  assert.ok(frame && frame[0] === 0xff && frame[1] === 0xd8, "a JPEG");
  const status = camera.status();
  assert.equal(status.live, true);
  assert.equal(status.source, "mock");
  assert.equal(status.mock, true);
  assert.equal(status.remote, false);

  const seen: Buffer[] = [];
  const unwatch = camera.watch((f) => seen.push(f));
  await camera.nextFrame(1_000);
  unwatch();
  const count = seen.length;
  assert.ok(count >= 1);
  await camera.nextFrame(1_000);
  assert.equal(seen.length, count, "no frames after unsubscribing");
});
