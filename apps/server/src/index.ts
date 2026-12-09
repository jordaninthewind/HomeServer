import Fastify from "fastify";
import fastifyStatic from "@fastify/static";
import { existsSync, mkdirSync } from "node:fs";
import path from "node:path";
import { ParkingAlerts } from "./alerts.js";
import type { Camera } from "@homeserver/camera";
import { config } from "./config.js";
import { SpotDetector } from "./detector.js";
import { apiRoutes } from "./routes/api.js";
import { PushService } from "./push.js";
import { detectorRoutes } from "./routes/detector.js";
import { pushRoutes } from "./routes/push.js";
import { streamRoutes } from "./routes/stream.js";
import { SettingsStore } from "./settings.js";
import { SnapshotStorage } from "./storage.js";
import { Thumbnails } from "./thumbnails.js";
import { Timelapse } from "./timelapse.js";

const app = Fastify({
  logger: config.production
    ? { level: config.logLevel }
    : { level: config.logLevel, transport: { target: "pino-pretty", options: { ignore: "pid,hostname" } } },
  // Live streams never go idle; without this, shutdown would wait on them forever.
  forceCloseConnections: true,
  // The UI polls /api/health every few seconds; logging each request would flood the log.
  disableRequestLogging: config.production,
});

// The camera: one plugged into this machine (CAMERA_SOURCE=usb or rpicam), or one on a Pi served by
// apps/infra and reached over Tailscale (remote, the default). With CAMERA_ENABLED=false the camera
// package isn't even loaded, and everything that needs a camera is left out.
let camera: Camera | null = null;
if (config.cameraEnabled) {
  const { createCamera, readCameraSettings } = await import("@homeserver/camera");
  camera = createCamera(readCameraSettings(process.env, { defaultSource: "remote" }), app.log);
  app.log.info(`camera: source ${camera.source}`);
  camera.start();
} else {
  app.log.info("camera: turned off (CAMERA_ENABLED=false); live view, timelapse and parking are unavailable");
}

// .env provides the defaults; anything changed from the UI is saved and wins.
const settings = new SettingsStore(
  config.settingsFile,
  { timelapseIntervalSeconds: config.timelapseIntervalSeconds },
  app.log,
);
mkdirSync(config.snapshotDir, { recursive: true });
const thumbnails = new Thumbnails({ snapshotDir: config.snapshotDir, dir: config.thumbnailDir, log: app.log });
thumbnails.start();
const storage = new SnapshotStorage({
  dir: config.snapshotDir,
  retentionDays: config.snapshotRetentionDays,
  maxBytes: config.snapshotMaxBytes,
  minFreeBytes: config.snapshotMinFreeBytes,
  log: app.log,
  onPruned: () => void thumbnails.sweep(),
});
storage.start();

let timelapse: Timelapse | null = null;
if (camera) {
  const t = new Timelapse({
    camera,
    dir: config.snapshotDir,
    intervalSeconds: settings.get().timelapseIntervalSeconds,
    storage,
    log: app.log,
  });
  t.start();
  settings.on("change", (s) => t.setInterval(s.timelapseIntervalSeconds));
  timelapse = t;
}

// Parking notifications, by Web Push to each browser that turns them on.
const push = new PushService({ dir: config.pushDir, subject: config.pushSubject, log: app.log });
await push.init();

let detector: SpotDetector | null = null;
let alerts: ParkingAlerts | null = null;
if (camera) {
  const d = new SpotDetector({ camera, dir: config.detectorDir, log: app.log });
  const { status: restored, history } = d.response();
  const lastSeen = history.find((c) => c.kind === "match" || c.kind === "unknown");
  const a = new ParkingAlerts({
    initial: restored,
    lastSeen: lastSeen && { kind: lastSeen.kind, label: lastSeen.label, since: lastSeen.at },
    send: ({ message, events }) => void push.notify(message, events),
  });
  d.on("change", (state, cause) => a.update(state, cause));
  d.start();
  detector = d;
  alerts = a;
}

await app.register(apiRoutes, { prefix: "/api", camera, timelapse, settings, thumbnails, storage, snapshotDir: config.snapshotDir, infraUrl: config.infraUrl });
await app.register(pushRoutes, { prefix: "/api/push", push });
if (camera && detector) {
  await app.register(detectorRoutes, { prefix: "/api/detector", camera, detector, snapshotDir: config.snapshotDir });
  await app.register(streamRoutes, { prefix: "/stream", camera });
}

// Saved snapshots, at /snapshots/<name>.jpg
await app.register(fastifyStatic, {
  root: config.snapshotDir,
  prefix: "/snapshots/",
  decorateReply: false,
  index: false,
  maxAge: "1d", // filenames are unique, so content never changes
});

// The built web UI, with index.html as the fallback for client-side routes.
const webIndex = path.join(config.webDist, "index.html");
if (existsSync(webIndex)) {
  await app.register(fastifyStatic, {
    root: config.webDist,
    wildcard: false,
    setHeaders(res, file) {
      // Vite fingerprints everything under assets/, so it can be cached for good.
      const immutable = file.includes(`${path.sep}assets${path.sep}`);
      res.header("Cache-Control", immutable ? "public, max-age=31536000, immutable" : "no-cache");
    },
  });
  app.setNotFoundHandler((req, reply) => {
    // A missing /assets/ file (e.g. after a rebuild without a restart) must 404, not get the page instead.
    const noFallback = ["/api/", "/stream/", "/snapshots/", "/assets/"].some((p) => req.url.startsWith(p));
    if (req.method === "GET" && !noFallback) return reply.sendFile("index.html");
    return reply.code(404).send({ error: "not found" });
  });
} else {
  app.log.warn(
    `web UI not found at ${config.webDist}. Run "pnpm build" to serve it here, or use "pnpm dev" for the Vite dev server.`,
  );
}

let shuttingDown = false;
async function shutdown(signal: string) {
  if (shuttingDown) return;
  shuttingDown = true;
  app.log.info(`${signal} received, shutting down`);
  timelapse?.stop();
  detector?.stop();
  alerts?.stop();
  await detector?.flush();
  thumbnails.stop();
  storage.stop();
  camera?.stop();
  await app.close();
  process.exit(0);
}
process.on("SIGINT", () => void shutdown("SIGINT"));
process.on("SIGTERM", () => void shutdown("SIGTERM"));

await app.listen({ host: config.host, port: config.port });
