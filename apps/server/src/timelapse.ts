import type { FastifyBaseLogger } from "fastify";
import type { Camera } from "./camera.js";
import { pruneSnapshots, saveSnapshot } from "./snapshots.js";

const PRUNE_INTERVAL_MS = 60 * 60 * 1000;

export interface TimelapseOptions {
  camera: Camera;
  dir: string;
  intervalSeconds: number;
  retentionDays: number;
  log: FastifyBaseLogger;
}

/** Save a frame every `intervalSeconds` and prune old snapshots hourly. Returns a stop function. */
export function startTimelapse({ camera, dir, intervalSeconds, retentionDays, log }: TimelapseOptions): () => void {
  let capturing = false;

  const capture = async () => {
    if (capturing) return; // previous capture still waiting on the camera
    capturing = true;
    try {
      const frame = await camera.snapshot(5_000);
      if (!frame) {
        log.warn("timelapse: snapshot returned no frame");
        return;
      }
      const snapshot = await saveSnapshot(frame, dir, "timelapse");
      log.info(`timelapse: saved ${snapshot.name}`);
    } catch (err) {
      log.error({ err }, "timelapse: error saving snapshot");
    } finally {
      capturing = false;
    }
  };

  const prune = async () => {
    try {
      const n = await pruneSnapshots(dir, retentionDays);
      if (n) log.info(`timelapse: pruned ${n} old snapshots`);
    } catch (err) {
      log.error({ err }, "timelapse: error pruning snapshots");
    }
  };

  const timers: NodeJS.Timeout[] = [];
  if (intervalSeconds > 0) {
    timers.push(setInterval(capture, intervalSeconds * 1000));
  } else {
    log.info("timelapse: disabled (TIMELAPSE_INTERVAL=0)");
  }
  if (retentionDays > 0) {
    void prune();
    timers.push(setInterval(prune, PRUNE_INTERVAL_MS));
  }
  return () => timers.forEach(clearInterval);
}
