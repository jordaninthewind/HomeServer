import assert from "node:assert/strict";
import { mkdtempSync, readdirSync, readFileSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import path from "node:path";
import { test, type TestContext } from "node:test";
import sharp from "sharp";
import type { RemoteCamera } from "../src/camera.js";
import { DetectorError, SpotDetector } from "../src/detector.js";
import { log } from "./helpers.js";

const REGION = { x: 0.25, y: 0.25, width: 0.5, height: 0.5 };
const solid = (background: string) =>
  sharp({ create: { width: 64, height: 64, channels: 3, background } }).jpeg().toBuffer();
const blue = await solid("#1030c0");
const red = await solid("#c01020");

function tempDir(t: TestContext): string {
  const dir = mkdtempSync(path.join(tmpdir(), "detector-"));
  t.after(() => rmSync(dir, { recursive: true }));
  return dir;
}

function open(dir: string, offlineGraceMs = 15_000) {
  const camera = { live: true, latestFrame: blue, status: () => ({ live: camera.live }) };
  const detector = new SpotDetector({ camera: camera as unknown as RemoteCamera, dir, log, offlineGraceMs });
  return { camera, detector };
}

async function configured(t: TestContext, offlineGraceMs?: number) {
  const dir = tempDir(t);
  const opened = open(dir, offlineGraceMs);
  await opened.detector.setRegion(REGION);
  await opened.detector.addReference("Ours", blue);
  await opened.detector.addReference("Theirs", red);
  return { ...opened, dir };
}

test("a short dropout keeps the state, its start time and the history", async (t) => {
  const { camera, detector } = await configured(t);
  const before = structuredClone(detector.response());
  assert.equal(before.status.label, "Ours");
  camera.live = false;
  for (let i = 0; i < 5; i++) await detector.check();
  camera.live = true;
  await detector.check();
  const after = detector.response();
  assert.equal(after.status.label, "Ours");
  assert.equal(after.status.since, before.status.since);
  assert.deepEqual(after.history, before.history);
});

test("a long dropout goes offline, dated from when frames stopped", async (t) => {
  const { camera, detector } = await configured(t, 100);
  camera.live = false;
  const stopped = Date.now();
  await detector.check();
  assert.equal(detector.response().status.kind, "match");
  await new Promise((r) => setTimeout(r, 120));
  await detector.check();
  const { status } = detector.response();
  assert.equal(status.kind, "offline");
  assert.ok(Math.abs(Date.parse(status.since!) - stopped) < 80);
});

test("each dropout gets its own grace period", async (t) => {
  const { camera, detector } = await configured(t, 100);
  camera.live = false;
  await detector.check();
  camera.live = true;
  await detector.check();
  await new Promise((r) => setTimeout(r, 120));
  camera.live = false;
  await detector.check();
  assert.equal(detector.response().status.kind, "match");
});

test("a dropout interrupts the confirming checks", async (t) => {
  const { camera, detector } = await configured(t);
  camera.latestFrame = red;
  await detector.check();
  await detector.check();
  camera.live = false;
  await detector.check();
  camera.live = true;
  await detector.check();
  assert.equal(detector.response().status.label, "Ours");
  await detector.check();
  await detector.check();
  assert.equal(detector.response().status.label, "Theirs");
});

test("moving the region fails, changing nothing, if a reference can't be read", async (t) => {
  const { detector, dir } = await configured(t);
  const [first] = detector.response().references;
  rmSync(path.join(dir, `${first!.id}.jpg`));
  const file = path.join(dir, "detector.json");
  const before = readFileSync(file, "utf8");
  await assert.rejects(detector.setRegion({ ...REGION, x: 0 }), DetectorError);
  assert.equal(readFileSync(file, "utf8"), before);
  assert.equal(detector.response().references.length, 2);
  // Deleting the broken reference is the way out.
  await detector.deleteReference(first!.id);
  await detector.setRegion({ ...REGION, x: 0 });
  assert.equal(detector.response().region?.x, 0);
});

for (const content of ['{"region": {', "null", ""]) {
  test(`an unreadable setup file is kept: ${JSON.stringify(content)}`, async (t) => {
    const dir = tempDir(t);
    writeFileSync(path.join(dir, "detector.json"), content);
    const { detector } = open(dir);
    await detector.setRegion(REGION);
    const bad = readdirSync(dir).filter((f) => f.endsWith(".bad"));
    assert.equal(bad.length, 1);
    assert.equal(readFileSync(path.join(dir, bad[0]!), "utf8"), content);
  });
}

test("a partly invalid setup file is backed up once and the valid part kept", async (t) => {
  const { detector, dir } = await configured(t);
  const file = path.join(dir, "detector.json");
  const raw = JSON.parse(readFileSync(file, "utf8"));
  raw.references.push(null, { id: "nope" });
  const content = JSON.stringify(raw);
  writeFileSync(file, content);
  for (let restart = 0; restart < 2; restart++) {
    assert.deepEqual(open(dir).detector.response().references, detector.response().references);
  }
  const bad = readdirSync(dir).filter((f) => f.endsWith(".bad"));
  assert.equal(bad.length, 1);
  assert.equal(readFileSync(path.join(dir, bad[0]!), "utf8"), content);
});

test("a valid setup file is loaded without a backup", async (t) => {
  const { dir } = await configured(t);
  assert.equal(open(dir).detector.response().references.length, 2);
  assert.ok(!readdirSync(dir).some((f) => f.endsWith(".bad")));
});

test("the state, its start time and the history survive a restart", async (t) => {
  const { camera, detector, dir } = await configured(t);
  camera.latestFrame = red;
  for (let i = 0; i < 3; i++) await detector.check();
  await detector.flush();
  const before = structuredClone(detector.response());
  assert.equal(before.status.label, "Theirs");
  assert.equal(before.history.length, 2);

  const restarted = open(dir);
  restarted.camera.latestFrame = red;
  assert.equal(restarted.detector.response().status.since, before.status.since);
  // The camera isn't sending yet at startup: keep the state rather than go offline.
  restarted.camera.live = false;
  await restarted.detector.check();
  restarted.camera.live = true;
  await restarted.detector.check();
  const after = restarted.detector.response();
  assert.equal(after.status.label, "Theirs");
  assert.equal(after.status.since, before.status.since);
  assert.deepEqual(after.history, before.history);
});

test("a change while the server was down is picked up at once", async (t) => {
  const { detector, dir } = await configured(t);
  await detector.flush();
  const restarted = open(dir);
  restarted.camera.latestFrame = red;
  await restarted.detector.check();
  const { status, history } = restarted.detector.response();
  assert.equal(status.label, "Theirs");
  assert.equal(history[0]?.label, "Theirs");
});

for (const content of ["{", "null", '{"history": [null, {"kind": "nope"}], "status": {"kind": 5}}']) {
  test(`a bad history file is ignored: ${JSON.stringify(content)}`, async (t) => {
    const dir = tempDir(t);
    writeFileSync(path.join(dir, "history.json"), content);
    const { detector } = open(dir);
    assert.deepEqual(detector.response().history, []);
    assert.equal(detector.response().status.kind, "unconfigured");
  });
}

test("changes are announced, marked by whether the setup caused them", async (t) => {
  const dir = tempDir(t);
  const { camera, detector } = open(dir);
  const events: string[] = [];
  detector.on("change", (s, cause) => events.push(`${cause}:${s.kind}:${s.label ?? ""}`));
  await detector.setRegion(REGION);
  await detector.addReference("Ours", blue); // matches at once: caused by the setup
  await detector.addReference("Theirs", red);
  camera.latestFrame = red;
  for (let i = 0; i < 3; i++) await detector.check(); // seen happening
  await detector.setThreshold(1); // still red, so still "Theirs"
  assert.deepEqual(events, ["config:match:Ours", "observed:match:Theirs"]);
});
