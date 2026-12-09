import assert from "node:assert/strict";
import { mkdtemp, readFile, rm, stat, writeFile } from "node:fs/promises";
import { tmpdir } from "node:os";
import path from "node:path";
import { test } from "node:test";
import Fastify from "fastify";
import type { PushSubscriptionData } from "@homeserver/shared";
import { deviceId, generateVapidKeys, PushService, validateSubscription, type Sender } from "../src/push.js";
import { pushRoutes } from "../src/routes/push.js";
import { log } from "./helpers.js";

const sub = (n: number, host = "fcm.googleapis.com"): PushSubscriptionData => ({
  endpoint: `https://${host}/fcm/send/device-${n}`,
  keys: { p256dh: "BNcRdreALRFXTkOOUHK1EtK2wtaz5Ry4YfYCA_0QTpQtUbVlUls0VJXg7A8u-Ts1XbjhazAkj7I99e8QcYP7DkM", auth: "tBHItJI5svbpez7KI4CCXg" },
});

async function setup(t: { after: (fn: () => Promise<void>) => void }, sender?: Sender) {
  const dir = await mkdtemp(path.join(tmpdir(), "push-"));
  t.after(() => rm(dir, { recursive: true, force: true }));
  const sent: { endpoint: string; payload: string; topic?: string }[] = [];
  const make = () =>
    new PushService({
      dir,
      subject: "mailto:test@example.com",
      log,
      sender: sender ?? (async (s, payload, options) => void sent.push({ endpoint: s.endpoint, payload, topic: options.topic })),
    });
  const push = make();
  await push.init();
  return { dir, push, sent, make };
}

test("only real push services are accepted", () => {
  assert.equal(validateSubscription(sub(1)), null);
  assert.equal(validateSubscription(sub(1, "web.push.apple.com")), null);
  assert.equal(validateSubscription(sub(1, "updates.push.services.mozilla.com")), null);
  assert.match(validateSubscription(sub(1, "homepi"))!, /not a known push service/);
  assert.match(validateSubscription(sub(1, "evil-push.apple.com.example.net"))!, /not a known push service/);
  assert.match(validateSubscription({ ...sub(1), endpoint: "http://fcm.googleapis.com/x" })!, /not a known/);
});

