import type { FastifyPluginAsync } from "fastify";
import { writeMjpegStream } from "@homeserver/mjpeg";
import type { RemoteCamera } from "../camera.js";

export const streamRoutes: FastifyPluginAsync<{ camera: RemoteCamera }> = async (app, { camera }) => {
  /** Live MJPEG stream, relayed from the Pi. Use it as an <img> src. */
  app.get("/video", (req, reply) => {
    reply.hijack();
    reply.raw.on("close", () => req.log.debug("stream: client disconnected"));
    writeMjpegStream(reply.raw, camera.status().live ? camera.latestFrame : undefined, (send) => camera.watch(send));
  });
};
