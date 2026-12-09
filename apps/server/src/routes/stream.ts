import type { FastifyPluginAsync } from "fastify";
import { writeMjpegStream } from "@homeserver/mjpeg";
import type { Camera } from "@homeserver/camera";

export const streamRoutes: FastifyPluginAsync<{ camera: Camera }> = async (app, { camera }) => {
  /** Live MJPEG stream from the camera (relayed, for a remote one). Use it as an <img> src. */
  app.get("/video", (req, reply) => {
    reply.hijack();
    reply.raw.on("close", () => req.log.debug("stream: client disconnected"));
    writeMjpegStream(reply.raw, camera.status().live ? camera.latestFrame : undefined, (send) => camera.watch(send));
  });
};
