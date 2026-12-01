import { useCallback, useEffect, useState, useSyncExternalStore } from "react";
import type { Snapshot } from "@homeserver/shared";
import { api } from "../api";
import { usePageVisible } from "../hooks";
import { useTabActive } from "../tabs";
import { formatDateTime, formatDay } from "../format";
import { SnapshotFeed } from "../snapshotFeed";
import { ConfirmButton } from "./ConfirmButton";
import { Icon } from "./LiveView";

const KIND_LABEL: Record<Snapshot["kind"], string> = {
  timelapse: "Timelapse",
  manual: "Snapshot",
  motion: "Motion",
};

const ICONS = {
  refresh: "M20 11a8 8 0 1 0-2.3 5.7M20 4v7h-7",
  trash: "M4 7h16M10 11v6M14 11v6M6 7l1 13h10l1-13M9 7V4h6v3",
  check: "M5 12l5 5L20 7",
  select: "M9 11l3 3 8-8M20 12v7a1 1 0 0 1-1 1H5a1 1 0 0 1-1-1V5a1 1 0 0 1 1-1h11",
};

interface Props {
  /** How often to check for new snapshots. */
  refreshMs: number;
}

export function Gallery({ refreshMs }: Props) {
  const pageVisible = usePageVisible();
  const tabActive = useTabActive();
  const visible = pageVisible && tabActive;
  const [feed] = useState(() => new SnapshotFeed(api));
  const { snapshots, hasMore } = useSyncExternalStore(feed.subscribe, feed.getState);
  const [loading, setLoading] = useState(true);
  const [error, setError] = useState<string | null>(null);
  const [notice, setNotice] = useState<{ text: string; error?: boolean } | null>(null);
  // By name, not position: new photos arriving at the top shift every position.
  const [openName, setOpenName] = useState<string | null>(null);
  const openIndex = openName === null ? -1 : snapshots.findIndex((s) => s.name === openName);
  const [selecting, setSelecting] = useState(false);
  const [marked, setMarked] = useState<Set<string>>(new Set());
  // Ignore marks on photos that have since been pruned or deleted elsewhere.
  const selected = new Set(snapshots.map((s) => s.name).filter((n) => marked.has(n)));
  const [deleting, setDeleting] = useState(false);

  const refresh = useCallback(async () => {
    try {
      await feed.refresh();
      setError(null);
    } catch (err) {
      setError((err as Error).message);
    } finally {
      setLoading(false);
    }
  }, [feed]);

  useEffect(() => {
    if (!visible) return;
    void refresh();
    const timer = setInterval(refresh, refreshMs);
    return () => clearInterval(timer);
  }, [visible, refresh, refreshMs]);

  useEffect(() => {
    if (!notice) return;
    const timer = setTimeout(() => setNotice(null), 3_000);
    return () => clearTimeout(timer);
  }, [notice]);

  // Escape leaves select mode (the lightbox handles Escape itself when open).
  useEffect(() => {
    if (!selecting || openIndex !== -1) return;
    const onKey = (e: KeyboardEvent) => e.key === "Escape" && exitSelecting();
    window.addEventListener("keydown", onKey);
    return () => window.removeEventListener("keydown", onKey);
  }, [selecting, openIndex]);

  const loadMore = async () => {
    setLoading(true);
    try {
      await feed.loadMore();
      setError(null);
    } catch (err) {
      setError((err as Error).message);
    } finally {
      setLoading(false);
    }
  };

  /** Delete on the server, then drop from the list. Returns true on success. */
  const deleteNames = async (names: string[]): Promise<boolean> => {
    setDeleting(true);
    try {
      const count = await feed.delete(names);
      setNotice({ text: `Deleted ${count} photo${count === 1 ? "" : "s"}` });
      return true;
    } catch (err) {
      setNotice({ text: `Couldn't delete: ${(err as Error).message}`, error: true });
      return false;
    } finally {
      setDeleting(false);
      void refresh();
    }
  };

  const deleteSelected = async () => {
    if (await deleteNames([...selected])) exitSelecting();
  };

  const deleteOpen = async (index: number) => {
    const snapshot = snapshots[index];
    if (!snapshot) return;
    // Move on to the next older photo, or the next newer one at the end of the list.
    const next = snapshots[index + 1] ?? snapshots[index - 1];
    if (await deleteNames([snapshot.name])) {
      // Unless the viewer has been moved or closed in the meantime.
      setOpenName((open) => (open === snapshot.name ? (next?.name ?? null) : open));
    }
  };

  const exitSelecting = () => {
    setSelecting(false);
    setMarked(new Set());
  };

  const toggle = (names: string[], on?: boolean) =>
    setMarked((current) => {
      const next = new Set(current);
      const select = on ?? !names.every((n) => next.has(n));
      for (const n of names) {
        if (select) next.add(n);
        else next.delete(n);
      }
      return next;
    });

  // Group consecutive snapshots by day (the list is already newest-first).
  const groups: { day: string; items: { snapshot: Snapshot; index: number }[] }[] = [];
  snapshots.forEach((snapshot, index) => {
    const day = formatDay(snapshot.takenAt);
    const last = groups.at(-1);
    if (last?.day === day) last.items.push({ snapshot, index });
    else groups.push({ day, items: [{ snapshot, index }] });
  });

  const allSelected = snapshots.length > 0 && selected.size === snapshots.length;

  return (
    <section className="card gallery">
      <header className="gallery__header">
        {selecting ? (
          <>
            <h2>{selected.size} selected</h2>
            <div className="gallery__tools">
              <button
                type="button"
                className="btn btn--ghost"
                onClick={() => toggle(snapshots.map((s) => s.name), !allSelected)}
                disabled={snapshots.length === 0}
              >
                {allSelected ? "Clear" : "Select all"}
              </button>
              <ConfirmButton
                className="btn"
                disabled={selected.size === 0 || deleting}
                onConfirm={() => void deleteSelected()}
                confirmLabel={<>Delete {selected.size}? Click again</>}
              >
                <Icon path={ICONS.trash} />
                {deleting ? "Deleting…" : "Delete"}
              </ConfirmButton>
              <button type="button" className="btn btn--ghost" onClick={exitSelecting}>
                Done
              </button>
            </div>
          </>
        ) : (
          <>
            <h2>Snapshots</h2>
            <div className="gallery__tools">
              <button
                type="button"
                className="btn btn--ghost"
                onClick={() => setSelecting(true)}
                disabled={snapshots.length === 0}
              >
                <Icon path={ICONS.select} />
                Select
              </button>
              <button type="button" className="btn btn--ghost" onClick={() => void refresh()} title="Refresh">
                <Icon path={ICONS.refresh} />
                Refresh
              </button>
            </div>
          </>
        )}
      </header>

      {notice && (
        <p className={`gallery__note${notice.error ? " gallery__note--error" : ""}`} role="status">
          {notice.text}
        </p>
      )}
      {error && <p className="gallery__note gallery__note--error">Couldn't load snapshots: {error}</p>}
      {!error && !loading && snapshots.length === 0 && (
        <p className="gallery__note">No snapshots yet. The timelapse saves them automatically, or press Snapshot.</p>
      )}

      {groups.map((group) => {
        const names = group.items.map((i) => i.snapshot.name);
        const daySelected = names.every((n) => selected.has(n));
        return (
          <div key={group.day} className="gallery__day">
            <div className="gallery__day-header">
              <h3>{group.day}</h3>
              {selecting && (
                <button type="button" className="link-btn" onClick={() => toggle(names)}>
                  {daySelected ? "Deselect day" : "Select day"}
                </button>
              )}
            </div>
            <ul className="gallery__grid">
              {group.items.map(({ snapshot, index }) => {
                const isSelected = selected.has(snapshot.name);
                return (
                  <li key={snapshot.name}>
                    <button
                      type="button"
                      className={`thumb${isSelected ? " thumb--selected" : ""}`}
                      onClick={() => (selecting ? toggle([snapshot.name]) : setOpenName(snapshot.name))}
                      aria-pressed={selecting ? isSelected : undefined}
                    >
                      <img
                        src={snapshot.thumbUrl}
                        // If the thumbnail can't be made, show the photo itself.
                        onError={(e) => {
                          if (!e.currentTarget.src.endsWith(snapshot.url)) e.currentTarget.src = snapshot.url;
                        }}
                        alt={`${KIND_LABEL[snapshot.kind]} at ${formatDateTime(snapshot.takenAt)}`}
                        loading="lazy"
                        decoding="async"
                      />
                      {selecting && (
                        <span className="thumb__check" aria-hidden>
                          {isSelected && <Icon path={ICONS.check} />}
                        </span>
                      )}
                      <span className="thumb__caption">
                        <span>
                          {new Date(snapshot.takenAt).toLocaleTimeString([], { hour: "numeric", minute: "2-digit" })}
                        </span>
                        {snapshot.kind !== "timelapse" && <span className="tag">{KIND_LABEL[snapshot.kind]}</span>}
                      </span>
                    </button>
                  </li>
                );
              })}
            </ul>
          </div>
        );
      })}

      {hasMore && snapshots.length > 0 && (
        <div className="gallery__more">
          <button type="button" className="btn" onClick={loadMore} disabled={loading}>
            {loading ? "Loading…" : "Load older"}
          </button>
        </div>
      )}

      {snapshots[openIndex] && (
        <Lightbox
          snapshot={snapshots[openIndex]}
          position={`${openIndex + 1} of ${snapshots.length}`}
          deleting={deleting}
          onDelete={() => void deleteOpen(openIndex)}
          onClose={() => setOpenName(null)}
          onNewer={openIndex > 0 ? () => setOpenName(snapshots[openIndex - 1]!.name) : undefined}
          onOlder={openIndex < snapshots.length - 1 ? () => setOpenName(snapshots[openIndex + 1]!.name) : undefined}
        />
      )}
    </section>
  );
}

interface LightboxProps {
  snapshot: Snapshot;
  position: string;
  deleting: boolean;
  onDelete: () => void;
  onClose: () => void;
  onNewer?: () => void;
  onOlder?: () => void;
}

function Lightbox({ snapshot, position, deleting, onDelete, onClose, onNewer, onOlder }: LightboxProps) {
  useEffect(() => {
    const onKey = (e: KeyboardEvent) => {
      if (e.key === "Escape") onClose();
      else if (e.key === "ArrowLeft") onNewer?.();
      else if (e.key === "ArrowRight") onOlder?.();
    };
    window.addEventListener("keydown", onKey);
    return () => window.removeEventListener("keydown", onKey);
  }, [onClose, onNewer, onOlder]);

  return (
    <div className="lightbox" role="dialog" aria-modal="true" aria-label="Snapshot viewer" onClick={onClose}>
      <figure onClick={(e) => e.stopPropagation()}>
        <img src={snapshot.url} alt="" />
        <figcaption>
          <span>
            {KIND_LABEL[snapshot.kind]} · {formatDateTime(snapshot.takenAt)}
            <span className="lightbox__position">{position}</span>
          </span>
          <span className="lightbox__actions">
            <button type="button" className="btn btn--ghost" onClick={onNewer} disabled={!onNewer} aria-label="Newer">
              <Icon path="M15 18l-6-6 6-6" />
            </button>
            <button type="button" className="btn btn--ghost" onClick={onOlder} disabled={!onOlder} aria-label="Older">
              <Icon path="M9 18l6-6-6-6" />
            </button>
            <a className="btn btn--ghost" href={snapshot.url} download={snapshot.name}>
              <Icon path="M12 4v11M7 10l5 5 5-5M5 20h14" />
              Download
            </a>
            {/* key resets the confirm state when moving to another photo */}
            <ConfirmButton
              key={snapshot.name}
              className="btn btn--ghost"
              disabled={deleting}
              onConfirm={onDelete}
              confirmLabel="Delete? Click again"
            >
              <Icon path={ICONS.trash} />
              Delete
            </ConfirmButton>
            <button type="button" className="btn btn--ghost" onClick={onClose} aria-label="Close">
              <Icon path="M6 6l12 12M18 6L6 18" />
            </button>
          </span>
        </figcaption>
      </figure>
    </div>
  );
}
