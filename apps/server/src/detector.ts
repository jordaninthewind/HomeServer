import { randomBytes } from "node:crypto";
import { EventEmitter } from "node:events";
import { copyFileSync, readFileSync, renameSync, writeFileSync } from "node:fs";
import { mkdir, readFile, rename, unlink, writeFile } from "node:fs/promises";
import path from "node:path";
import sharp from "sharp";
import type { FastifyBaseLogger } from "fastify";
import type {
  DetectorChange,
  DetectorKind,
  DetectorReference,
  DetectorResponse,
  DetectorStatus,
  Region,
  ReferenceScore,
} from "@homeserver/shared";
import type { RemoteCamera } from "./camera.js";

// Don't keep decoded frames around between checks; the Pi has better uses for the memory.
sharp.cache(false);

/** The region is compared as a GRID x GRID set of average colours, so layout matters a little, not just overall colour. */
const GRID = 4;
const SAMPLE = GRID * 8;
const HISTORY_LIMIT = 50;
const DETECTOR_KINDS: readonly DetectorKind[] = ["match", "unknown", "unconfigured", "offline"];

interface SavedHistory {
  status: Pick<DetectorStatus, "kind" | "label" | "since">;
  history: DetectorChange[];
}

export const THRESHOLD_LIMITS = { min: 1, max: 100, default: 20 } as const;
export const LABEL_MAX_LENGTH = 40;

type Lab = [number, number, number];

interface Features {
  cells: Lab[];
  swatch: string;
}

interface StoredReference {
  id: string;
  label: string;
  createdAt: string;
  swatch: string;
  cells: Lab[];
}

interface Stored {
  region: Region | null;
  threshold: number;
  references: StoredReference[];
}

// --- Colour maths: sRGB -> linear RGB -> CIE XYZ (D65) -> CIE Lab ---

const toLinear = (c: number) => {
  const v = c / 255;
  return v <= 0.04045 ? v / 12.92 : ((v + 0.055) / 1.055) ** 2.4;
};
const LINEAR = Array.from({ length: 256 }, (_, i) => toLinear(i));

function toSrgbByte(linear: number): number {
  const v = linear <= 0.0031308 ? linear * 12.92 : 1.055 * linear ** (1 / 2.4) - 0.055;
  return Math.round(Math.min(Math.max(v, 0), 1) * 255);
}

function linearToLab(r: number, g: number, b: number): Lab {
  const x = (0.4124 * r + 0.3576 * g + 0.1805 * b) / 0.95047;
  const y = 0.2126 * r + 0.7152 * g + 0.0722 * b;
  const z = (0.0193 * r + 0.1192 * g + 0.9505 * b) / 1.08883;
  const f = (t: number) => (t > 216 / 24389 ? Math.cbrt(t) : (24389 / 27 * t + 16) / 116);
  const [fx, fy, fz] = [f(x), f(y), f(z)];
  return [116 * fy - 16, 500 * (fx - fy), 200 * (fy - fz)];
}

/** Mean CIE76 colour difference across the grid cells. */
function distance(a: Lab[], b: Lab[]): number {
  let sum = 0;
  for (let i = 0; i < a.length; i++) {
    sum += Math.hypot(a[i]![0] - b[i]![0], a[i]![1] - b[i]![1], a[i]![2] - b[i]![2]);
  }
  return sum / a.length;
}

const round1 = (n: number) => Math.round(n * 10) / 10;

