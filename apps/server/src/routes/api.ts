import type { FastifyPluginAsync } from "fastify";
import type { ApiError, HealthResponse, SnapshotList, SensorReadings } from "@homeserver/shared";
import type { Camera } from "../camera.js";
import { getSensor, readAll, readSensor } from "../sensors/index.js";
import { listSnapshots, saveSnapshot } from "../snapshots.js";

export interface ApiOptions {
  camera: Camera;
  snapshotDir: string;
}

export const apiRoutes: FastifyPluginAsync<ApiOptions> = async (app, { camera, snapshotDir }) => {
  app.get("/health", async (): Promise<HealthResponse> => ({
    status: "ok",
    timestamp: new Date().toISOString(),
    uptimeSeconds: Math.round(process.uptime()),
    camera: camera.status(),
  }));

  app.get("/sensors", async (): Promise<SensorReadings> => readAll());

  app.get<{ Params: { id: string } }>("/sensors/:id", async (req, reply) => {
    const { id } = req.params;
    if (!getSensor(id)) {
      return reply.code(404).send({ error: `sensor '${id}' not found` } satisfies ApiError);
    }
    return { [id]: await readSensor(id) };
  });

  app.get<{ Querystring: { limit?: string; before?: string } }>(
    "/snapshots",
    async (req): Promise<SnapshotList> => {
      const limit = Math.min(Math.max(Number(req.query.limit) || 24, 1), 200);
      return { snapshots: await listSnapshots(snapshotDir, limit, req.query.before) };
    },
  );

  /** Save the current frame as a snapshot. */
  app.post("/snapshots", async (_req, reply) => {
    const frame = await camera.snapshot(3_000);
    if (!frame) {
      return reply.code(503).send({ error: "camera has no frame right now" } satisfies ApiError);
    }
    return reply.code(201).send(await saveSnapshot(frame, snapshotDir, "manual"));
  });
};
