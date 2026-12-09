// Camera adapters behind one interface (`Camera`). Pick one with CAMERA_SOURCE:
//   usb     a USB webcam on this machine, captured with ffmpeg
//   rpicam  a Raspberry Pi camera module on this machine, captured with rpicam-vid
//   mock    a test image, for development without a camera
//   remote  a camera on another machine, served by the capture service in apps/infra
// To add a kind of camera: write a class implementing `Camera` (extending FrameSource does most of
// it), add its name to CameraSource, and add a line to ADAPTERS.
import { LocalCamera } from "./local.js";
import { MockCamera } from "./mock.js";
import { RemoteCamera } from "./remote.js";
import type { CameraSettings } from "./settings.js";
import type { Camera, CameraSource, Logger } from "./types.js";

const ADAPTERS: Record<CameraSource, (s: CameraSettings, log: Logger) => Camera> = {
  usb: (s, log) => new LocalCamera({ ...s, source: "usb", log }),
  rpicam: (s, log) => new LocalCamera({ ...s, source: "rpicam", log }),
  mock: (s, log) => new MockCamera({ ...s, log }),
  remote: (s, log) => new RemoteCamera({ url: s.url, log }),
};

/** The camera for `settings.source`, not yet started. */
export function createCamera(settings: CameraSettings, log: Logger): Camera {
  return ADAPTERS[settings.source](settings, log);
}

export { FrameSource } from "./base.js";
export { captureCommand, findUsbCamera, type CaptureSource } from "./capture.js";
export { explain, LocalCamera, type LocalCameraOptions } from "./local.js";
export { MockCamera, type MockCameraOptions } from "./mock.js";
export { RemoteCamera, type RemoteCameraOptions } from "./remote.js";
export { readCameraSettings, type CameraSettings, type ReadOptions } from "./settings.js";
export { CAMERA_SOURCES, type Camera, type CameraFormat, type CameraSource, type Logger } from "./types.js";
