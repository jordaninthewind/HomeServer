import type { SettingsState } from "../hooks";
import type { StorageStatus } from "@homeserver/shared";
import { formatBytes } from "../format";
import { NotificationsPanel } from "./NotificationsPanel";
import { TimelapsePanel } from "./TimelapsePanel";

interface Props {
  settings: SettingsState;
  /** False when the server has no camera: the timelapse, notifications and live view settings don't apply. */
  camera: boolean;
  autoStream: boolean;
  onAutoStreamChange: (value: boolean) => void;
}

export function SettingsPanel({ settings, camera, autoStream, onAutoStreamChange }: Props) {
  return (
    <section className="card settings">
      <h2 className="settings__title">Settings</h2>
      {camera && <TimelapsePanel settings={settings} />}
      {camera && <NotificationsPanel />}
      {settings.data && <StoragePanel storage={settings.data.storage} />}
      {camera && (
        <div className="panel">
          <div className="panel__text">
            <h3>Live view</h3>
            <p className="panel__status">Saved in this browser only</p>
          </div>
          <label className="field switch">
            <span className="field__label">Start streaming when the page loads</span>
            <input
              type="checkbox"
              className="switch__input"
              checked={autoStream}
              onChange={(e) => onAutoStreamChange(e.target.checked)}
            />
            <span className="switch__track" aria-hidden />
          </label>
        </div>
      )}
    </section>
  );
}

function StoragePanel({ storage }: { storage: StorageStatus }) {
  const { photos, bytes, freeBytes, full, retentionDays, maxBytes, minFreeBytes } = storage;
  const usage = [
    photos === null ? "Counting photos…" : `${photos.toLocaleString()} photo${photos === 1 ? "" : "s"}`,
    bytes !== null && formatBytes(bytes),
    freeBytes !== null && `${formatBytes(freeBytes)} free`,
  ].filter(Boolean);
  const rules = [
    retentionDays > 0 ? `Photos are kept for ${retentionDays} day${retentionDays === 1 ? "" : "s"}` : "Photos are kept until deleted",
    maxBytes > 0 && `the oldest are deleted past ${formatBytes(maxBytes)}`,
  ].filter(Boolean);
  return (
    <div className="panel">
      <div className="panel__text">
        <h3>Storage</h3>
        <p className="panel__status">{usage.join(" · ")}</p>
        {full ? (
          <p className="panel__status panel__status--paused" role="alert">
            Disk almost full: new photos aren't being saved until more than {formatBytes(minFreeBytes)} is free.
          </p>
        ) : (
          <p className="panel__status">{rules.join("; ")}. Set in .env on the server.</p>
        )}
      </div>
    </div>
  );
}
