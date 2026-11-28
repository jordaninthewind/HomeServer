import { useEffect, useMemo, useState } from "react";
import type { DetectorReference, DetectorResponse, Region, Snapshot } from "@homeserver/shared";
import { api, DETECTOR_FRAME_URL } from "../api";
import type { DetectorState } from "../hooks";
import { useNow } from "../hooks";
import { useTabActive } from "../tabs";
import { formatDateTime, formatDuration, formatTime } from "../format";
import { ConfirmButton } from "./ConfirmButton";
import { RegionCrop, RegionEditor } from "./RegionEditor";

const SUGGESTED_LABELS = ["Our car", "Neighbor's car", "Empty"];

export function stateName(kind: DetectorResponse["status"]["kind"], label: string | null): string {
  if (kind === "match") return label ?? "";
  if (kind === "unknown") return "Not recognized";
  if (kind === "offline") return "Camera offline";
  return "Not set up";
}

interface Props {
  detector: DetectorState;
  /** Frame width / height. */
  aspect: number;
}

export function ParkingPanel({ detector, aspect }: Props) {
  const { data, error, refresh } = detector;
  const now = useNow(10_000);
  const [setup, setSetup] = useState(false);

  const status = data?.status;
  const configured = !!data && status?.kind !== "unconfigured";
  const title = status ? stateName(status.kind, status.label) : error ? "Can't reach the server" : "Loading…";
  const since = status?.since ? Date.parse(status.since) : null;

  return (
    <section className="card spot">
      <div className="spot__header">
        <div className="spot__state">
          <span
            className={`spot__swatch${status?.swatch ? "" : " spot__swatch--empty"}`}
            style={status?.swatch ? { background: status.swatch } : undefined}
            title={status?.swatch ? `Current colour ${status.swatch}` : undefined}
          />
          <div>
            <p className="spot__eyebrow">Parking spot</p>
            <h2 className={`spot__title spot__title--${status?.kind ?? "loading"}`} aria-live="polite">{title}</h2>
            {since !== null && configured && (
              <p className="panel__status">
                For {formatDuration(now.getTime() - since)} · since {formatTime(new Date(since))}
              </p>
            )}
            {data && !configured && !setup && (
              <p className="panel__status">Mark the area to watch, then save a reference for each state.</p>
            )}
          </div>
        </div>
        <button type="button" className={`btn${setup ? " btn--primary" : ""}`} onClick={() => setSetup((s) => !s)}>
          {setup ? "Done" : configured ? "Edit setup" : "Set up"}
        </button>
      </div>

      {!setup && data && data.history.length > 1 && (
        <ol className="spot__history">
          {data.history.slice(1, 6).map((h) => (
            <li key={h.at}>
              <span>{stateName(h.kind, h.label)}</span>
              <span className="spot__history-time">{formatDateTime(h.at)}</span>
            </li>
          ))}
        </ol>
      )}

      {setup && data && <DetectorSetup data={data} aspect={aspect} refresh={refresh} />}
    </section>
  );
}

function DetectorSetup({ data, aspect, refresh }: { data: DetectorResponse; aspect: number; refresh: () => Promise<void> }) {
  const saveRegion = async (region: Region) => {
    await api.updateDetector({ region });
    await refresh();
  };

  const scores = new Map(data.status.scores.map((s) => [s.id, s.distance]));
  const bestId = data.status.scores[0]?.id;
  const references = [...data.references].sort((a, b) => a.label.localeCompare(b.label) || a.createdAt.localeCompare(b.createdAt));

  return (
    <div className="spot__setup">
      <div className="spot__step">
        <h3>1. Area to watch</h3>
        <RegionEditor region={data.region} aspect={aspect} onSave={saveRegion} />
      </div>

      <div className="spot__step">
        <h3>2. References</h3>
        <p className="panel__status">
          Save what the area looks like in each state. Add more than one for a state if it looks different at times;
          the closest reference wins.
        </p>
        {data.region ? (
          <>
            <AddReference region={data.region} aspect={aspect} labels={data.references.map((r) => r.label)} refresh={refresh} />
            {references.length > 0 && (
              <ul className="refs">
                {references.map((ref) => (
                  <ReferenceItem
                    key={ref.id}
                    reference={ref}
                    region={data.region!}
                    aspect={aspect}
                    distance={scores.get(ref.id)}
                    best={ref.id === bestId}
                    refresh={refresh}
                  />
                ))}
              </ul>
            )}
          </>
        ) : (
          <p className="panel__status">Mark the area first.</p>
        )}
      </div>

      <div className="spot__step">
        <h3>3. Match threshold</h3>
        <Threshold data={data} refresh={refresh} />
      </div>
    </div>
  );
}

