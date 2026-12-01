// MJPEG helpers shared by the Pi capture service (apps/infra) and the main server (apps/server).
import type { ServerResponse } from "node:http";

const JPEG_SOI = Buffer.from([0xff, 0xd8]);
const JPEG_EOI = Buffer.from([0xff, 0xd9]);
/** If this much data arrives without a complete frame, the stream is corrupt: drop it. */
export const MAX_FRAME_BYTES = 8 * 1024 * 1024;

/**
 * Splits a byte stream into JPEG frames. Works on raw MJPEG (rpicam-vid's stdout) and on a
 * multipart/x-mixed-replace HTTP body alike, since the part headers between frames are skipped.
 * The returned function takes chunks as they arrive and calls `onFrame` with each complete frame.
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
        if (buf.length > MAX_FRAME_BYTES) {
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

const BOUNDARY = "frame";
const CRLF = Buffer.from("\r\n");

function part(frame: Buffer): Buffer {
  const header = Buffer.from(`--${BOUNDARY}\r\nContent-Type: image/jpeg\r\nContent-Length: ${frame.length}\r\n\r\n`);
  return Buffer.concat([header, frame, CRLF]);
}

/**
 * Serve a live MJPEG stream on `res` (usable as an <img> src).
 * `subscribe` registers a frame callback and returns a function that unregisters it.
 *
 * When the client can't keep up (slow link, ngrok), frames are skipped instead of buffered:
 * the viewer gets a lower frame rate, never growing lag or memory.
 */
export function writeMjpegStream(
  res: ServerResponse,
  first: Buffer | undefined,
  subscribe: (send: (frame: Buffer) => void) => () => void,
): void {
  res.writeHead(200, {
    "Content-Type": `multipart/x-mixed-replace; boundary=${BOUNDARY}`,
    "Cache-Control": "no-store, no-cache, must-revalidate",
    Pragma: "no-cache",
    Connection: "close",
    // Ask proxies not to buffer the stream.
    "X-Accel-Buffering": "no",
  });

  let draining = false;
  const send = (frame: Buffer) => {
    if (draining) return;
    if (!res.write(part(frame))) {
      draining = true;
      res.once("drain", () => (draining = false));
    }
  };

  // Send the headers now, even if no frame is ready, so the client knows it's connected.
  res.flushHeaders();
  if (first) send(first);
  const unsubscribe = subscribe(send);
  res.on("close", unsubscribe);
}
