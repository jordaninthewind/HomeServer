// The Raspberry Pi side of HomeServer: owns the camera and sensors and serves them to the main
// server over Tailscale. Everything else (detector, timelapse, photos, UI) runs in apps/server.
import { createServer, type IncomingMessage, type ServerResponse } from "node:http";
import { writeMjpegStream } from "@homeserver/mjpeg";
import { Camera } from "./camera.js";
import { config } from "./config.js";
import { createLogger } from "./log.js";
import { closeSensors, getSensor, initSensors, readAll, readSensor } from "./sensors/index.js";
import { resolveHost } from "./tailscale.js";

const log = createLogger(config.logLevel);
const camera = new Camera({ ...config.camera, log });
camera.start();
initSensors();

function json(res: ServerResponse, status: number, body: unknown): void {
  res.writeHead(status, { "Content-Type": "application/json", "Cache-Control": "no-store" });
  res.end(JSON.stringify(body));
}

async function handle(req: IncomingMessage, res: ServerResponse): Promise<void> {
  const { pathname } = new URL(req.url ?? "/", "http://infra");
  if (req.method !== "GET") return json(res, 405, { error: "method not allowed" });

  // Live MJPEG stream. The server holds this open only while someone is watching.
  if (pathname === "/stream") {
    log.debug(`stream: ${req.socket.remoteAddress} connected`);
    res.on("close", () => log.debug(`stream: ${req.socket.remoteAddress} disconnected`));
    // Only open with a live frame: the server counts every frame it receives as new.
    return writeMjpegStream(res, camera.status().live ? camera.latestFrame : undefined, (send) => {
      camera.on("frame", send);
      return () => camera.off("frame", send);
    });
  }

  // The newest frame. 503 while the camera is down, so a stale frame is never mistaken for live.
  if (pathname === "/frame.jpg") {
    const frame = await camera.snapshot(2_000);
    if (!frame) return json(res, 503, { error: "camera has no frame right now" });
    res.writeHead(200, { "Content-Type": "image/jpeg", "Content-Length": frame.length, "Cache-Control": "no-store" });
    return void res.end(frame);
  }

  if (pathname === "/status") return json(res, 200, { uptimeSeconds: Math.round(process.uptime()), camera: camera.status() });

  if (pathname === "/sensors") return json(res, 200, await readAll());
  const sensor = /^\/sensors\/([\w-]+)$/.exec(pathname)?.[1];
  if (sensor) {
    if (!getSensor(sensor)) return json(res, 404, { error: `sensor '${sensor}' not found` });
    return json(res, 200, { [sensor]: await readSensor(sensor) });
  }

  json(res, 404, { error: "not found" });
}

const server = createServer((req, res) => {
  handle(req, res).catch((err: Error) => {
    log.error(`${req.method} ${req.url}: ${err.stack ?? err.message}`);
    if (!res.headersSent) json(res, 500, { error: "internal error" });
    else res.destroy();
  });
});

let shuttingDown = false;
async function shutdown(signal: string) {
  if (shuttingDown) return;
  shuttingDown = true;
  log.info(`${signal} received, shutting down`);
  camera.stop();
  await closeSensors();
  server.closeAllConnections(); // live streams never finish on their own
  server.close(() => process.exit(0));
}
process.on("SIGINT", () => void shutdown("SIGINT"));
process.on("SIGTERM", () => void shutdown("SIGTERM"));

const host = await resolveHost(config.host, log);
server.listen(config.port, host, () => log.info(`infra: serving the camera at http://${host}:${config.port}`));