/** Average colours of `region` in a JPEG frame. */
export async function extractFeatures(frame: Buffer, region: Region): Promise<Features> {
  const { width = 0, height = 0 } = await sharp(frame).metadata();
  if (!width || !height) throw new Error("frame has no dimensions");
  const left = Math.min(Math.floor(region.x * width), width - 1);
  const top = Math.min(Math.floor(region.y * height), height - 1);
  const w = Math.max(1, Math.min(Math.round(region.width * width), width - left));
  const h = Math.max(1, Math.min(Math.round(region.height * height), height - top));

  const pixels = await sharp(frame)
    .extract({ left, top, width: w, height: h })
    .resize(SAMPLE, SAMPLE, { fit: "fill" })
    .removeAlpha()
    .toColourspace("srgb")
    .raw()
    .toBuffer();

  // Average in linear light, which is how colours actually mix.
  const sums = Array.from({ length: GRID * GRID }, () => [0, 0, 0]);
  const total = [0, 0, 0];
  const cellSize = SAMPLE / GRID;
  for (let y = 0; y < SAMPLE; y++) {
    for (let x = 0; x < SAMPLE; x++) {
      const i = (y * SAMPLE + x) * 3;
      const cell = sums[Math.floor(y / cellSize) * GRID + Math.floor(x / cellSize)]!;
      for (let c = 0; c < 3; c++) {
        const v = LINEAR[pixels[i + c]!]!;
        cell[c]! += v;
        total[c]! += v;
      }
    }
  }
  const perCell = cellSize * cellSize;
  const cells = sums.map(([r, g, b]) => linearToLab(r! / perCell, g! / perCell, b! / perCell));
  const n = SAMPLE * SAMPLE;
  const swatch = "#" + total.map((v) => toSrgbByte(v / n).toString(16).padStart(2, "0")).join("");
  return { cells, swatch };
}

export function validateRegion(r: Region): string | null {
  const values = [r.x, r.y, r.width, r.height];
  if (values.some((v) => typeof v !== "number" || !Number.isFinite(v))) return "region values must be numbers";
  if (r.x < 0 || r.y < 0 || r.width <= 0 || r.height <= 0) return "region must be inside the frame";
  if (r.x + r.width > 1.0001 || r.y + r.height > 1.0001) return "region must be inside the frame";
  if (r.width < 0.005 || r.height < 0.005) return "region is too small";
  return null;
}

export function validateThreshold(t: number): string | null {
  if (!Number.isFinite(t) || t < THRESHOLD_LIMITS.min || t > THRESHOLD_LIMITS.max) {
    return `threshold must be between ${THRESHOLD_LIMITS.min} and ${THRESHOLD_LIMITS.max}`;
  }
  return null;
}

export function cleanLabel(label: string): string | null {
  const clean = label.trim().replace(/\s+/g, " ");
  return clean.length >= 1 && clean.length <= LABEL_MAX_LENGTH ? clean : null;
}

const REF_ID_RE = /^[0-9a-f]{12}$/;
export const isReferenceId = (id: string) => REF_ID_RE.test(id);

export interface DetectorOptions {
  camera: RemoteCamera;
  dir: string;
  log: FastifyBaseLogger;
  /** How often to look at the region. */
  intervalMs?: number;
  /** Consecutive identical results needed before the state changes, so a passer-by doesn't flip it. */
  confirmChecks?: number;
  /** How long frames must be missing before the state becomes "offline", so a network blip doesn't reset it. */
  offlineGraceMs?: number;
}

/** A settled state, and whether it came from watching the spot or from editing the setup. */
export type DetectorEvents = {
  change: [state: Pick<DetectorStatus, "kind" | "label" | "since">, cause: "observed" | "config"];
};

/**
 * Watches one region of the camera frame and reports which saved reference it looks most like.
 * References are full frames saved under `dir`, so they can be re-measured when the region moves.
 * Emits "change" for each new entry in the history.
 */
export class SpotDetector extends EventEmitter<DetectorEvents> {
  private readonly camera: RemoteCamera;
  private readonly dir: string;
  private readonly file: string;
  private readonly historyFile: string;
  private historyWrite: Promise<void> = Promise.resolve();
  private readonly log: FastifyBaseLogger;
  private readonly intervalMs: number;
  private readonly confirmChecks: number;
  private readonly offlineGraceMs: number;

  private stored: Stored;
  private timer: NodeJS.Timeout | null = null;
  private checking = false;
  private queue: Promise<unknown> = Promise.resolve();

  private status: DetectorStatus = { kind: "unconfigured", label: null, since: null, checkedAt: null, swatch: null, scores: [] };
  private pending: { key: string; count: number } | null = null;
  /** When the current run of checks without a frame began. */
  private offlineSince: number | null = null;
  /** Set after a config change, so the next result is shown immediately instead of after confirmChecks. */
  private settleNext = true;
  /** Set after a config change, so the change it causes isn't reported as something that happened in the spot. */
  private configChanged = false;
  private history: DetectorChange[] = [];

