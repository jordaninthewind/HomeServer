import assert from "node:assert/strict";
import { mkdtempSync, readFileSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import path from "node:path";
import { test } from "node:test";
import { SettingsStore } from "../src/settings.js";
import { log } from "./helpers.js";

test("a failed save changes nothing and doesn't break later saves", async (t) => {
  const dir = mkdtempSync(path.join(tmpdir(), "settings-"));
  t.after(() => rmSync(dir, { recursive: true }));
  const parent = path.join(dir, "data");
  const file = path.join(parent, "settings.json");
  const store = new SettingsStore(file, { timelapseIntervalSeconds: 60 }, log);
  const changes: number[] = [];
  store.on("change", (s) => changes.push(s.timelapseIntervalSeconds));

  writeFileSync(parent, "a file where the directory should be");
  await assert.rejects(store.update({ timelapseIntervalSeconds: 30 }));
  assert.equal(store.get().timelapseIntervalSeconds, 60);

  rmSync(parent);
  await store.update({ timelapseIntervalSeconds: 40 });
  assert.equal(store.get().timelapseIntervalSeconds, 40);
  assert.equal(JSON.parse(readFileSync(file, "utf8")).timelapseIntervalSeconds, 40);
  assert.deepEqual(changes, [40]);
});

test("concurrent updates are saved in order", async (t) => {
  const dir = mkdtempSync(path.join(tmpdir(), "settings-"));
  t.after(() => rmSync(dir, { recursive: true }));
  const file = path.join(dir, "settings.json");
  const store = new SettingsStore(file, { timelapseIntervalSeconds: 60 }, log);
  await Promise.all([10, 20, 30].map((s) => store.update({ timelapseIntervalSeconds: s })));
  assert.equal(JSON.parse(readFileSync(file, "utf8")).timelapseIntervalSeconds, 30);
});
