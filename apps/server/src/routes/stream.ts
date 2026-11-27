import type { FastifyPluginAsync } from "fastify";
import type { Camera } from "../camera.js";

const BOUNDARY = "frame";
const CRLF = Buffer.from("\r\n");

function part(frame: Buffer): Buffer {
  const header = Buffer.from(
    `--${BOUNDARY}\r\nContent-Type: image/jpeg\r\nContent-Length: ${frame.length}\r\n\r\n`,
  );
  return Buffer.concat([header, frame, CRLF]);
}

export const streamRoutes: FastifyPluginAsync<{ camera: Camera }> = async (app, { camera }) => {
  /** Live MJPEG stream. Use it as an <img> src. */
  app.get("/video", (req, reply) => {
    reply.hijack();
    const res = reply.raw;
    res.writeHead(200, {
      "Content-Type": `multipart/x-mixed-replace; boundary=${BOUNDARY}`,
      "Cache-Control": "no-store, no-cache, must-revalidate",
      Pragma: "no-cache",
      Connection: "close",
      // Ask proxies not to buffer the stream.
      "X-Accel-Buffering": "no",
    });

    // When the client can't keep up (slow connection, ngrok), skip frames instead of
    // buffering them in memory: the viewer gets a lower frame rate, never growing lag.
    let draining = false;
    const send = (frame: Buffer) => {
      if (draining) return;
      if (!res.write(part(frame))) {
        draining = true;
        res.once("drain", () => (draining = false));
      }
    };

    if (camera.latestFrame) send(camera.latestFrame);
    camera.on("frame", send);
    res.on("close", () => {
      camera.off("frame", send);
      req.log.debug("stream: client disconnected");
    });
  });
};