function AddReference({ region, aspect, labels, refresh }: { region: Region; aspect: number; labels: string[]; refresh: () => Promise<void> }) {
  const active = useTabActive();
  const [label, setLabel] = useState("");
  const [source, setSource] = useState("live");
  const [liveKey, setLiveKey] = useState(() => Date.now());
  const [snapshots, setSnapshots] = useState<Snapshot[]>([]);
  const [saving, setSaving] = useState(false);
  const [error, setError] = useState<string | null>(null);

  useEffect(() => {
    api.snapshots(48).then((r) => setSnapshots(r.snapshots), () => {});
  }, []);

  // Refresh the live preview every few seconds, so it matches what will be saved.
  useEffect(() => {
    if (source !== "live" || !active) return;
    const timer = setInterval(() => setLiveKey(Date.now()), 3_000);
    return () => clearInterval(timer);
  }, [source, active]);

  const options = useMemo(() => [...new Set([...labels, ...SUGGESTED_LABELS])], [labels]);
  const snapshot = snapshots.find((s) => s.name === source);
  const previewSrc = source === "live" ? `${DETECTOR_FRAME_URL}?t=${liveKey}` : snapshot?.url;

  const save = async () => {
    setSaving(true);
    setError(null);
    try {
      await api.addReference(source === "live" ? { label } : { label, snapshot: source });
      setLabel("");
      await refresh();
    } catch (err) {
      setError((err as Error).message);
    } finally {
      setSaving(false);
    }
  };

  return (
    <form
      className="refs__add"
      onSubmit={(e) => {
        e.preventDefault();
        if (label.trim()) void save();
      }}
    >
      {previewSrc && <RegionCrop src={previewSrc} region={region} aspect={aspect} label="Preview of the area" />}
      <div className="refs__add-fields">
        <label className="field">
          <span className="field__label">State</span>
          <input
            className="input"
            list="detector-labels"
            value={label}
            maxLength={40}
            placeholder="e.g. Our car"
            onChange={(e) => setLabel(e.target.value)}
          />
          <datalist id="detector-labels">
            {options.map((l) => <option key={l} value={l} />)}
          </datalist>
        </label>
        <label className="field">
          <span className="field__label">From</span>
          <select className="input" value={source} onChange={(e) => setSource(e.target.value)}>
            <option value="live">The camera right now</option>
            {snapshots.map((s) => (
              <option key={s.name} value={s.name}>
                Photo, {formatDateTime(s.takenAt)}
              </option>
            ))}
          </select>
        </label>
        <button type="submit" className="btn btn--primary" disabled={!label.trim() || saving}>
          {saving ? "Saving…" : "Add reference"}
        </button>
        {error && <span className="text-error">{error}</span>}
      </div>
    </form>
  );
}

interface ReferenceItemProps {
  reference: DetectorReference;
  region: Region;
  aspect: number;
  distance: number | undefined;
  best: boolean;
  refresh: () => Promise<void>;
}

function ReferenceItem({ reference, region, aspect, distance, best, refresh }: ReferenceItemProps) {
  const [label, setLabel] = useState(reference.label);
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState<string | null>(null);

  useEffect(() => setLabel(reference.label), [reference.label]);

  const run = async (fn: () => Promise<unknown>) => {
    setBusy(true);
    setError(null);
    try {
      await fn();
      await refresh();
    } catch (err) {
      setError((err as Error).message);
      setLabel(reference.label);
    } finally {
      setBusy(false);
    }
  };

  const rename = () => {
    const next = label.trim();
    if (!next || next === reference.label) return setLabel(reference.label);
    void run(() => api.renameReference(reference.id, next));
  };

  return (
    <li className={`ref${best ? " ref--best" : ""}`}>
      <RegionCrop src={reference.imageUrl} region={region} aspect={aspect} label={`Reference for ${reference.label}`} />
      <div className="ref__body">
        <input
          className="input ref__label"
          value={label}
          maxLength={40}
          aria-label="State name"
          disabled={busy}
          onChange={(e) => setLabel(e.target.value)}
          onBlur={rename}
          onKeyDown={(e) => {
            if (e.key === "Enter") e.currentTarget.blur();
            if (e.key === "Escape") setLabel(reference.label);
          }}
        />
        <div className="ref__meta">
          <span className="spot__swatch spot__swatch--small" style={{ background: reference.swatch }} />
          <span title="Colour difference from the camera right now. Lower is closer.">
            {distance === undefined ? "–" : `Difference ${distance.toFixed(1)}`}
            {best && " · closest"}
          </span>
        </div>
        <div className="ref__meta">
          <span>Added {formatDateTime(reference.createdAt)}</span>
          <ConfirmButton
            className="link-btn"
            disabled={busy}
            onConfirm={() => void run(() => api.deleteReference(reference.id))}
            confirmLabel="Delete? Click again"
          >
            Delete
          </ConfirmButton>
        </div>
        {error && <span className="text-error">{error}</span>}
      </div>
    </li>
  );
}

function Threshold({ data, refresh }: { data: DetectorResponse; refresh: () => Promise<void> }) {
  const [value, setValue] = useState(String(data.threshold));
  const [saving, setSaving] = useState(false);
  const [error, setError] = useState<string | null>(null);

  useEffect(() => setValue(String(data.threshold)), [data.threshold]);

  const parsed = Number(value);
  const valid = Number.isFinite(parsed) && parsed >= 1 && parsed <= 100;
  const closest = data.status.scores[0];

  const save = async () => {
    setSaving(true);
    setError(null);
    try {
      await api.updateDetector({ threshold: parsed });
      await refresh();
    } catch (err) {
      setError((err as Error).message);
    } finally {
      setSaving(false);
    }
  };

  return (
    <form
      className="spot__threshold"
      onSubmit={(e) => {
        e.preventDefault();
        if (valid) void save();
      }}
    >
      <p className="panel__status">
        The closest reference only counts if its difference is at most this; otherwise the spot shows "Not
        recognized". {closest && <>Right now the closest is {closest.label} at {closest.distance.toFixed(1)}.</>}
      </p>
      <div className="panel__custom">
        <input
          className="input input--number"
          type="number"
          min={1}
          max={100}
          step="any"
          value={value}
          onChange={(e) => setValue(e.target.value)}
          aria-label="Match threshold"
        />
        <button type="submit" className="btn" disabled={!valid || saving || parsed === data.threshold}>
          {saving ? "Saving…" : "Save"}
        </button>
        {error && <span className="text-error">{error}</span>}
      </div>
    </form>
  );
}