  constructor(opts: DetectorOptions) {
    super();
    this.camera = opts.camera;
    this.dir = opts.dir;
    this.file = path.join(opts.dir, "detector.json");
    this.historyFile = path.join(opts.dir, "history.json");
    this.log = opts.log;
    this.intervalMs = opts.intervalMs ?? 2_000;
    this.confirmChecks = opts.confirmChecks ?? 3;
    this.offlineGraceMs = opts.offlineGraceMs ?? 15_000;
    this.stored = this.load();
    this.loadHistory();
  }

  start(): void {
    if (this.timer) return;
    const tick = async () => {
      await this.check();
      if (this.timer) this.timer = setTimeout(tick, this.intervalMs);
    };
    this.timer = setTimeout(tick, 0);
  }

  stop(): void {
    if (this.timer) clearTimeout(this.timer);
    this.timer = null;
  }

  response(): DetectorResponse {
    return {
      region: this.stored.region,
      threshold: this.stored.threshold,
      references: this.stored.references.map(publicReference),
      status: this.status,
      history: this.history,
    };
  }

  referenceFile(id: string): string | null {
    return isReferenceId(id) && this.stored.references.some((r) => r.id === id) ? this.frameFile(id) : null;
  }

  /** Move the region. Every reference is re-measured from its saved frame; if one can't be, nothing changes. */
  setRegion(region: Region): Promise<void> {
    return this.exclusive(async () => {
      const references: StoredReference[] = [];
      for (const ref of this.stored.references) {
        try {
          const { cells, swatch } = await extractFeatures(await readFile(this.frameFile(ref.id)), region);
          references.push({ ...ref, cells, swatch });
        } catch (err) {
          this.log.warn({ err }, `detector: can't re-measure reference ${ref.id} (${ref.label})`);
          throw new DetectorError(
            `the area wasn't changed: the saved frame for "${ref.label}" can't be read. Try again, or delete that reference first.`,
          );
        }
      }
      await this.save({ ...this.stored, region, references });
    });
  }

  setThreshold(threshold: number): Promise<void> {
    return this.exclusive(() => this.save({ ...this.stored, threshold }));
  }

  addReference(label: string, frame: Buffer): Promise<DetectorReference> {
    return this.exclusive(async () => {
      const { region } = this.stored;
      if (!region) throw new DetectorError("select the region before adding references");
      const features = await extractFeatures(frame, region);
      const ref: StoredReference = {
        id: randomBytes(6).toString("hex"),
        label,
        createdAt: new Date().toISOString(),
        ...features,
      };
      await mkdir(this.dir, { recursive: true });
      await writeFile(this.frameFile(ref.id), frame);
      await this.save({ ...this.stored, references: [...this.stored.references, ref] });
      this.log.info(`detector: added reference "${label}" (${ref.id})`);
      return publicReference(ref);
    });
  }

  renameReference(id: string, label: string): Promise<DetectorReference | null> {
    return this.exclusive(async () => {
      const ref = this.stored.references.find((r) => r.id === id);
      if (!ref) return null;
      const updated = { ...ref, label };
      await this.save({ ...this.stored, references: this.stored.references.map((r) => (r.id === id ? updated : r)) });
      return publicReference(updated);
    });
  }

  deleteReference(id: string): Promise<boolean> {
    return this.exclusive(async () => {
      if (!this.stored.references.some((r) => r.id === id)) return false;
      await this.save({ ...this.stored, references: this.stored.references.filter((r) => r.id !== id) });
      await unlink(this.frameFile(id)).catch(() => {});
      this.log.info(`detector: deleted reference ${id}`);
      return true;
    });
  }

  /** Compare the current frame with the references and update the state. */
  async check(): Promise<void> {
    if (this.checking) return;
    this.checking = true;
    try {
      this.apply(await this.classify());
    } catch (err) {
      this.log.warn({ err }, "detector: check failed");
    } finally {
      this.checking = false;
    }
  }

