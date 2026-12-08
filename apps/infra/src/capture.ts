import { readdirSync } from "node:fs";
import path from "node:path";

/** "usb": a USB webcam through V4L2 and ffmpeg. "rpicam": a Raspberry Pi camera module through rpicam-vid. */
export type CameraSource = "usb" | "rpicam";
/**
 * What a USB camera is asked to send. "mjpeg": JPEG frames, passed through as they are (almost no CPU;
 * nearly every webcam supports it). "raw": uncompressed frames that ffmpeg encodes, for cameras without MJPEG.
 */
export type CameraFormat = "mjpeg" | "raw";

export interface CaptureSettings {
  source: CameraSource;
  width: number;
  height: number;
  fps: number;
  format: CameraFormat;
}

export interface CaptureCommand {
  command: string;
  args: string[];
}

const BY_ID = "/dev/v4l/by-id";

/**
 * The first USB camera's stable device path, e.g. /dev/v4l/by-id/usb-Logitech_C920_…-video-index0, or null.
 * /dev/videoN numbers can change between boots (and the Pi's own video devices take some), these don't.
 */
export function findUsbCamera(dir = BY_ID): string | null {
  let names: string[];
  try {
    names = readdirSync(dir);
  } catch {
    return null; // no V4L2 devices at all
  }
  const camera = names.filter((n) => n.startsWith("usb-") && n.endsWith("-video-index0")).sort()[0];
  return camera ? path.join(dir, camera) : null;
}

/** The program that writes a stream of JPEG frames to stdout. `device` is only used for USB. */
export function captureCommand(s: CaptureSettings, device: string): CaptureCommand {
  if (s.source === "rpicam") {
    return {
      command: "rpicam-vid",
      args: [
        "--nopreview",
        "--timeout", "0",
        "--codec", "mjpeg",
        "--width", String(s.width),
        "--height", String(s.height),
        "--framerate", String(s.fps),
        "--output", "-",
      ],
    };
  }
  const output =
    s.format === "mjpeg"
      ? // Webcams often leave out the standard Huffman tables; mjpeg2jpeg adds them so every frame
        // is a complete JPEG that browsers and sharp can decode.
        ["-c:v", "copy", "-bsf:v", "mjpeg2jpeg"]
      : ["-c:v", "mjpeg", "-q:v", "5", "-pix_fmt", "yuvj422p"];
  return {
    command: "ffmpeg",
    args: [
      "-hide_banner", "-nostdin", "-loglevel", "error",
      "-f", "v4l2",
      "-input_format", s.format === "mjpeg" ? "mjpeg" : "yuyv422",
      "-video_size", `${s.width}x${s.height}`,
      "-framerate", String(s.fps),
      "-i", device,
      ...output,
      "-f", "mjpeg", "-",
    ],
  };
}
