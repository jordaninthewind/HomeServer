import { readFile } from "node:fs/promises";
import path from "node:path";
import type { FastifyPluginAsync } from "fastify";
import type { AddReferenceRequest, ApiError, UpdateDetectorRequest } from "@homeserver/shared";
import type { RemoteCamera } from "../camera.js";
import {
  cleanLabel,
  DetectorError,
  isReferenceId,
  LABEL_MAX_LENGTH,
  validateRegion,
  validateThreshold,
  type SpotDetector,
} from "../detector.js";
import { isSnapshotName } from "../snapshots.js";

export interface DetectorRouteOptions {
  camera: RemoteCamera;
  detector: SpotDetector;
  snapshotDir: string;
}

const regionSchema = {
  type: "object",
  additionalProperties: false,
  required: ["x", "y", "width", "height"],
  properties: { x: { type: "number" }, y: { type: "number" }, width: { type: "number" }, height: { type: "number" } },
} as const;

const labelSchema = { type: "string", minLength: 1, maxLength: LABEL_MAX_LENGTH * 2 } as const;

export const detectorRoutes: FastifyPluginAsync<DetectorRouteOptions> = async (
  app,
  { camera, detector, snapshotDir },
) => {
  app.setErrorHandler((err, _req, reply) => {
    if (err instanceof DetectorError) return reply.code(400).send({ error: err.message } satisfies ApiError);
    throw err; // fall through to Fastify's default handling
  });

  app.get("/", async () => detector.response());

  /** The current frame as a still, for drawing the region on. */
  app.get("/frame.jpg", async (_req, reply) => {
    const frame = camera.latestFrame;
    if (!frame) return reply.code(503).send({ error: "camera has no frame right now" } satisfies ApiError);
    return reply.header("Cache-Control", "no-store").type("image/jpeg").send(frame);
  });

  app.patch<{ Body: UpdateDetectorRequest }>(
    "/",
    {
      schema: {
        body: {
          type: "object",
          additionalProperties: false,
          minProperties: 1,
          properties: { region: regionSchema, threshold: { type: "number" } },
        },
      },
    },
    async (req, reply) => {
      const { region, threshold } = req.body;
      const error = (region && validateRegion(region)) || (threshold !== undefined && validateThreshold(threshold));
      if (error) return reply.code(400).send({ error } satisfies ApiError);
      if (region) await detector.setRegion(region);
      if (threshold !== undefined) await detector.setThreshold(threshold);
      return detector.response();
    },
  );

  /** Save the live frame (or a saved snapshot) as a reference for `label`. */
  app.post<{ Body: AddReferenceRequest }>(
    "/references",
    {
      schema: {
        body: {
          type: "object",
          additionalProperties: false,
          required: ["label"],
          properties: { label: labelSchema, snapshot: { type: "string" } },
        },
      },
    },
    async (req, reply) => {
      const label = cleanLabel(req.body.label);
      if (!label) {
        return reply.code(400).send({ error: `label must be 1 to ${LABEL_MAX_LENGTH} characters` } satisfies ApiError);
      }

      let frame: Buffer | null | undefined;
      const { snapshot } = req.body;
      if (snapshot !== undefined) {
        if (!isSnapshotName(snapshot)) return reply.code(400).send({ error: "invalid snapshot name" } satisfies ApiError);
        try {
          frame = await readFile(path.join(snapshotDir, snapshot));
        } catch {
          return reply.code(404).send({ error: `snapshot '${snapshot}' not found` } satisfies ApiError);
        }
      } else {
        frame = await camera.snapshot(3_000);
        if (!frame) return reply.code(503).send({ error: "camera has no frame right now" } satisfies ApiError);
      }

      return reply.code(201).send(await detector.addReference(label, frame));
    },
  );

  app.get<{ Params: { file: string } }>("/references/:file", async (req, reply) => {
    const id = req.params.file.replace(/\.jpg$/, "");
    const file = isReferenceId(id) ? detector.referenceFile(id) : null;
    if (!file) return reply.code(404).send({ error: "reference not found" } satisfies ApiError);
    // A reference's frame never changes; a new one gets a new id.
    return reply
      .header("Cache-Control", "private, max-age=31536000, immutable")
      .type("image/jpeg")
      .send(await readFile(file));
  });

  app.patch<{ Params: { id: string }; Body: { label: string } }>(
    "/references/:id",
    {
      schema: {
        body: { type: "object", additionalProperties: false, required: ["label"], properties: { label: labelSchema } },
      },
    },
    async (req, reply) => {
      const label = cleanLabel(req.body.label);
      if (!label) {
        return reply.code(400).send({ error: `label must be 1 to ${LABEL_MAX_LENGTH} characters` } satisfies ApiError);
      }
      const ref = isReferenceId(req.params.id) ? await detector.renameReference(req.params.id, label) : null;
      if (!ref) return reply.code(404).send({ error: "reference not found" } satisfies ApiError);
      return ref;
    },
  );

  app.delete<{ Params: { id: string } }>("/references/:id", async (req, reply) => {
    const deleted = isReferenceId(req.params.id) && (await detector.deleteReference(req.params.id));
    if (!deleted) return reply.code(404).send({ error: "reference not found" } satisfies ApiError);
    return reply.code(204).send();
  });
};
