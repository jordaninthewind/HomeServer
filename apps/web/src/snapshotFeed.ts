import type { DeleteSnapshotsResponse, Snapshot, SnapshotList } from "@homeserver/shared";

export const PAGE_SIZE = 24;
/** Page size when catching up after an absence (the server's maximum). */
const CATCH_UP_PAGE = 200;
/** Give up catching up after this many pages and start the list over instead. */
const CATCH_UP_PAGES = 5;
/** The server's limit on names in one delete request. */
export const DELETE_BATCH = 500;

export interface SnapshotApi {
  snapshots(limit: number, before?: string): Promise<SnapshotList>;
  deleteSnapshots(names: string[]): Promise<DeleteSnapshotsResponse>;
}

export interface FeedState {
  /** Newest first, with no gaps: every snapshot between the first and the last is here. */
  snapshots: Snapshot[];
  hasMore: boolean;
}

type Position = Pick<Snapshot, "name" | "takenAt">;

/** Newest first. The name breaks ties, in the same order as the server. */
function compare(a: Position, b: Position): number {
  if (a.takenAt !== b.takenAt) return a.takenAt < b.takenAt ? 1 : -1;
  return a.name < b.name ? 1 : a.name > b.name ? -1 : 0;
}

/** The gallery's list of snapshots, kept in step with the server. */
export class SnapshotFeed {
  private state: FeedState = { snapshots: [], hasMore: false };
  private oldest: Position | null = null;
  private readonly listeners = new Set<() => void>();
  /** Names deleted here, so a response from before the delete can't bring them back. */
  private readonly deleted = new Set<string>();
  /** Loads run one at a time: each builds on the list the one before left. */
  private queue: Promise<unknown> = Promise.resolve();
  private refreshing: Promise<void> | null = null;

  constructor(private readonly api: SnapshotApi) {}

  readonly getState = (): FeedState => this.state;

  readonly subscribe = (listener: () => void): (() => void) => {
    this.listeners.add(listener);
    return () => this.listeners.delete(listener);
  };

  /** Bring the list up to date, keeping any older pages already loaded. */
  refresh(): Promise<void> {
    this.refreshing ??= this.enqueue(() => this.catchUp()).finally(() => (this.refreshing = null));
    return this.refreshing;
  }

  /** Add the next page of older snapshots. */
  loadMore(): Promise<void> {
    return this.enqueue(async () => {
      const last = this.state.snapshots.at(-1);
      if (!last) return;
      const { snapshots, oldest } = await this.api.snapshots(PAGE_SIZE, last.name);
      this.commit([...this.state.snapshots, ...snapshots], oldest);
    });
  }

  /** Delete on the server, then drop from the list. Returns how many were deleted. */
  async delete(names: string[]): Promise<number> {
    let count = 0;
    for (let i = 0; i < names.length; i += DELETE_BATCH) {
      const { deleted, missing } = await this.api.deleteSnapshots(names.slice(i, i + DELETE_BATCH));
      count += deleted.length;
      for (const name of [...deleted, ...missing]) this.deleted.add(name);
      // After each batch, so the list is right even if a later one fails.
      this.commit(this.state.snapshots, this.oldest);
    }
    return count;
  }

  private async catchUp(): Promise<void> {
    const newest = this.state.snapshots[0];
    const fetched: Snapshot[] = [];
    let connected = false;
    let oldest: Position | null = null;
    for (let page = 0; page < CATCH_UP_PAGES; page++) {
      const list = await this.api.snapshots(page === 0 ? PAGE_SIZE : CATCH_UP_PAGE, fetched.at(-1)?.name);
      fetched.push(...list.snapshots);
      oldest = list.oldest;
      const last = fetched.at(-1);
      const reachedEnd = list.snapshots.length === 0 || last?.name === oldest?.name;
      // Keep going until the new pages meet what's already loaded; otherwise there'd be a gap.
      connected = reachedEnd || (!!last && !!newest && compare(last, newest) >= 0);
      if (connected || !newest) break;
    }
    const last = fetched.at(-1);
    // Within the fetched range the server's answer is complete, so anything it lacks is gone.
    const older = connected && last ? this.state.snapshots.filter((s) => compare(s, last) > 0) : [];
    // Catch-up pages are large: don't let them extend the list further back than it already went.
    const tail = this.state.snapshots.at(-1);
    const wanted = connected && tail ? fetched.filter((s, i) => i < PAGE_SIZE || compare(s, tail) <= 0) : fetched;
    this.commit([...wanted, ...older], oldest);
  }

  private commit(snapshots: Snapshot[], oldest: Position | null): void {
    this.oldest = oldest;
    // Anything past the server's oldest snapshot has been pruned.
    const kept = snapshots.filter((s) => !this.deleted.has(s.name) && oldest !== null && compare(s, oldest) <= 0);
    const last = kept.at(-1);
    this.state = { snapshots: kept, hasMore: !!last && last.name !== oldest?.name };
    for (const listener of this.listeners) listener();
  }

  private enqueue<T>(fn: () => Promise<T>): Promise<T> {
    const run = this.queue.then(fn);
    this.queue = run.catch(() => {});
    return run;
  }
}
