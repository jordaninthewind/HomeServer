import { useRef, type KeyboardEvent, type ReactNode } from "react";
import type { TabId } from "../tabs";
import { Icon } from "./LiveView";

export interface TabSummary {
  label: string;
  icon: string;
  /** The tab's current state, e.g. which car is parked. */
  value: string;
  /** Extra detail shown after the value on wide screens only, e.g. how long the car has been there. */
  detail?: string;
  tone?: "live" | "warn" | "muted";
  /** Shown as a small colour chip next to the icon (the parking spot's current colour). */
  swatch?: string | null;
}

interface Props {
  /** The tabs to show, in order. */
  tabs: readonly TabId[];
  active: TabId;
  onChange: (tab: TabId) => void;
  summaries: Record<TabId, TabSummary>;
}

export function TabBar({ tabs, active, onChange, summaries }: Props) {
  const refs = useRef<Partial<Record<TabId, HTMLButtonElement | null>>>({});

  // Arrow keys move between tabs, as in a native tab list.
  const onKeyDown = (e: KeyboardEvent) => {
    const i = tabs.indexOf(active);
    const next =
      e.key === "ArrowRight" ? tabs[(i + 1) % tabs.length]
      : e.key === "ArrowLeft" ? tabs[(i - 1 + tabs.length) % tabs.length]
      : e.key === "Home" ? tabs[0]
      : e.key === "End" ? tabs[tabs.length - 1]
      : null;
    if (!next) return;
    e.preventDefault();
    onChange(next);
    refs.current[next]?.focus();
  };

  return (
    <nav className="tabs" aria-label="Sections">
      <div className="tabs__list" role="tablist" onKeyDown={onKeyDown}>
        {tabs.map((id) => {
          const s = summaries[id];
          const selected = id === active;
          return (
            <button
              key={id}
              ref={(el) => {
                refs.current[id] = el;
              }}
              type="button"
              role="tab"
              id={`tab-${id}`}
              aria-controls={`panel-${id}`}
              aria-selected={selected}
              tabIndex={selected ? 0 : -1}
              className={`tab${selected ? " tab--active" : ""}`}
              onClick={() => onChange(id)}
            >
              <span className="tab__icon">
                <Icon path={s.icon} size={20} />
                {s.swatch !== undefined && (
                  <span
                    className={`tab__swatch${s.swatch ? "" : " tab__swatch--empty"}`}
                    style={s.swatch ? { background: s.swatch } : undefined}
                    aria-hidden
                  />
                )}
              </span>
              <span className="tab__text">
                <span className="tab__label">{s.label}</span>
                <span className={`tab__value${s.tone ? ` tab__value--${s.tone}` : ""}`}>
                  {s.value}
                  {s.detail && <span className="tab__detail"> · {s.detail}</span>}
                </span>
              </span>
            </button>
          );
        })}
      </div>
    </nav>
  );
}

export function TabPanel({ id, active, children }: { id: TabId; active: boolean; children: ReactNode }) {
  // Inactive panels stay mounted (hidden) so streams, scroll-loaded photos and half-done edits survive a tab switch.
  return (
    <section role="tabpanel" id={`panel-${id}`} aria-labelledby={`tab-${id}`} hidden={!active} className="tabpanel">
      {children}
    </section>
  );
}
