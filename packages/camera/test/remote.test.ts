import assert from "node:assert/strict";
import { createServer, type ServerResponse } from "node:http";
import type { AddressInfo } from "node:net";
import { test, type TestContext } from "node:test";
import { writeMjpegStream } from "@homeserver/mjpeg";
import { RemoteCamera } from "../src/remote.js";
import { log, until } from "./helpers.js";

const JPEG = Buffer.from([0xff, 0xd8, 1, 2, 0xff, 0xd9]);

/** A stand-in for the Pi. Its stream sends nothing unless `onStream` does. */
async function fakePi(t: TestContext, onStream: (res: ServerResponse) => void, streamStallMs: number) {
  const seen = { streams: 0, openStreams: 0, frames: 0 };
  const server = createServer((req, res) => {
    if (req.url === "/stream") {
      seen.streams++;
      seen.openStreams++;
      res.on("close", () => seen.openStreams--);
      onStream(res);
    } else if (req.url === "/frame.jpg") {
      seen.frames++;
      res.end(JPEG);
    } else {
      res.end(JSON.stringify({ camera: { live: true } }));
    }
  });
  await new Promise<void>((r) => server.listen(0, "127.0.0.1", r));
  const camera = new RemoteCamera({
    url: `http://127.0.0.1:${(server.address() as AddressInfo).port}`,
    log,
    streamStallMs,
  });
  t.after(() => {
    camera.stop();
    server.closeAllConnections();
    server.close();
  });
  camera.start();
  return { camera, seen };
}

test("a silent stream is reconnected", async (t) => {
  const { camera, seen } = await fakePi(t, (res) => res.flushHeaders(), 200);
  camera.watch(() => {});
  await until(() => seen.streams >= 2, "a second stream connection");
});

test("frames are polled while the stream is silent", async (t) => {
  const { camera, seen } = await fakePi(t, (res) => res.flushHeaders(), 60_000);
  await until(() => seen.frames >= 1, "the first frame");
  camera.watch(() => {});
  const before = seen.frames;
  await until(() => seen.frames > before + 1, "polling to resume");
  assert.equal(camera.status().live, true);
});

test("a flowing stream isn't reconnected or polled alongside", async (t) => {
  const { camera, seen } = await fakePi(t, (res) => {
    writeMjpegStream(res, JPEG, (send) => {
      const timer = setInterval(() => send(JPEG), 50);
      return () => clearInterval(timer);
    });
  }, 500);
  camera.watch(() => {});
  await until(() => camera.status().live, "frames");
  await new Promise((r) => setTimeout(r, 300));
  const before = seen.frames;
  await new Promise((r) => setTimeout(r, 2_500));
  assert.equal(seen.streams, 1);
  assert.equal(seen.frames, before);
});

test("the stream closes with the last viewer and stays closed", async (t) => {
  const { camera, seen } = await fakePi(t, (res) => res.flushHeaders(), 200);
  const unwatch = camera.watch(() => {});
  await until(() => seen.openStreams === 1, "the stream to open");
  unwatch();
  await until(() => seen.openStreams === 0, "the stream to close");
  const before = seen.streams;
  await new Promise((r) => setTimeout(r, 2_600));
  assert.equal(seen.streams, before);
});
