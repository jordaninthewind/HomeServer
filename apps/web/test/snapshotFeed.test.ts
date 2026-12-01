import assert from "node:assert/strict";
import { test } from "node:test";
import type { Snapshot } from "@homeserver/shared";
import { DELETE_BATCH, PAGE_SIZE, SnapshotFeed } from "../src/snapshotFeed";

/** A server holding snapshots 0..n-1, where a higher number is newer. */
function fakeServer(count: number) {
  const make = (n: number): Snapshot => {
    const name = `s${String(n).padStart(5, "0")}`;
    return { name, url: "", thumbUrl: "", kind: "timelapse", takenAt: name };
  };
  const server = {
    items: Array.from({ length: count }, (_, i) => make(i)).reverse(),
    requests: 0,
    deleteSizes: [] as number[],
    failDeleteAt: -1,
    /** Awaited before a list response is delivered, after its contents are fixed. */
    hold: null as Promise<void> | null,
    add(n: number) {
      for (let i = 0; i < n; i++) server.items.unshift(make(next++));
    },
    prune(n: number) {
      server.items = server.items.slice(0, server.items.length - n);
    },
    names: () => server.items.map((s) => s.name),
    async snapshots(limit: number, before?: string) {
      server.requests++;
      const list = {
        snapshots: server.items.filter((s) => !before || s.name < before).slice(0, limit),
        oldest: server.items.at(-1) ?? null,
      };
      await server.hold;
      return list;
    },
    async deleteSnapshots(names: string[]) {
      if (server.deleteSizes.length === server.failDeleteAt) throw new Error("boom");
      server.deleteSizes.push(names.length);
      const deleted = names.filter((n) => server.names().includes(n));
      server.items = server.items.filter((s) => !deleted.includes(s.name));
      return { deleted, missing: names.filter((n) => !deleted.includes(n)) };
    },
  };
  let next = count;
  const feed = new SnapshotFeed(server);
  const names = () => feed.getState().snapshots.map((s) => s.name);
  const loadAll = async () => {
    await feed.refresh();
    while (feed.getState().hasMore) await feed.loadMore();
  };
  return { server, feed, names, loadAll };
}

for (const missed of [1, PAGE_SIZE - 1, PAGE_SIZE, PAGE_SIZE + 1, 300, 800]) {
  test(`no gap after missing ${missed} photos, and older pages stay loaded`, async () => {
    const { server, feed, names } = fakeServer(200);
    await feed.refresh();
    await feed.loadMore();
    server.add(missed);
    await feed.refresh();
    assert.deepEqual(names(), server.names().slice(0, missed + 2 * PAGE_SIZE));
  });
}

test("after a very long absence the list starts over, still without a gap", async () => {
  const { server, feed, names } = fakeServer(50);
  await feed.refresh();
  server.add(5_000);
  await feed.refresh();
  assert.deepEqual(names(), server.names().slice(0, names().length));
  assert.equal(feed.getState().hasMore, true);
  await feed.loadMore();
  assert.deepEqual(names(), server.names().slice(0, names().length));
});

test("the first load and an ordinary refresh take one request", async () => {
  const { server, feed } = fakeServer(200);
  await feed.refresh();
  server.add(1);
  await feed.refresh();
  assert.equal(server.requests, 2);
});

for (const count of [0, 1, PAGE_SIZE, 2 * PAGE_SIZE, 2 * PAGE_SIZE + 1]) {
  test(`hasMore is right with ${count} photos, and stays right after a refresh`, async () => {
    const { server, feed, names, loadAll } = fakeServer(count);
    await feed.refresh();
    assert.equal(feed.getState().hasMore, count > PAGE_SIZE);
    await loadAll();
    await feed.refresh();
    assert.equal(feed.getState().hasMore, false);
    assert.deepEqual(names(), server.names());
  });
}

test("pruned photos disappear", async () => {
  const { server, feed, names, loadAll } = fakeServer(100);
  await loadAll();
  server.prune(30);
  await feed.refresh();
  assert.deepEqual(names(), server.names());
  server.prune(70);
  await feed.refresh();
  assert.deepEqual(names(), []);
  assert.equal(feed.getState().hasMore, false);
});

test("photos deleted elsewhere disappear from the refreshed range", async () => {
  const { server, feed, names } = fakeServer(100);
  await feed.refresh();
  server.items.splice(0, 3); // including the newest
  await feed.refresh();
  assert.ok(names().every((n) => server.names().includes(n)));
  assert.deepEqual(names(), server.names().slice(0, names().length));
});

test("large deletes are split into requests the server accepts", async () => {
  const { server, feed, names, loadAll } = fakeServer(1_203);
  await loadAll();
  assert.equal(await feed.delete(names()), 1_203);
  assert.deepEqual(server.deleteSizes, [DELETE_BATCH, DELETE_BATCH, 203]);
  assert.deepEqual(names(), []);
});

test("if a later batch fails, the list still drops what was deleted", async () => {
  const { server, feed, names, loadAll } = fakeServer(700);
  await loadAll();
  server.failDeleteAt = 1;
  await assert.rejects(feed.delete(names()));
  assert.equal(names().length, 200);
  assert.deepEqual(names(), server.names());
});

test("a response from before a delete doesn't bring the photo back", async () => {
  const { server, feed, names } = fakeServer(10);
  await feed.refresh();
  let release = () => {};
  server.hold = new Promise((r) => (release = r));
  const refreshing = feed.refresh();
  await new Promise((r) => setImmediate(r));
  const [first] = names();
  await feed.delete([first!]);
  release();
  await refreshing;
  assert.deepEqual(names(), server.names());
});

test("overlapping loads don't leave gaps or duplicates", async () => {
  const { server, feed, names } = fakeServer(300);
  await feed.refresh();
  server.add(60);
  await Promise.all([feed.loadMore(), feed.refresh(), feed.loadMore(), feed.refresh()]);
  assert.deepEqual(names(), server.names().slice(0, names().length));
  assert.equal(names().length, 60 + 3 * PAGE_SIZE);
});

test("a failed load doesn't block later ones", async () => {
  const { server, feed, names } = fakeServer(5);
  server.hold = Promise.reject(new Error("offline"));
  await assert.rejects(feed.refresh());
  server.hold = null;
  await feed.refresh();
  assert.deepEqual(names(), server.names());
});
