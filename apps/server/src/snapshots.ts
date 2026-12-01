import { mkdir, readdir, stat, unlink, writeFile } from "node:fs/promises";
import path from "node:path";
import type { Snapshot, SnapshotKind, SnapshotList } from "@homeserver/shared";

// motion_ files come from the old motion sensor; they are listed and pruned like the rest.
// e.g. timelapse_20261127T194453380Z.jpg, or manual_20261127T194453380Z_1.jpg on a name clash
const NAME_RE = /^(timelapse|manual|motion)_(\d{8})T(\d{2})(\d{2})(\d{2})(\d{3})Z(?:_\d+)?\.jpg$/;

function timestamp(now = new Date()): string {
  // 2026-11-27T19:44:53.380Z -> 20261127T194453380Z
  return now.toISOString().replace(/[-:.]/g, "");
}

/** Write a JPEG to `dir`. Never overwrites an existing file. */
export async function saveSnapshot(frame: Buffer, dir: string, kind: SnapshotKind): Promise<Snapshot> {
  await mkdir(dir, { recursive: true });
  const base = path.join(dir, `${kind}_${timestamp()}`);
  for (let n = 0; ; n++) {
    const file = n === 0 ? `${base}.jpg` : `${base}_${n}.jpg`;
    try {
      await writeFile(file, frame, { flag: "wx" }); // "wx" fails instead of overwriting
      return parse(path.basename(file))!;
    } catch (err) {
      if ((err as NodeJS.ErrnoException).code !== "EEXIST") throw err;
    }
  }
}

function parse(name: string): Snapshot | null {
  const m = NAME_RE.exec(name);
  if (!m) return null;
  const [, kind, date, hh, mm, ss, ms] = m as unknown as [string, SnapshotKind, string, string, string, string, string];
  const takenAt = `${date.slice(0, 4)}-${date.slice(4, 6)}-${date.slice(6, 8)}T${hh}:${mm}:${ss}.${ms}Z`;
  const encoded = encodeURIComponent(name);
  return { name, url: `/snapshots/${encoded}`, thumbUrl: `/api/snapshots/${encoded}/thumb`, kind, takenAt };
}

/** Newest first. The name breaks ties, so paging never skips photos taken in the same millisecond. */
function compare(a: Snapshot, b: Snapshot): number {
  if (a.takenAt !== b.takenAt) return a.takenAt < b.takenAt ? 1 : -1;
  return a.name < b.name ? 1 : a.name > b.name ? -1 : 0;
}

/**
 * Newest-first snapshots, sorted by the timestamp in the filename (no stat per file).
 * `before` is a snapshot's name (even one since deleted) or a timestamp.
 */
export async function listSnapshots(dir: string, limit: number, before?: string): Promise<SnapshotList> {
  let names: string[];
  try {
    names = await readdir(dir);
  } catch (err) {
    if ((err as NodeJS.ErrnoException).code === "ENOENT") return { snapshots: [], oldest: null };
    throw err;
  }
  const all = names.map(parse).filter((s): s is Snapshot => s !== null).sort(compare);
  const last = all.at(-1);
  const cursor = before ? parse(before) : null;
  const matching = all.filter((s) => (cursor ? compare(s, cursor) > 0 : !before || s.takenAt < before));
  return {
    snapshots: matching.slice(0, limit),
    oldest: last ? { name: last.name, takenAt: last.takenAt } : null,
  };
}

/** Delete this app's snapshots older than `maxAgeDays`. Returns how many were deleted. */
export async function pruneSnapshots(dir: string, maxAgeDays: number): Promise<number> {
  if (maxAgeDays <= 0) return 0;
  let names: string[];
  try {
    names = await readdir(dir);
  } catch (err) {
    if ((err as NodeJS.ErrnoException).code === "ENOENT") return 0;
    throw err;
  }
  const cutoff = Date.now() - maxAgeDays * 86_400_000;
  let deleted = 0;
  for (const name of names) {
    if (!NAME_RE.test(name)) continue;
    const file = path.join(dir, name);
    try {
      if ((await stat(file)).mtimeMs < cutoff) {
        await unlink(file);
        deleted++;
      }
    } catch {
      // Already gone, or not ours to delete: skip it and keep pruning the rest.
    }
  }
  return deleted;
}

/** True for names this app creates. Rejects anything with a path in it. */
export function isSnapshotName(name: string): boolean {
  return NAME_RE.test(name);
}

/**
 * Delete one snapshot by name. Returns false if it doesn't exist.
 * Throws on names that aren't snapshot filenames, so a request can't reach other files.
 */
export async function deleteSnapshot(dir: string, name: string): Promise<boolean> {
  if (!isSnapshotName(name)) throw new Error(`not a snapshot name: ${name}`);
  try {
    await unlink(path.join(dir, name));
    return true;
  } catch (err) {
    if ((err as NodeJS.ErrnoException).code === "ENOENT") return false;
    throw err;
  }
}
