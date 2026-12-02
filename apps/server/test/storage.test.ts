import assert from "node:assert/strict";
import { mkdirSync, mkdtempSync, readdirSync, rmSync, utimesSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import path from "node:path";
import { test, type TestContext } from "node:test";
import type { RemoteCamera } from "../src/camera.js";
import { SnapshotStorage, type StorageOptions } from "../src/storage.js";
import { Timelapse } from "../src/timelapse.js";
import { log, until } from "./helpers.js";

const name = (i: number) => `timelapse_202611${String(10 + Math.floor(i / 24)).padStart(2, "0")}T${String(i % 24).padStart(2, "0")}0000000Z.jpg`;

function setup(t: TestContext, files: number, opts: Partial<StorageOptions> = {}) {
  const dir = mkdtempSync(path.join(tmpdir(), "storage-"));
  t.after(() => rmSync(dir, { recursive: true }));
  for (let i = 0; i < files; i++) writeFileSync(path.join(dir, name(i)), Buffer.alloc(1_000));
  writeFileSync(path.join(dir, "notes.txt"), Buffer.alloc(50_000));
  let pruned = 0;
  const storage = new SnapshotStorage({
    dir, retentionDays: 0, maxBytes: 0, minFreeBytes: 0, log, onPruned: () => pruned++, ...opts,
  });
  return { dir, storage, files: () => readdirSync(dir).sort(), pruned: () => pruned };
}

test("counts snapshots only", async (t) => {
  const { storage } = setup(t, 5);
  assert.equal(storage.status().photos, null);
  await storage.maintain();
  const status = storage.status();
  assert.equal(status.photos, 5);
  assert.equal(status.bytes, 5_000);
  assert.ok(status.freeBytes! > 0);
  storage.noteSaved(1_000);
  assert.equal(storage.status().photos, 6);
});

test("the size cap deletes the oldest, by the time in the name", async (t) => {
  const { storage, files, pruned } = setup(t, 30, { maxBytes: 10_500 });
  await storage.maintain();
  assert.deepEqual(files(), [...Array.from({ length: 10 }, (_, i) => name(20 + i)), "notes.txt"].sort());
  assert.equal(storage.status().bytes, 10_000);
  assert.equal(pruned(), 1);
});

test("old snapshots are deleted by age", async (t) => {
  const { dir, storage, files } = setup(t, 4, { retentionDays: 7 });
  const old = Date.now() / 1000 - 8 * 86_400;
  utimesSync(path.join(dir, name(0)), old, old);
  utimesSync(path.join(dir, "notes.txt"), old, old);
  await storage.maintain();
  assert.deepEqual(files(), [name(1), name(2), name(3), "notes.txt"].sort());
});

test("within the limits nothing is deleted", async (t) => {
  const { storage, files, pruned } = setup(t, 5, { maxBytes: 5_000, retentionDays: 7 });
  await storage.maintain();
  assert.equal(files().length, 6);
  assert.equal(pruned(), 0);
});

test("a nearly full disk stops saving without deleting anything", async (t) => {
  const { storage, files } = setup(t, 3, { minFreeBytes: Number.MAX_SAFE_INTEGER });
  await storage.maintain();
  assert.match((await storage.checkSpace())!, /almost full/);
  assert.equal(storage.status().full, true);
  assert.equal(files().length, 4);
});

test("a missing folder doesn't block saving", async (t) => {
  const { dir, storage } = setup(t, 0, { minFreeBytes: 1 });
  rmSync(dir, { recursive: true });
  await storage.maintain();
  assert.equal(await storage.checkSpace(), null);
  assert.equal(storage.status().photos, 0);
  mkdirSync(dir);
});

for (const full of [false, true]) {
  test(`the timelapse ${full ? "skips photos on a full disk" : "saves photos"}`, async (t) => {
    const { dir, storage, files } = setup(t, 0, { minFreeBytes: full ? Number.MAX_SAFE_INTEGER : 0 });
    const frame = Buffer.from([0xff, 0xd8, 0xff, 0xd9]);
    const camera = { snapshot: async () => frame } as unknown as RemoteCamera;
    const timelapse = new Timelapse({ camera, dir, intervalSeconds: 0.05, storage, log });
    t.after(() => timelapse.stop());
    timelapse.start();
    if (full) {
      await new Promise((r) => setTimeout(r, 300));
      assert.equal(files().length, 1);
      assert.equal(timelapse.status().lastCaptureAt, null);
    } else {
      await until(() => files().length > 2, "photos");
    }
  });
}
