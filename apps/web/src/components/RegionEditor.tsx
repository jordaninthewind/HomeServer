import { useRef, useState, type PointerEvent } from "react";
import type { Region } from "@homeserver/shared";
import { DETECTOR_FRAME_URL } from "../api";

/** Shows just `region` of an image, using it as a CSS background. */
export function RegionCrop({ src, region, aspect, label }: { src: string; region: Region; aspect: number; label: string }) {
  const pos = (start: number, size: number) => (size >= 1 ? 0 : (start / (1 - size)) * 100);
  return (
    <div
      className="crop"
      role="img"
      aria-label={label}
      style={{
        backgroundImage: `url("${src}")`,
        backgroundSize: `${100 / region.width}% ${100 / region.height}%`,
        backgroundPosition: `${pos(region.x, region.width)}% ${pos(region.y, region.height)}%`,
        aspectRatio: `${region.width * aspect} / ${region.height}`,
      }}
    />
  );
}

interface Props {
  region: Region | null;
  /** Frame width / height. */
  aspect: number;
  onSave: (region: Region) => Promise<void>;
}

const clamp01 = (v: number) => Math.min(Math.max(v, 0), 1);
const pct = (v: number) => `${v * 100}%`;

/** A still of the current frame; drag on it to draw the area to watch. */
export function RegionEditor({ region, aspect, onSave }: Props) {
  const canvasRef = useRef<HTMLDivElement>(null);
  const start = useRef<{ x: number; y: number } | null>(null);
  const [frameKey, setFrameKey] = useState(() => Date.now());
  const [frameError, setFrameError] = useState(false);
  const [draft, setDraft] = useState<Region | null>(null);
  const [saving, setSaving] = useState(false);
  const [error, setError] = useState<string | null>(null);

  const point = (e: PointerEvent) => {
    const rect = canvasRef.current!.getBoundingClientRect();
    return { x: clamp01((e.clientX - rect.left) / rect.width), y: clamp01((e.clientY - rect.top) / rect.height) };
  };

  const onPointerDown = (e: PointerEvent<HTMLDivElement>) => {
    if (e.button !== 0) return;
    e.currentTarget.setPointerCapture(e.pointerId);
    start.current = point(e);
    setError(null);
  };

  const onPointerMove = (e: PointerEvent<HTMLDivElement>) => {
    if (!start.current) return;
    const p = point(e);
    const s = start.current;
    setDraft({
      x: Math.min(s.x, p.x),
      y: Math.min(s.y, p.y),
      width: Math.abs(p.x - s.x),
      height: Math.abs(p.y - s.y),
    });
  };

  const onPointerUp = () => {
    start.current = null;
    // A click rather than a drag: ignore it.
    setDraft((d) => (d && (d.width < 0.01 || d.height < 0.01) ? null : d));
  };

  const save = async () => {
    if (!draft) return;
    setSaving(true);
    setError(null);
    try {
      await onSave(draft);
      setDraft(null);
    } catch (err) {
      setError((err as Error).message);
    } finally {
      setSaving(false);
    }
  };

  const shown = draft ?? region;

  return (
    <div className="region-editor">
      <div
        ref={canvasRef}
        className="region-editor__canvas"
        style={{ aspectRatio: String(aspect) }}
        onPointerDown={onPointerDown}
        onPointerMove={onPointerMove}
        onPointerUp={onPointerUp}
        onPointerCancel={onPointerUp}
      >
        <img
          src={`${DETECTOR_FRAME_URL}?t=${frameKey}`}
          alt="Current camera frame"
          draggable={false}
          onLoad={() => setFrameError(false)}
          onError={() => setFrameError(true)}
        />
        {frameError && <div className="live__overlay">No camera frame right now</div>}
        {shown && (
          <div
            className={`region-editor__box${draft ? " region-editor__box--draft" : ""}`}
            style={{ left: pct(shown.x), top: pct(shown.y), width: pct(shown.width), height: pct(shown.height) }}
          />
        )}
      </div>
      <div className="region-editor__bar">
        <span className="field__label">
          {error ? <span className="text-error">{error}</span>
            : draft ? "Save to use this area. References are re-measured."
            : region ? "Drag on the image to change the area."
            : "Drag on the image to mark where the car shows."}
        </span>
        <div className="live__actions">
          <button type="button" className="btn btn--ghost" onClick={() => setFrameKey(Date.now())}>
            Refresh image
          </button>
          {draft && (
            <>
              <button type="button" className="btn" onClick={() => setDraft(null)} disabled={saving}>
                Cancel
              </button>
              <button type="button" className="btn btn--primary" onClick={() => void save()} disabled={saving}>
                {saving ? "Saving…" : "Save area"}
              </button>
            </>
          )}
        </div>
      </div>
    </div>
  );
}