  private async classify(): Promise<Omit<DetectorStatus, "since">> {
    const checkedAt = new Date().toISOString();
    const { region, references, threshold } = this.stored;
    const empty = { label: null, checkedAt, swatch: null, scores: [] };
    if (!region || references.length === 0) return { kind: "unconfigured", ...empty };
    const frame = this.camera.latestFrame;
    if (!frame || !this.camera.status().live) return { kind: "offline", ...empty };

    const { cells, swatch } = await extractFeatures(frame, region);
    const scores: ReferenceScore[] = references
      .map((r) => ({ id: r.id, label: r.label, distance: round1(distance(cells, r.cells)) }))
      .sort((a, b) => a.distance - b.distance);
    const best = scores[0]!;
    return best.distance <= threshold
      ? { kind: "match", label: best.label, checkedAt, swatch, scores }
      : { kind: "unknown", label: null, checkedAt, swatch, scores };
  }

  private apply(result: Omit<DetectorStatus, "since">): void {
    if (result.kind === "offline") {
      this.offlineSince ??= Date.now();
      // Ride out short dropouts with the settled state. With nothing settled yet, there's nothing to keep.
      const settled = this.status.kind === "match" || this.status.kind === "unknown";
      if (settled && Date.now() - this.offlineSince < this.offlineGraceMs) {
        this.pending = null; // confirming checks must be consecutive
        return;
      }
    }
    const offlineSince = this.offlineSince;
    if (result.kind !== "offline") this.offlineSince = null;

    const key = `${result.kind}:${result.label ?? ""}`;
    const settledKey = `${this.status.kind}:${this.status.label ?? ""}`;

    this.pending = this.pending?.key === key ? { key, count: this.pending.count + 1 } : { key, count: 1 };
    // Problems with the setup or camera show at once; changes in what's parked need confirming.
    const immediate = this.settleNext || result.kind === "unconfigured" || result.kind === "offline";
    const settle = key !== settledKey && (immediate || this.pending.count >= this.confirmChecks);
    const cause = this.configChanged ? "config" : "observed";
    this.settleNext = false;
    this.configChanged = false;

    if (settle) {
      const at =
        result.kind === "offline" && offlineSince !== null
          ? new Date(offlineSince).toISOString() // when frames stopped, not when the grace period ended
          : (result.checkedAt ?? new Date().toISOString());
      // The camera takes a moment to send its first frame; that's not worth a history entry.
      const startingUp = this.history.length === 0 && result.kind === "offline";
      this.status = { ...result, since: at };
      // ...and once it does, show the real state straight away.
      if (startingUp) this.settleNext = true;
      if (!startingUp) {
        this.history.unshift({ kind: result.kind, label: result.label, at });
        this.history.length = Math.min(this.history.length, HISTORY_LIMIT);
        this.log.info(`detector: ${result.kind === "match" ? result.label : result.kind}`);
        this.saveHistory();
        this.emit("change", { kind: result.kind, label: result.label, since: at }, cause);
      }
    } else {
      // Keep the settled state, but show the latest measurements.
      this.status = { ...this.status, checkedAt: result.checkedAt, swatch: result.swatch, scores: result.scores };
    }
  }

  // --- Persistence ---

  private frameFile(id: string): string {
    return path.join(this.dir, `${id}.jpg`);
  }

  /** Run config changes one at a time, then re-check so the UI sees the effect straight away. */
  private exclusive<T>(fn: () => Promise<T>): Promise<T> {
    const run = this.queue.then(fn);
    this.queue = run.catch(() => {});
    return run.then(async (value) => {
      this.settleNext = true;
      this.configChanged = true;
      this.pending = null;
      await this.check();
      return value;
    });
  }

