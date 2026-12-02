import { useEffect, useState } from "react";
import type { NotificationEvent, PushDevice } from "@homeserver/shared";
import { disablePush, enablePush, loadDevice, pushSupport, testPush } from "../push";

const EVENTS: { id: NotificationEvent; label: string }[] = [
  { id: "spot", label: "The spot changes, e.g. your car arrives or leaves" },
  { id: "unknown", label: "Something unrecognized is in the spot" },
  { id: "offline", label: "The camera goes offline or comes back" },
];
const ALL = EVENTS.map((e) => e.id);

const UNAVAILABLE = {
  insecure: "Needs a secure (https) address. Open HomeServer through its ngrok address to turn them on.",
  "ios-install": "On iPhone and iPad, add HomeServer to your Home Screen first (Share → Add to Home Screen), then open it from there.",
  unsupported: "This browser can't receive notifications.",
} as const;

/** Web Push for this browser: on/off, which events, and a test. */
export function NotificationsPanel() {
  const support = pushSupport();
  const [device, setDevice] = useState<PushDevice | null | undefined>(undefined); // undefined while loading
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const [feedback, setFeedback] = useState<string | null>(null);

  useEffect(() => {
    if (support !== "ok") return;
    loadDevice().then(setDevice, (err: Error) => {
      setDevice(null);
      setError(err.message);
    });
  }, [support]);

  const run = async (fn: () => Promise<void>, done?: string) => {
    setBusy(true);
    setError(null);
    setFeedback(null);
    try {
      await fn();
      if (done) setFeedback(done);
    } catch (err) {
      setError((err as Error).message);
    } finally {
      setBusy(false);
    }
  };

  const toggleEvent = (id: NotificationEvent, on: boolean) => {
    if (!device) return;
    const events = ALL.filter((e) => (e === id ? on : device.events.includes(e)));
    void run(async () => setDevice(await enablePush(events)), "Saved");
  };

  let status: string;
  if (support !== "ok") status = UNAVAILABLE[support];
  else if (device === undefined) status = "Loading…";
  else if (!device) status = Notification.permission === "denied" ? "Blocked in this browser's site settings." : "Off on this device";
  else status = device.events.length ? "On for this device" : "On, but nothing is selected";

  return (
    <div className="panel">
      <div className="panel__text">
        <h3>Notifications</h3>
        <p className={`panel__status${support !== "ok" ? " panel__status--paused" : ""}`}>{status}</p>
        {device && (
          <div className="panel__options">
            {EVENTS.map(({ id, label }) => (
              <label key={id} className="field switch">
                <input
                  type="checkbox"
                  className="switch__input"
                  checked={device.events.includes(id)}
                  disabled={busy}
                  onChange={(e) => toggleEvent(id, e.target.checked)}
                />
                <span className="switch__track" aria-hidden />
                <span className="field__label">{label}</span>
              </label>
            ))}
          </div>
        )}
      </div>

      {support === "ok" && device !== undefined && (
        <div className="panel__controls">
          {device ? (
            <>
              <button type="button" className="btn" disabled={busy} onClick={() => void run(testPush, "Test sent")}>
                Send a test
              </button>
              <button
                type="button"
                className="btn btn--ghost"
                disabled={busy}
                onClick={() => void run(async () => { await disablePush(); setDevice(null); })}
              >
                Turn off
              </button>
            </>
          ) : (
            <button
              type="button"
              className="btn btn--primary"
              disabled={busy}
              onClick={() => void run(async () => setDevice(await enablePush(ALL)), "Turned on")}
            >
              Turn on for this device
            </button>
          )}
          <span className="panel__feedback" aria-live="polite">
            {busy ? "Working…" : error ? <span className="text-error">{error}</span> : feedback}
          </span>
        </div>
      )}
    </div>
  );
}
