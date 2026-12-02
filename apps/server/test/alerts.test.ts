import assert from "node:assert/strict";
import { test, type TestContext } from "node:test";
import { describeChange, formatDuration, ParkingAlerts, type Alert, type SpotState } from "../src/alerts.js";

const T0 = Date.parse("2026-12-01T12:00:00Z");
const at = (minutes: number) => new Date(T0 + minutes * 60_000).toISOString();
const car = (m: number): SpotState => ({ kind: "match", label: "Our car", since: at(m) });
const empty = (m: number): SpotState => ({ kind: "match", label: "Empty", since: at(m) });
const other = (m: number): SpotState => ({ kind: "unknown", label: null, since: at(m) });
const offline = (m: number): SpotState => ({ kind: "offline", label: null, since: at(m) });

test("formatDuration", () => {
  assert.equal(formatDuration(at(0), at(0.5)), "under a minute");
  assert.equal(formatDuration(at(0), at(4)), "4 min");
  assert.equal(formatDuration(at(0), at(120)), "2h");
  assert.equal(formatDuration(at(0), at(125)), "2h 5m");
  assert.equal(formatDuration(at(0), at(3 * 24 * 60)), "3 days");
  assert.equal(formatDuration(null, at(1)), null);
});

test("describeChange: arrivals, departures and strangers", () => {
  assert.deepEqual(describeChange(empty(0), empty(0), car(90), at(90)), {
    events: ["spot"],
    message: { title: "Parking spot: Our car", body: "Was Empty for 1h 30m.", tag: "parking", url: "/#parking" },
  });
  const stranger = describeChange(car(0), car(0), other(10), at(10))!;
  assert.deepEqual(stranger.events, ["unknown"]);
  assert.equal(stranger.message.title, "Parking spot: not recognized");
  assert.equal(stranger.message.body, "Was Our car for 10 min.");
  assert.deepEqual(describeChange(other(0), other(0), empty(5), at(5))!.events, ["spot"]);
});

test("describeChange: nothing to say", () => {
  assert.equal(describeChange(null, null, car(0), at(0)), null, "first state");
  assert.equal(describeChange({ kind: "unconfigured", label: null, since: at(0) }, null, car(1), at(1)), null, "just set up");
  assert.equal(describeChange(car(0), car(0), car(5), at(5)), null, "same state");
  assert.equal(describeChange(car(0), car(0), { kind: "unconfigured", label: null, since: at(1) }, at(1)), null);
});

test("describeChange: the camera going and coming back", () => {
  const down = describeChange(car(0), car(0), offline(10), at(12))!;
  assert.deepEqual(down.events, ["offline"]);
  assert.equal(down.message.title, "Camera offline");
  assert.equal(down.message.body, "No picture from the camera for 2 min. Last seen: Our car.");

  const back = describeChange(offline(10), car(0), car(25), at(25))!;
  assert.deepEqual(back.events, ["offline"]);
  assert.equal(back.message.title, "Camera back online");
  assert.equal(back.message.body, "Parking spot: Our car, as before. Offline for 15 min.");

  const changed = describeChange(offline(10), car(0), empty(25), at(25))!;
  assert.deepEqual(changed.events, ["offline", "spot"], "both kinds of subscriber want this");
  assert.equal(changed.message.title, "Parking spot: Empty");
  assert.equal(changed.message.body, "Was Our car before the camera went offline. Offline for 15 min.");
});

function setup(t: TestContext, initial: SpotState, lastSeen?: SpotState) {
  t.mock.timers.enable({ apis: ["setTimeout", "Date"], now: Date.parse(initial.since!) });
  const sent: Alert[] = [];
  const alerts = new ParkingAlerts({ initial, lastSeen, send: (a) => sent.push(a), cooldownMs: 60_000, offlineDelayMs: 120_000 });
  return { alerts, sent };
}

test("ParkingAlerts sends a change straight away", (t) => {
  const { alerts, sent } = setup(t, empty(0));
  t.mock.timers.tick(10 * 60_000);
  alerts.update(car(10), "observed");
  assert.equal(sent.length, 1);
  assert.equal(sent[0]!.message.title, "Parking spot: Our car");
});

test("ParkingAlerts combines flickering into one notification per cooldown", (t) => {
  const { alerts, sent } = setup(t, empty(0));
  const clock = t.mock.timers;
  alerts.update(car(0), "observed"); // sent at once
  clock.tick(10_000);
  alerts.update(empty(0), "observed");
  clock.tick(10_000);
  alerts.update(car(0), "observed");
  assert.equal(sent.length, 1, "within the cooldown");
  clock.tick(40_000);
  assert.equal(sent.length, 1, "ended where it was last reported, so nothing to send");

  alerts.update(other(1), "observed");
  assert.equal(sent.length, 2, "cooldown over: sent at once");
  clock.tick(10_000);
  alerts.update(empty(1), "observed");
  clock.tick(30_000);
  alerts.update(car(2), "observed");
  clock.tick(30_000);
  assert.equal(sent.length, 3, "the latest state after the cooldown");
  assert.equal(sent[2]!.message.title, "Parking spot: Our car");
  assert.equal(sent[2]!.message.body, "Was not recognized for 1 min.", "compared with what was last sent; the brief Empty never was");
});

test("ParkingAlerts waits before reporting the camera offline", (t) => {
  const { alerts, sent } = setup(t, car(0));
  const clock = t.mock.timers;
  alerts.update(offline(0), "observed");
  clock.tick(60_000);
  alerts.update(car(1), "observed"); // a quick reboot
  clock.tick(5 * 60_000);
  assert.equal(sent.length, 0);

  alerts.update(offline(6), "observed");
  clock.tick(119_000);
  assert.equal(sent.length, 0);
  clock.tick(1_000);
  assert.equal(sent.length, 1);
  assert.equal(sent[0]!.message.title, "Camera offline");
  clock.tick(10 * 60_000);
  alerts.update(car(18), "observed");
  assert.equal(sent[1]!.message.title, "Camera back online");
});

test("ParkingAlerts ignores changes from editing the setup", (t) => {
  const { alerts, sent } = setup(t, car(0));
  alerts.update(other(0), "config"); // e.g. the threshold was lowered
  alerts.update(car(0), "config");
  alerts.update(empty(0), "config");
  t.mock.timers.tick(5 * 60_000);
  assert.equal(sent.length, 0);
  alerts.update(car(5), "observed");
  assert.equal(sent[0]!.message.body, "Was Empty for 5 min.", "compared with the state after the edit");
});

test("ParkingAlerts reports a change that happened while the server was down", (t) => {
  // Restored as offline (the camera was down at shutdown), with the car last seen before that.
  const { alerts, sent } = setup(t, offline(0), car(-30));
  alerts.update(empty(5), "observed");
  assert.equal(sent.length, 1);
  assert.equal(sent[0]!.message.title, "Parking spot: Empty");
  assert.deepEqual(sent[0]!.events, ["offline", "spot"]);
});