  private load(): Stored {
    const defaults: Stored = { region: null, threshold: THRESHOLD_LIMITS.default, references: [] };
    let raw: Partial<Stored> | null;
    try {
      raw = JSON.parse(readFileSync(this.file, "utf8")) as Partial<Stored> | null;
      if (!raw || typeof raw !== "object") throw new Error("not a JSON object");
    } catch (err) {
      if ((err as NodeJS.ErrnoException).code !== "ENOENT") {
        // Move it aside so the next save can't overwrite it. If even that fails, don't start.
        const backup = this.backupFile();
        renameSync(this.file, backup);
        this.log.error({ err }, `detector: could not read ${this.file}; moved it to ${backup} and starting empty`);
      }
      return defaults;
    }
    const stored: Stored = {
      region: raw.region && validateRegion(raw.region) === null ? raw.region : null,
      threshold: typeof raw.threshold === "number" && validateThreshold(raw.threshold) === null
        ? raw.threshold
        : defaults.threshold,
      references: Array.isArray(raw.references)
        ? raw.references.filter((r) => r && isReferenceId(r.id) && Array.isArray(r.cells) && r.cells.length === GRID * GRID)
        : [],
    };
    // Same for a readable file with invalid parts: keep the original before they're dropped.
    const dropped =
      (raw.region != null && !stored.region) ||
      (raw.threshold !== undefined && raw.threshold !== stored.threshold) ||
      (raw.references !== undefined &&
        (!Array.isArray(raw.references) || raw.references.length !== stored.references.length));
    if (dropped) {
      const backup = this.backupFile();
      copyFileSync(this.file, backup);
      // Save the valid part now, so restarts don't make another backup each time.
      const tmp = `${this.file}.tmp`;
      writeFileSync(tmp, JSON.stringify(stored, null, 2) + "\n");
      renameSync(tmp, this.file);
      this.log.error(`detector: ignored invalid parts of ${this.file}; the original is at ${backup}`);
    }
    return stored;
  }

  private backupFile(file = this.file): string {
    return `${file}.${Date.now()}.bad`;
  }

  /** Restore the settled state and recent changes, so a restart doesn't reset "since" or the history. */
  private loadHistory(): void {
    let raw: Partial<SavedHistory> | null;
    try {
      raw = JSON.parse(readFileSync(this.historyFile, "utf8")) as Partial<SavedHistory> | null;
      if (!raw || typeof raw !== "object") throw new Error("not a JSON object");
    } catch (err) {
      if ((err as NodeJS.ErrnoException).code === "ENOENT") return;
      const backup = this.backupFile(this.historyFile);
      try {
        renameSync(this.historyFile, backup);
        this.log.warn({ err }, `detector: could not read ${this.historyFile}; moved it to ${backup}`);
      } catch (renameErr) {
        this.log.warn({ err: renameErr }, `detector: could not read ${this.historyFile}; starting without history`);
      }
      return;
    }
    const valid = (c: unknown): c is DetectorChange => {
      const change = c as DetectorChange | null;
      return (
        !!change && DETECTOR_KINDS.includes(change.kind) && typeof change.at === "string" &&
        (change.label === null || typeof change.label === "string")
      );
    };
    if (Array.isArray(raw.history)) this.history = raw.history.filter(valid).slice(0, HISTORY_LIMIT);
    // Only states that mean something without a fresh look; the first check corrects anything stale.
    const settled = raw.status;
    if (valid({ ...settled, at: settled?.since }) && settled!.kind !== "unconfigured") {
      const { kind, label, since } = settled!;
      this.status = { kind, label, since, checkedAt: null, swatch: null, scores: [] };
    }
  }

  private saveHistory(): void {
    const { kind, label, since } = this.status;
    const data: SavedHistory = { status: { kind, label, since }, history: this.history };
    const tmp = `${this.historyFile}.tmp`;
    this.historyWrite = this.historyWrite
      .then(async () => {
        await mkdir(this.dir, { recursive: true });
        await writeFile(tmp, JSON.stringify(data, null, 2) + "\n");
        await rename(tmp, this.historyFile);
      })
      .catch((err) => this.log.warn({ err }, "detector: could not save the history"));
  }

  /** Wait for history writes to finish (for tests and shutdown). */
  flush(): Promise<void> {
    return this.historyWrite;
  }

  private async save(next: Stored): Promise<void> {
    await mkdir(this.dir, { recursive: true });
    const tmp = `${this.file}.tmp`;
    await writeFile(tmp, JSON.stringify(next, null, 2) + "\n");
    await rename(tmp, this.file);
    this.stored = next;
  }
}

/** An error caused by the request, not the server. */
export class DetectorError extends Error {}

function publicReference(r: StoredReference): DetectorReference {
  return {
    id: r.id,
    label: r.label,
    createdAt: r.createdAt,
    imageUrl: `/api/detector/references/${r.id}.jpg`,
    swatch: r.swatch,
  };
}
