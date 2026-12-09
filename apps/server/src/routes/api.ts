import type { FastifyPluginAsync } from "fastify";
import type {
  ApiError,
  DeleteSnapshotsRequest,
  DeleteSnapshotsResponse,
  HealthResponse,
  SensorReadings,
  Settings,
  SettingsResponse,
  SnapshotList,
} from "@homeserver/shared";
import type { Camera } from "@homeserver/camera";
import { INTERVAL_LIMITS, validateInterval, type SettingsStore } from "../settings.js";
import { deleteSnapshot, isSnapshotName, listSnapshots, saveSnapshot } from "../snapshots.js";
import type { SnapshotStorage } from "../storage.js";
import type { Thumbnails } from "../thumbnails.js";
import type { Timelapse } from "../timelapse.js";

export interface ApiOptions {
  /** Null when the camera is turned off (CAMERA_ENABLED=false), and the timelapse with it. */
  camera: Camera | null;
  timelapse: Timelapse | null;
  settings: SettingsStore;
  thumbnails: Thumbnails;
  storage: SnapshotStorage;
  snapshotDir: string;
  /** The Pi capture service, which owns the sensors. */
  infraUrl: string;
}

const MAX_BULK_DELETE = 500;
export const CAMERA_OFF = "The camera is turned off on this server (CAMERA_ENABLED=false)";

export const apiRoutes: FastifyPluginAsync<ApiOptions> = async (app, { camera, timelapse, settings, thumbnails, storage, snapshotDir, infraUrl }) => {
  app.get("/health", async (): Promise<HealthResponse> => ({
    status: "ok",
    timestamp: new Date().toISOString(),
    uptimeSeconds: Math.round(process.uptime()),
    camera: camera?.status() ?? null,
  }));

  // --- Settings ---

  const settingsResponse = (): SettingsResponse => ({
    settings: settings.get(),
    timelapse: timelapse?.status() ?? null,
    limits: INTERVAL_LIMITS,
    storage: storage.status(),
  });

  app.get("/settings", async () => {
    await storage.refreshFree();
    return settingsResponse();
  });

  app.patch<{ Body: Partial<Settings> }>(
    "/settings",
    {
      schema: {
        body: {
          type: "object",
          additionalProperties: false,
          minProperties: 1,
          properties: { timelapseIntervalSeconds: { type: "integer" } },
        },
      },
    },
    async (req, reply) => {
      const { timelapseIntervalSeconds } = req.body;
      if (timelapseIntervalSeconds !== undefined) {
        const error = validateInterval(timelapseIntervalSeconds);
        if (error) return reply.code(400).send({ error } satisfies ApiError);
      }
      await settings.update(req.body);
      return settingsResponse();
    },
  );

  // --- Sensors: read on the Pi, passed through as-is ---

  app.get<{ Params: { id?: string } }>("/sensors/:id?", async (req, reply) => {
    const path = req.params.id ? `/sensors/${encodeURIComponent(req.params.id)}` : "/sensors";
    try {
      const res = await fetch(`${infraUrl}${path}`, { signal: AbortSignal.timeout(5_000) });
      return reply.code(res.status).send((await res.json()) as SensorReadings | ApiError);
    } catch (err) {
      return reply.code(502).send({ error: `can't reach the Pi: ${(err as Error).message}` } satisfies ApiError);
    }
  });

  // --- Snapshots ---

  app.get<{ Querystring: { limit?: string; before?: string } }>(
    "/snapshots",
    async (req): Promise<SnapshotList> => {
      const limit = Math.min(Math.max(Number(req.query.limit) || 24, 1), 200);
      return listSnapshots(snapshotDir, limit, req.query.before);
    },
  );

  app.get<{ Params: { name: string } }>("/snapshots/:name/thumb", async (req, reply) => {
    const thumb = await thumbnails.get(req.params.name);
    if (!thumb) return reply.code(404).send({ error: "snapshot not found" } satisfies ApiError);
    return reply.header("Cache-Control", "private, max-age=86400, immutable").type("image/jpeg").send(thumb);
  });

  /** Save the current frame as a snapshot. */
  app.post("/snapshots", async (_req, reply) => {
    if (!camera) return reply.code(503).send({ error: CAMERA_OFF } satisfies ApiError);
    const full = await storage.checkSpace();
    if (full) return reply.code(507).send({ error: `Not saved: ${full}` } satisfies ApiError);
    const frame = await camera.snapshot(3_000);
    if (!frame) {
      return reply.code(503).send({ error: "camera has no frame right now" } satisfies ApiError);
    }
    const snapshot = await saveSnapshot(frame, snapshotDir, "manual");
    storage.noteSaved(frame.length);
    return reply.code(201).send(snapshot);
  });

  app.delete<{ Params: { name: string } }>("/snapshots/:name", async (req, reply) => {
    const { name } = req.params;
    if (!isSnapshotName(name)) return reply.code(400).send({ error: "invalid snapshot name" } satisfies ApiError);
    if (!(await deleteSnapshot(snapshotDir, name))) {
      return reply.code(404).send({ error: `snapshot '${name}' not found` } satisfies ApiError);
    }
    await thumbnails.remove(name);
    storage.rescanSoon();
    req.log.info(`snapshots: deleted ${name}`);
    return reply.code(204).send();
  });

  /** Delete several snapshots at once. */
  app.post<{ Body: DeleteSnapshotsRequest }>(
    "/snapshots/delete",
    {
      schema: {
        body: {
          type: "object",
          additionalProperties: false,
          required: ["names"],
          properties: {
            names: { type: "array", minItems: 1, maxItems: MAX_BULK_DELETE, items: { type: "string" } },
          },
        },
      },
    },
    async (req, reply) => {
      const names = [...new Set(req.body.names)];
      const invalid = names.filter((n) => !isSnapshotName(n));
      if (invalid.length) {
        return reply.code(400).send({ error: `invalid snapshot names: ${invalid.join(", ")}` } satisfies ApiError);
      }
      const result: DeleteSnapshotsResponse = { deleted: [], missing: [] };
      for (const name of names) {
        (await deleteSnapshot(snapshotDir, name) ? result.deleted : result.missing).push(name);
        await thumbnails.remove(name);
      }
      storage.rescanSoon();
      req.log.info(`snapshots: deleted ${result.deleted.length} (${result.missing.length} already gone)`);
      return result;
    },
  );
};
