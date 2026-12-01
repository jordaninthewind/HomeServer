import { EventEmitter } from "node:events";
import { readFileSync } from "node:fs";
import { mkdir, rename, writeFile } from "node:fs/promises";
import path from "node:path";
import type { FastifyBaseLogger } from "fastify";
import type { Settings } from "@homeserver/shared";

export const INTERVAL_LIMITS = {
  minIntervalSeconds: 5,
  maxIntervalSeconds: 24 * 60 * 60,
} as const;

/** Returns an error message, or null if the interval is valid. 0 means paused. */
export function validateInterval(seconds: number): string | null {
  if (!Number.isInteger(seconds)) return "interval must be a whole number of seconds";
  if (seconds === 0) return null;
  const { minIntervalSeconds: min, maxIntervalSeconds: max } = INTERVAL_LIMITS;
  if (seconds < min || seconds > max) return `interval must be 0 (paused) or between ${min} and ${max} seconds`;
  return null;
}

/**
 * Settings changed from the UI, saved as JSON so they survive restarts.
 * Values in .env are the defaults until something is saved.
 * Emits "change" with the new settings after each update.
 */
export class SettingsStore extends EventEmitter<{ change: [Settings] }> {
  private current: Settings;
  private writing: Promise<void> = Promise.resolve();

  constructor(
    private readonly file: string,
    defaults: Settings,
    log: FastifyBaseLogger,
  ) {
    super();
    this.current = { ...defaults, ...this.load(log) };
  }

  get(): Settings {
    return { ...this.current };
  }

  async update(patch: Partial<Settings>): Promise<Settings> {
    // Serialize writes so two quick updates can't finish out of order.
    const run = this.writing.then(async () => {
      const next = { ...this.current, ...patch };
      await this.save(next);
      this.current = next; // only once it's really saved
    });
    // A failed write must not fail the ones after it.
    this.writing = run.catch(() => {});
    await run;
    const snapshot = this.get();
    this.emit("change", snapshot);
    return snapshot;
  }

  private load(log: FastifyBaseLogger): Partial<Settings> {
    let raw: unknown;
    try {
      raw = JSON.parse(readFileSync(this.file, "utf8"));
    } catch (err) {
      if ((err as NodeJS.ErrnoException).code !== "ENOENT") {
        log.warn({ err }, `settings: could not read ${this.file}; using defaults`);
      }
      return {};
    }
    const saved: Partial<Settings> = {};
    const interval = (raw as Partial<Settings> | null)?.timelapseIntervalSeconds;
    if (typeof interval === "number" && validateInterval(interval) === null) {
      saved.timelapseIntervalSeconds = interval;
    } else if (interval !== undefined) {
      log.warn(`settings: ignoring invalid timelapseIntervalSeconds ${JSON.stringify(interval)}`);
    }
    return saved;
  }

  private async save(settings: Settings): Promise<void> {
    await mkdir(path.dirname(this.file), { recursive: true });
    // Write to a temp file and rename, so a crash mid-write can't leave a corrupt file.
    const tmp = `${this.file}.tmp`;
    await writeFile(tmp, JSON.stringify(settings, null, 2) + "\n");
    await rename(tmp, this.file);
  }
}