test("keys are made once, kept private, and reused", async (t) => {
  const { dir, push, make } = await setup(t);
  const file = path.join(dir, "vapid.json");
  assert.equal((await stat(file)).mode & 0o777, 0o600);
  assert.equal(make().publicKey, push.publicKey);
  await writeFile(file, "{ not json");
  assert.throws(make, /can't read .*vapid\.json/, "a broken key file must not be silently replaced");
});

test("devices are saved, sent what they asked for, and kept across restarts", async (t) => {
  const { push, sent, make } = await setup(t);
  const a = await push.save(sub(1), ["spot", "offline"]);
  await push.save(sub(2), ["unknown"]);
  assert.equal(a.id, deviceId(sub(1).endpoint));
  assert.deepEqual(a.events, ["spot", "offline"]);

  const message = { title: "Parking spot: Our car", body: "Was Empty for 5 min.", tag: "parking", url: "/#parking" };
  await push.notify(message, ["spot"]);
  assert.deepEqual(sent.map((s) => s.endpoint), [sub(1).endpoint]);
  assert.deepEqual(JSON.parse(sent[0]!.payload), message);
  assert.equal(sent[0]!.topic, "parking");

  await push.save(sub(1), ["unknown"]); // change preferences
  const restarted = make();
  assert.deepEqual(restarted.get(a.id)!.events, ["unknown"]);
  assert.equal(restarted.get(a.id)!.createdAt, a.createdAt);
  assert.equal(await restarted.remove(a.id), true);
  assert.equal(make().get(a.id), null);
});

test("a device the browser dropped is removed", async (t) => {
  const gone = Object.assign(new Error("Received unexpected response code"), { statusCode: 410 });
  const { push, dir } = await setup(t, async (s) => {
    if (s.endpoint.endsWith("device-1")) throw gone;
  });
  await push.save(sub(1), ["spot"]);
  await push.save(sub(2), ["spot"]);
  await push.notify({ title: "x", body: "y", tag: "parking", url: "/" }, ["spot"]); // doesn't throw
  assert.equal(push.get(deviceId(sub(1).endpoint)), null);
  assert.ok(push.get(deviceId(sub(2).endpoint)));
  const saved = JSON.parse(await readFile(path.join(dir, "devices.json"), "utf8")) as unknown[];
  assert.equal(saved.length, 1);
});

test("routes: subscribe, read, test, unsubscribe", async (t) => {
  const { push, sent } = await setup(t);
  const app = Fastify();
  await app.register(pushRoutes, { prefix: "/api/push", push });
  t.after(() => app.close());
  const id = deviceId(sub(1).endpoint);

  assert.equal((await app.inject({ url: "/api/push" })).json().publicKey, push.publicKey);
  assert.equal((await app.inject({ url: `/api/push/devices/${id}` })).statusCode, 404);

  const bad = await app.inject({ method: "PUT", url: `/api/push/devices/${id}`, payload: { subscription: sub(1, "10.0.0.5"), events: ["spot"] } });
  assert.equal(bad.statusCode, 400);
  const mismatch = await app.inject({ method: "PUT", url: `/api/push/devices/${id}`, payload: { subscription: sub(2), events: [] } });
  assert.equal(mismatch.statusCode, 400);
  const badEvent = await app.inject({ method: "PUT", url: `/api/push/devices/${id}`, payload: { subscription: sub(1), events: ["everything"] } });
  assert.equal(badEvent.statusCode, 400);

  const put = await app.inject({ method: "PUT", url: `/api/push/devices/${id}`, payload: { subscription: sub(1), events: ["offline", "spot"] } });
  assert.equal(put.statusCode, 200);
  assert.deepEqual(put.json().events, ["spot", "offline"]);
  assert.deepEqual((await app.inject({ url: `/api/push/devices/${id}` })).json().events, ["spot", "offline"]);

  assert.equal((await app.inject({ method: "POST", url: `/api/push/devices/${id}/test` })).statusCode, 204);
  assert.equal(JSON.parse(sent[0]!.payload).body, "Notifications are working.");

  assert.equal((await app.inject({ method: "DELETE", url: `/api/push/devices/${id}` })).statusCode, 204);
  assert.equal((await app.inject({ method: "POST", url: `/api/push/devices/${id}/test` })).statusCode, 404);
});

test("VAPID keys are a P-256 pair in the form browsers expect", () => {
  for (let i = 0; i < 20; i++) {
    const { publicKey, privateKey } = generateVapidKeys();
    const pub = Buffer.from(publicKey, "base64url");
    assert.equal(pub.length, 65);
    assert.equal(pub[0], 0x04, "uncompressed point");
    assert.equal(Buffer.from(privateKey, "base64url").length, 32);
    assert.doesNotMatch(publicKey + privateKey, /[+/=]/, "URL-safe base64 without padding");
  }
});

// TODO(push): replace with tests of the real sender once it's built.
test("until sending is built, devices are kept and nothing is sent", async (t) => {
  const dir = await mkdtemp(path.join(tmpdir(), "push-"));
  t.after(() => rm(dir, { recursive: true, force: true }));
  const push = new PushService({ dir, subject: "mailto:test@example.com", log });
  await push.init();
  assert.equal(push.canSend, false);
  const device = await push.save(sub(1), ["spot"]);
  await push.notify({ title: "x", body: "y", tag: "parking", url: "/" }, ["spot"]); // doesn't throw
  assert.ok(push.get(device.id), "not removed as if it had unsubscribed");

  const app = Fastify();
  await app.register(pushRoutes, { prefix: "/api/push", push });
  t.after(() => app.close());
  const res = await app.inject({ method: "POST", url: `/api/push/devices/${device.id}/test` });
  assert.equal(res.statusCode, 501);
  assert.match(res.json().error, /isn't built yet/);
});
