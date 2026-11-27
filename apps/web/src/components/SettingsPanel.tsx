import type { SettingsState } from "../hooks";
import { TimelapsePanel } from "./TimelapsePanel";

interface Props {
  settings: SettingsState;
  autoStream: boolean;
  onAutoStreamChange: (value: boolean) => void;
}

export function SettingsPanel({ settings, autoStream, onAutoStreamChange }: Props) {
  return (
    <section className="card settings">
      <h2 className="settings__title">Settings</h2>
      <TimelapsePanel settings={settings} />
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
    </section>
  );
}
