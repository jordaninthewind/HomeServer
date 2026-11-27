import { useCallback, useEffect, useState } from "react";
import type { Snapshot } from "@homeserver/shared";
import { api } from "../api";
import { usePageVisible } from "../hooks";
import { formatDateTime, formatDay } from "../format";
import { Icon } from "./LiveView";

const PAGE_SIZE = 24;
const REFRESH_MS = 60_000;

const KIND_LABEL: Record<Snapshot["kind"], string> = {
  timelapse: "Timelapse",
  manual: "Snapshot",
  motion: "Motion",
};

interface Props {
  /** A snapshot just taken from the live view, to show without waiting for a refresh. */
  latest: Snapshot | null;
}

export function Gallery({ latest }: Props) {
  const visible = usePageVisible();
  const [snapshots, setSnapshots] = useState<Snapshot[]>([]);
  const [hasMore, setHasMore] = useState(false);
  const [loading, setLoading] = useState(true);
  const [error, setError] = useState<string | null>(null);
  const [openIndex, setOpenIndex] = useState<number | null>(null);

  // Fetch the newest page, keeping any older pages already loaded.
  const refresh = useCallback(async () => {
    try {
      const { snapshots: newest } = await api.snapshots(PAGE_SIZE);
      setSnapshots((current) => mergeNewest(newest, current));
      setHasMore((more) => more || newest.length === PAGE_SIZE);
      setError(null);
    } catch (err) {
      setError((err as Error).message);
    } finally {
      setLoading(false);
    }
  }, []);

  useEffect(() => {
    if (!visible) return;
    void refresh();
    const timer = setInterval(refresh, REFRESH_MS);
    return () => clearInterval(timer);
  }, [visible, refresh]);

  useEffect(() => {
    if (latest) setSnapshots((current) => mergeNewest([latest], current));
  }, [latest]);

  const loadMore = async () => {
    const oldest = snapshots.at(-1);
    if (!oldest) return;
    setLoading(true);
    try {
      const { snapshots: older } = await api.snapshots(PAGE_SIZE, oldest.takenAt);
      setSnapshots((current) => [...current, ...older.filter((s) => !current.some((c) => c.name === s.name))]);
      setHasMore(older.length === PAGE_SIZE);
    } catch (err) {
      setError((err as Error).message);
    } finally {
      setLoading(false);
    }
  };

  // Group consecutive snapshots by day (the list is already newest-first).
  const groups: { day: string; items: { snapshot: Snapshot; index: number }[] }[] = [];
  snapshots.forEach((snapshot, index) => {
    const day = formatDay(snapshot.takenAt);
    const last = groups.at(-1);
    if (last?.day === day) last.items.push({ snapshot, index });
    else groups.push({ day, items: [{ snapshot, index }] });
  });

  return (
    <section className="card gallery">
      <header className="gallery__header">
        <h2>Snapshots</h2>
        <button type="button" className="btn btn--ghost" onClick={() => void refresh()} title="Refresh">
          <Icon path="M20 11a8 8 0 1 0-2.3 5.7M20 4v7h-7" />
          Refresh
        </button>
      </header>

      {error && <p className="gallery__note gallery__note--error">Couldn't load snapshots: {error}</p>}
      {!error && !loading && snapshots.length === 0 && (
        <p className="gallery__note">No snapshots yet. The timelapse saves one every minute, or press Snapshot.</p>
      )}

      {groups.map((group) => (
        <div key={group.day} className="gallery__day">
          <h3>{group.day}</h3>
          <ul className="gallery__grid">
            {group.items.map(({ snapshot, index }) => (
              <li key={snapshot.name}>
                <button type="button" className="thumb" onClick={() => setOpenIndex(index)}>
                  <img src={snapshot.url} alt={`${KIND_LABEL[snapshot.kind]} at ${formatDateTime(snapshot.takenAt)}`}
                    loading="lazy" decoding="async" />
                  <span className="thumb__caption">
                    <span>{new Date(snapshot.takenAt).toLocaleTimeString([], { hour: "numeric", minute: "2-digit" })}</span>
                    {snapshot.kind !== "timelapse" && <span className="tag">{KIND_LABEL[snapshot.kind]}</span>}
                  </span>
                </button>
              </li>
            ))}
          </ul>
        </div>
      ))}

      {hasMore && snapshots.length > 0 && (
        <div className="gallery__more">
          <button type="button" className="btn" onClick={loadMore} disabled={loading}>
            {loading ? "Loading…" : "Load older"}
          </button>
        </div>
      )}

      {openIndex !== null && snapshots[openIndex] && (
        <Lightbox
          snapshot={snapshots[openIndex]}
          position={`${openIndex + 1} of ${snapshots.length}`}
          onClose={() => setOpenIndex(null)}
          onNewer={openIndex > 0 ? () => setOpenIndex(openIndex - 1) : undefined}
          onOlder={openIndex < snapshots.length - 1 ? () => setOpenIndex(openIndex + 1) : undefined}
        />
      )}
    </section>
  );
}

function mergeNewest(newest: Snapshot[], current: Snapshot[]): Snapshot[] {
  const seen = new Set(newest.map((s) => s.name));
  return [...newest, ...current.filter((s) => !seen.has(s.name))].sort((a, b) =>
    a.takenAt < b.takenAt ? 1 : a.takenAt > b.takenAt ? -1 : 0,
  );
}

interface LightboxProps {
  snapshot: Snapshot;
  position: string;
  onClose: () => void;
  onNewer?: () => void;
  onOlder?: () => void;
}

function Lightbox({ snapshot, position, onClose, onNewer, onOlder }: LightboxProps) {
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
            <button type="button" className="btn btn--ghost" onClick={onClose} aria-label="Close">
              <Icon path="M6 6l12 12M18 6L6 18" />
            </button>
          </span>
        </figcaption>
      </figure>
    </div>
  );
}
