import assert from "node:assert/strict";
import { existsSync, mkdirSync, mkdtempSync, readdirSync, rmSync, unlinkSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import path from "node:path";
import { test, type TestContext } from "node:test";
import sharp from "sharp";
import { listSnapshots } from "../src/snapshots.js";
import { Thumbnails } from "../src/thumbnails.js";
import { log } from "./helpers.js";

const NAME = "manual_20261127T194453380Z.jpg";
const noise = { type: "gaussian", mean: 128, sigma: 40 } as const;
const photo = await sharp({ create: { width: 1280, height: 720, channels: 3, background: "#000", noise } }).jpeg().toBuffer();

function setup(t: TestContext) {
  const root = mkdtempSync(path.join(tmpdir(), "snapshots-"));
  t.after(() => rmSync(root, { recursive: true }));
  const snapshotDir = path.join(root, "snapshots");
  const dir = path.join(root, "thumbs");
  mkdirSync(snapshotDir);
  const source = path.join(snapshotDir, NAME);
  writeFileSync(source, photo);
  return { snapshotDir, dir, source, cached: path.join(dir, NAME), thumbs: new Thumbnails({ snapshotDir, dir, log }) };
}

test("paging by name doesn't skip photos taken in the same millisecond", async (t) => {
  const { snapshotDir } = setup(t);
  for (const n of ["_1", "_2", "_3"]) writeFileSync(path.join(snapshotDir, NAME.replace(".jpg", `${n}.jpg`)), "");
  writeFileSync(path.join(snapshotDir, "timelapse_20261126T000000000Z.jpg"), "");
  writeFileSync(path.join(snapshotDir, "notes.txt"), "");
  const seen: string[] = [];
  for (;;) {
    const { snapshots, oldest } = await listSnapshots(snapshotDir, 2, seen.at(-1));
    assert.equal(oldest?.name, "timelapse_20261126T000000000Z.jpg");
    if (!snapshots.length) break;
    seen.push(...snapshots.map((s) => s.name));
  }
  assert.equal(seen.length, 5);
  assert.equal(new Set(seen).size, 5);
});

test("paging by timestamp and an empty directory still work", async (t) => {
  const { snapshotDir } = setup(t);
  assert.equal((await listSnapshots(snapshotDir, 5, "2026-11-27T19:44:53.380Z")).snapshots.length, 0);
  assert.equal((await listSnapshots(snapshotDir, 5, "2026-11-28T00:00:00.000Z")).snapshots.length, 1);
  assert.deepEqual(await listSnapshots(path.join(snapshotDir, "none"), 5), { snapshots: [], oldest: null });
});

test("thumbnails are small and cached, also when requested together", async (t) => {
  const { thumbs, dir } = setup(t);
  const [a, b] = await Promise.all([thumbs.get(NAME), thumbs.get(NAME)]);
  assert.equal((await sharp(a!).metadata()).width, 400);
  assert.ok(a!.length < photo.length / 2);
  assert.deepEqual(b, a);
  assert.deepEqual(await thumbs.get(NAME), a);
  assert.deepEqual(readdirSync(dir), [NAME]);
});

test("a thumbnail isn't served once its snapshot is gone", async (t) => {
  const { thumbs, source } = setup(t);
  await thumbs.get(NAME);
  unlinkSync(source);
  assert.equal(await thumbs.get(NAME), null);
});

test("removing a thumbnail while it's being made leaves nothing behind", async (t) => {
  const { thumbs, source, dir } = setup(t);
  const making = thumbs.get(NAME);
  while (!(thumbs as unknown as { making: Map<string, unknown> }).making.size) await new Promise((r) => setImmediate(r));
  unlinkSync(source);
  await thumbs.remove(NAME);
  await making;
  assert.ok(!existsSync(dir) || readdirSync(dir).length === 0);
});

test("the sweep removes orphans and leftovers but nothing else", async (t) => {
  const { thumbs, dir } = setup(t);
  await thumbs.get(NAME);
  for (const f of ["timelapse_20200101T000000000Z.jpg", `${NAME}.tmpab12`, "notes.txt"]) writeFileSync(path.join(dir, f), "x");
  await thumbs.sweep();
  assert.deepEqual(readdirSync(dir).sort(), [NAME, "notes.txt"].sort());
});

test("a truncated snapshot fails without being cached, then works once complete", async (t) => {
  const { thumbs, source, cached } = setup(t);
  writeFileSync(source, photo.subarray(0, photo.length / 2));
  await assert.rejects(thumbs.get(NAME));
  assert.ok(!existsSync(cached));
  writeFileSync(source, photo);
  assert.ok(await thumbs.get(NAME));
});

test("names that aren't snapshots are refused", async (t) => {
  const { thumbs } = setup(t);
  for (const name of ["../secret.jpg", "x.jpg", ""]) assert.equal(await thumbs.get(name), null);
});
