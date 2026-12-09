import { useEffect, useState } from "react";
import type { SettingsState } from "../hooks";
import { useNow } from "../hooks";
import { formatCountdown, formatInterval } from "../format";

const PRESETS = [15, 30, 60, 2 * 60, 5 * 60, 10 * 60, 15 * 60, 30 * 60, 3600, 2 * 3600, 6 * 3600, 12 * 3600, 24 * 3600];
const UNITS = { seconds: 1, minutes: 60, hours: 3600 } as const;
type Unit = keyof typeof UNITS;

/** Pick the largest unit that represents `seconds` exactly, for the custom input. */
function toUnit(seconds: number): { amount: number; unit: Unit } {
  if (seconds > 0 && seconds % 3600 === 0) return { amount: seconds / 3600, unit: "hours" };
  if (seconds > 0 && seconds % 60 === 0) return { amount: seconds / 60, unit: "minutes" };
  return { amount: seconds || 60, unit: "seconds" };
}

export function TimelapsePanel({ settings }: { settings: SettingsState }) {
  const now = useNow();
  const { data, error: loadError, update } = settings;
  const interval = data?.settings.timelapseIntervalSeconds;
  const limits = data?.limits;

  const [custom, setCustom] = useState(false);
  const [amount, setAmount] = useState("1");
  const [unit, setUnit] = useState<Unit>("minutes");
  const [saving, setSaving] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const [saved, setSaved] = useState(false);

  // Show a non-preset interval (e.g. one set in .env) in the custom editor.
  useEffect(() => {
    if (interval === undefined) return;
    const isPreset = interval === 0 || PRESETS.includes(interval);
    setCustom(!isPreset);
    const u = toUnit(interval);
    setAmount(String(u.amount));
    setUnit(u.unit);
  }, [interval]);

  useEffect(() => {
    if (!saved) return;
    const timer = setTimeout(() => setSaved(false), 2_000);
    return () => clearTimeout(timer);
  }, [saved]);

  const save = async (seconds: number) => {
    if (limits && seconds !== 0 && (seconds < limits.minIntervalSeconds || seconds > limits.maxIntervalSeconds)) {
      setError(`Choose between ${formatInterval(limits.minIntervalSeconds)} and ${formatInterval(limits.maxIntervalSeconds)}.`);
      return;
    }
    setSaving(true);
    setError(null);
    try {
      await update({ timelapseIntervalSeconds: seconds });
      setSaved(true);
    } catch (err) {
      setError((err as Error).message);
    } finally {
      setSaving(false);
    }
  };

  const onSelect = (value: string) => {
    if (value === "custom") {
      setCustom(true);
      return;
    }
    setCustom(false);
    void save(Number(value));
  };

  const customSeconds = Math.round(Number(amount) * UNITS[unit]);
  const customValid = Number.isFinite(customSeconds) && customSeconds > 0;

  // Roll the countdown forward locally between polls, so it never sits at 0:00.
  let status: string;
  if (!data) status = loadError ? `Couldn't load settings: ${loadError}` : "Loading…";
  else if (interval === 0) status = "Paused";
  else if (!data.timelapse) status = "No camera";
  else {
    const period = data.timelapse.intervalSeconds * 1000;
    let next = data.timelapse.nextCaptureAt ? Date.parse(data.timelapse.nextCaptureAt) : NaN;
    if (Number.isFinite(next) && period > 0 && next < now.getTime()) {
      next += Math.ceil((now.getTime() - next) / period) * period;
    }
    status = Number.isFinite(next) ? `Next photo in ${formatCountdown(next - now.getTime())}` : "Scheduled";
  }

  const selectValue = interval === undefined ? "" : custom ? "custom" : String(interval);

  return (
    <div className="panel">
      <div className="panel__text">
        <h3>Timelapse</h3>
        <p className={`panel__status${interval === 0 ? " panel__status--paused" : ""}`} aria-live="polite">
          {status}
        </p>
      </div>

      <div className="panel__controls">
        <label className="field">
          <span className="field__label">Take a photo</span>
          <select
            className="input"
            value={selectValue}
            onChange={(e) => onSelect(e.target.value)}
            disabled={!data || saving}
          >
            <option value="0">Never (paused)</option>
            {PRESETS.map((s) => (
              <option key={s} value={s}>
                Every {formatInterval(s)}
              </option>
            ))}
            <option value="custom">Custom…</option>
          </select>
        </label>

        {custom && (
          <form
            className="panel__custom"
            onSubmit={(e) => {
              e.preventDefault();
              if (customValid) void save(customSeconds);
            }}
          >
            <span className="field__label">Every</span>
            <input
              className="input input--number"
              type="number"
              min={1}
              step="any"
              value={amount}
              onChange={(e) => setAmount(e.target.value)}
              aria-label="Interval amount"
            />
            <select className="input" value={unit} onChange={(e) => setUnit(e.target.value as Unit)} aria-label="Interval unit">
              {Object.keys(UNITS).map((u) => (
                <option key={u} value={u}>
                  {u}
                </option>
              ))}
            </select>
            <button
              type="submit"
              className="btn btn--primary"
              disabled={!customValid || saving || customSeconds === interval}
            >
              Save
            </button>
          </form>
        )}

        <span className="panel__feedback" aria-live="polite">
          {saving ? "Saving…" : error ? <span className="text-error">{error}</span> : saved ? "Saved" : null}
        </span>
      </div>
    </div>
  );
}
