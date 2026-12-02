import { readdir, stat, statfs, unlink } from "node:fs/promises";
import path from "node:path";
import type { FastifyBaseLogger } from "fastify";
import type { StorageStatus } from "@homeserver/shared";
import { compareSnapshotNames, isSnapshotName } from "./snapshots.js";

const MAINTAIN_MS = 60 * 60 * 1000;
/** After deletes, wait this long for more before recounting. */
const RESCAN_DELAY_MS = 2_000;

export interface StorageOptions {
  dir: string;
  /** Delete snapshots older than this; 0 keeps them forever. */
  retentionDays: number;
  /** Delete the oldest snapshots while they take more than this; 0 for no limit. */
  maxBytes: number;
  /** Stop saving snapshots while the disk has less free than this. */
  minFreeBytes: number;
  log: FastifyBaseLogger;
  /** Called after snapshots are deleted, e.g. to remove their thumbnails. */
  onPruned?: () => void;
}

/** Keeps the snapshot folder within its limits, and knows how much room is left. */
export class SnapshotStorage {
  private usage: { photos: number; bytes: number } | null = null;
  private freeBytes: number | null = null;
  private full = false;
  private timer: NodeJS.Timeout | undefined;
  private rescanTimer: NodeJS.Timeout | undefined;
  private maintaining: Promise<void> | null = null;

  constructor(private readonly opts: StorageOptions) {}

  start(): void {
    void this.maintain();
    this.timer = setInterval(() => void this.maintain(), MAINTAIN_MS);
  }

  stop(): void {
    clearInterval(this.timer);
    clearTimeout(this.rescanTimer);
  }

  /** Apply the age and size limits, and recount. Runs hourly. */
  maintain(): Promise<void> {
    this.maintaining ??= this.run()
      .catch((err) => this.opts.log.error({ err }, "storage: maintenance failed"))
      .finally(() => (this.maintaining = null));
    return this.maintaining;
  }

  /** Recount soon, e.g. after snapshots were deleted from the UI. */
  rescanSoon(): void {
    clearTimeout(this.rescanTimer);
    this.rescanTimer = setTimeout(() => void this.maintain(), RESCAN_DELAY_MS);
  }

  /** Why a snapshot can't be saved right now, or null if it can. */
  async checkSpace(): Promise<string | null> {
    await this.refreshFree();
    return this.full ? `the disk is almost full (under ${formatMb(this.opts.minFreeBytes)} free)` : null;
  }

  noteSaved(bytes: number): void {
    if (this.usage) this.usage = { photos: this.usage.photos + 1, bytes: this.usage.bytes + bytes };
  }

  async refreshFree(): Promise<void> {
    try {
      const fs = await statfs(this.opts.dir);
      this.freeBytes = fs.bavail * fs.bsize;
    } catch (err) {
      this.freeBytes = null; // e.g. the folder doesn't exist yet: don't block saving over it
      if ((err as NodeJS.ErrnoException).code !== "ENOENT") this.opts.log.warn({ err }, "storage: can't read free space");
    }
    const full = this.freeBytes !== null && this.freeBytes < this.opts.minFreeBytes;
    if (full !== this.full) {
      if (full) this.opts.log.warn(`storage: under ${formatMb(this.opts.minFreeBytes)} free; not saving snapshots`);
      else this.opts.log.info("storage: enough free space again; saving snapshots");
    }
    this.full = full;
  }

  status(): StorageStatus {
    return {
      photos: this.usage?.photos ?? null,
      bytes: this.usage?.bytes ?? null,
      freeBytes: this.freeBytes,
      full: this.full,
      retentionDays: this.opts.retentionDays,
      maxBytes: this.opts.maxBytes,
      minFreeBytes: this.opts.minFreeBytes,
    };
  }

  private async run(): Promise<void> {
    const { dir, retentionDays, maxBytes, log } = this.opts;
    let names: string[];
    try {
      names = (await readdir(dir)).filter(isSnapshotName);
    } catch (err) {
      if ((err as NodeJS.ErrnoException).code !== "ENOENT") throw err;
      names = [];
    }
    const cutoff = retentionDays > 0 ? Date.now() - retentionDays * 86_400_000 : -Infinity;
    const kept: { name: string; size: number }[] = [];
    let expired = 0;
    let overLimit = 0;
    const remove = async (name: string) => {
      try {
        await unlink(path.join(dir, name));
        return true;
      } catch {
        return false; // already gone, or not ours to delete: carry on with the rest
      }
    };

    for (const name of names) {
      let info;
      try {
        info = await stat(path.join(dir, name));
      } catch {
        continue; // deleted meanwhile
      }
      if (info.mtimeMs < cutoff) {
        if (await remove(name)) expired++;
      } else {
        kept.push({ name, size: info.size });
      }
    }

    let bytes = kept.reduce((sum, s) => sum + s.size, 0);
    if (maxBytes > 0 && bytes > maxBytes) {
      // Oldest first.
      kept.sort((a, b) => compareSnapshotNames(b.name, a.name));
      while (bytes > maxBytes && kept.length) {
        const oldest = kept.shift()!;
        if (await remove(oldest.name)) {
          bytes -= oldest.size;
          overLimit++;
        }
      }
    }

    this.usage = { photos: kept.length, bytes };
    await this.refreshFree();
    if (expired) log.info(`storage: deleted ${expired} snapshots older than ${retentionDays} days`);
    if (overLimit) log.info(`storage: deleted the ${overLimit} oldest snapshots to stay under ${formatMb(maxBytes)}`);
    if (expired || overLimit) this.opts.onPruned?.();
  }
}

const formatMb = (bytes: number) => `${Math.round(bytes / 1_000_000)} MB`;
