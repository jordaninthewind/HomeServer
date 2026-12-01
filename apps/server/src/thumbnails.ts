import { randomBytes } from "node:crypto";
import { mkdir, readdir, readFile, rename, stat, unlink, writeFile } from "node:fs/promises";
import path from "node:path";
import sharp from "sharp";
import type { FastifyBaseLogger } from "fastify";
import { isSnapshotName } from "./snapshots.js";

/** Wide enough for the gallery's grid on a high-density screen. */
const WIDTH = 400;
const QUALITY = 70;
const SWEEP_MS = 60 * 60 * 1000;

const isMissing = (err: unknown) => (err as NodeJS.ErrnoException).code === "ENOENT";

export interface ThumbnailOptions {
  snapshotDir: string;
  /** Where thumbnails are cached. Everything here can be regenerated. */
  dir: string;
  log: FastifyBaseLogger;
}

/** Small versions of snapshots, made when first asked for and cached on disk. */
export class Thumbnails {
  private readonly making = new Map<string, Promise<Buffer | null>>();
  private timer: NodeJS.Timeout | undefined;

  constructor(private readonly opts: ThumbnailOptions) {}

  start(): void {
    void this.sweep();
    this.timer = setInterval(() => void this.sweep(), SWEEP_MS);
  }

  stop(): void {
    clearInterval(this.timer);
  }

  /** The thumbnail of a snapshot, or null if there's no such snapshot. */
  async get(name: string): Promise<Buffer | null> {
    if (!isSnapshotName(name)) return null;
    // A cached thumbnail must not outlive its snapshot.
    if (!(await this.sourceExists(name))) return null;
    try {
      return await readFile(this.file(name));
    } catch (err) {
      if (!isMissing(err)) throw err;
    }
    // Share the work between requests that arrive together.
    let making = this.making.get(name);
    if (!making) {
      making = this.make(name).finally(() => this.making.delete(name));
      this.making.set(name, making);
    }
    return making;
  }

  /** Drop a deleted snapshot's thumbnail. Call after deleting the snapshot. */
  async remove(name: string): Promise<void> {
    if (!isSnapshotName(name)) return;
    await this.making.get(name)?.catch(() => {}); // it would be written after we deleted it
    try {
      await unlink(this.file(name));
    } catch (err) {
      // Not worth failing the request: get() won't serve it, and the sweep will retry.
      if (!isMissing(err)) this.opts.log.warn({ err }, `thumbnails: could not remove ${name}`);
    }
  }

  /** Remove thumbnails whose snapshot is gone (e.g. pruned), and leftovers of interrupted writes. */
  async sweep(): Promise<void> {
    const { dir, log } = this.opts;
    try {
      for (const file of await readdir(dir)) {
        const inProgress = this.making.has(file.split(".tmp")[0]!);
        if (inProgress || (isSnapshotName(file) && (await this.sourceExists(file)))) continue;
        // Only ever delete names this class creates.
        if (isSnapshotName(file) || /\.jpg\.tmp[0-9a-f]+$/.test(file)) await unlink(path.join(dir, file));
      }
    } catch (err) {
      if (!isMissing(err)) log.warn({ err }, "thumbnails: sweep failed");
    }
  }

  private file(name: string): string {
    return path.join(this.opts.dir, name);
  }

  private async sourceExists(name: string): Promise<boolean> {
    try {
      await stat(path.join(this.opts.snapshotDir, name));
      return true;
    } catch (err) {
      if (isMissing(err)) return false;
      throw err;
    }
  }

  private async make(name: string): Promise<Buffer | null> {
    const { snapshotDir, dir, log } = this.opts;
    let source: Buffer;
    try {
      source = await readFile(path.join(snapshotDir, name));
    } catch (err) {
      if (isMissing(err)) return null;
      throw err;
    }
    // Throws on a truncated image, so a half-written snapshot is never cached.
    const thumb = await sharp(source).resize({ width: WIDTH, withoutEnlargement: true }).jpeg({ quality: QUALITY }).toBuffer();
    try {
      await mkdir(dir, { recursive: true });
      const tmp = `${this.file(name)}.tmp${randomBytes(4).toString("hex")}`;
      await writeFile(tmp, thumb);
      await rename(tmp, this.file(name));
    } catch (err) {
      log.warn({ err }, "thumbnails: could not cache"); // e.g. disk full: still serve it
    }
    return thumb;
  }
}
