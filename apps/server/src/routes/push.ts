import type { FastifyPluginAsync } from "fastify";
import type { ApiError, PushConfig, PushDevice, SaveDeviceRequest } from "@homeserver/shared";
import { deviceId, NOTIFICATION_EVENTS, NotImplementedError, PushError, validateSubscription, type PushService } from "../push.js";

export interface PushRouteOptions {
  push: PushService;
}

const ID_RE = /^[0-9a-f]{64}$/;

/** Devices are named by the SHA-256 of their push endpoint, which only that browser knows. */
export const pushRoutes: FastifyPluginAsync<PushRouteOptions> = async (app, { push }) => {
  app.get("/", async (): Promise<PushConfig> => ({ publicKey: push.publicKey }));

  app.get<{ Params: { id: string } }>("/devices/:id", async (req, reply) => {
    const device = ID_RE.test(req.params.id) ? push.get(req.params.id) : null;
    if (!device) return reply.code(404).send({ error: "this device isn't getting notifications" } satisfies ApiError);
    return device satisfies PushDevice;
  });

  app.put<{ Params: { id: string }; Body: SaveDeviceRequest }>(
    "/devices/:id",
    {
      schema: {
        body: {
          type: "object",
          additionalProperties: false,
          required: ["subscription", "events"],
          properties: {
            subscription: {
              type: "object",
              required: ["endpoint", "keys"],
              properties: {
                endpoint: { type: "string", maxLength: 2048 },
                expirationTime: { type: ["number", "null"] },
                keys: {
                  type: "object",
                  required: ["p256dh", "auth"],
                  properties: { p256dh: { type: "string", maxLength: 256 }, auth: { type: "string", maxLength: 256 } },
                },
              },
            },
            events: { type: "array", maxItems: 10, items: { type: "string", enum: [...NOTIFICATION_EVENTS] } },
          },
        },
      },
    },
    async (req, reply) => {
      const { subscription, events } = req.body;
      const error = validateSubscription(subscription);
      if (error) return reply.code(400).send({ error } satisfies ApiError);
      if (deviceId(subscription.endpoint) !== req.params.id) {
        return reply.code(400).send({ error: "device id doesn't match the subscription" } satisfies ApiError);
      }
      try {
        return (await push.save(subscription, events)) satisfies PushDevice;
      } catch (err) {
        if (err instanceof PushError) return reply.code(409).send({ error: err.message } satisfies ApiError);
        throw err;
      }
    },
  );

  app.delete<{ Params: { id: string } }>("/devices/:id", async (req, reply) => {
    if (ID_RE.test(req.params.id)) await push.remove(req.params.id);
    return reply.code(204).send();
  });

  app.post<{ Params: { id: string } }>("/devices/:id/test", async (req, reply) => {
    try {
      if (!ID_RE.test(req.params.id) || !(await push.test(req.params.id))) {
        return reply.code(404).send({ error: "this device isn't getting notifications" } satisfies ApiError);
      }
    } catch (err) {
      // TODO(push): remove once sending is built.
      if (err instanceof NotImplementedError) {
        return reply.code(501).send({ error: "Sending notifications isn't built yet. This device is saved and will get them once it is." } satisfies ApiError);
      }
      const status = (err as { statusCode?: number }).statusCode;
      const message = status === 404 || status === 410
        ? "the browser has dropped this subscription; turn notifications off and on again"
        : `the push service refused it: ${(err as Error).message}`;
      return reply.code(502).send({ error: message } satisfies ApiError);
    }
    return reply.code(204).send();
  });
};
