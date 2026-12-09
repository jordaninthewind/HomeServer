import { useState } from "react";
import type { Snapshot } from "@homeserver/shared";
import { useDetector, useHealth, useNow, useSettings } from "./hooks";
import { formatAgo, formatDuration, formatIntervalShort, formatUptime } from "./format";
import { StatusPill } from "./components/StatusPill";
import { LiveView } from "./components/LiveView";
import { ParkingPanel, stateName } from "./components/ParkingPanel";
import { SettingsPanel } from "./components/SettingsPanel";
import { useLocalStorage } from "./storage";
import { Gallery } from "./components/Gallery";
import { TabBar, TabPanel, type TabSummary } from "./components/TabBar";
import { TabActiveContext, TABS, useTab, type TabId } from "./tabs";

const CAMERALESS_TABS: readonly TabId[] = ["photos", "settings"];

const TAB_ICONS: Record<TabId, string> = {
  live: "M3 7h12v10H3z M15 10.5l6-3.5v10l-6-3.5z",
  parking: "M5 17v-5l2-5h10l2 5v5z M3 12h18 M7 17v2 M17 17v2 M8 14.5h.01 M16 14.5h.01",
  photos: "M4 5h16v14H4z M4 16l5-5 4 4 2-2 5 5 M15.5 9h.01",
  settings: "M4 6h9 M17 6h3 M15 4v4 M4 12h3 M11 12h9 M9 10v4 M4 18h11 M19 18h1 M17 16v4",
};

export function App() {
  const server = useHealth();
  const health = server.kind === "ok" ? server.health : undefined;
  // The server can run without a camera (CAMERA_ENABLED=false): then only photos and settings apply.
  const cameraOff = health?.camera === null;
  const tabs: readonly TabId[] = cameraOff ? CAMERALESS_TABS : TABS;
  const settings = useSettings();
  const detector = useDetector(!cameraOff);
  const now = useNow(10_000);
  const [selectedTab, setTab] = useTab();
  const tab = tabs.includes(selectedTab) ? selectedTab : "photos";
  const [autoStream, setAutoStream] = useLocalStorage("homeserver.autoStream", false);
  // Read once on mount: changing the setting affects the next page load, not the current view.
  const [streaming, setStreaming] = useState(autoStream);
  const [latestSnapshot, setLatestSnapshot] = useState<Snapshot | null>(null);
  const aspect = health?.camera ? health.camera.width / health.camera.height : 16 / 9;

  // Check for new photos about as often as the timelapse takes them (10s to 60s).
  const interval = settings.data?.settings.timelapseIntervalSeconds ?? 0;
  const galleryRefreshMs = interval > 0 ? Math.min(Math.max(interval, 10), 60) * 1000 : 60_000;

  const summaries = buildSummaries();

  return (
    <div className="app">
      <header className="topbar">
        <h1>HomeServer</h1>
        <div className="topbar__status">
          {health && <span className="topbar__uptime">Up {formatUptime(health.uptimeSeconds)}</span>}
          <StatusPill state={server} />
        </div>
      </header>
      <TabBar tabs={tabs} active={tab} onChange={setTab} summaries={summaries} />
      <main>
        {tabs.map((id) => (
          <TabActiveContext.Provider key={id} value={id === tab}>
            <TabPanel id={id} active={id === tab}>
              {id === "live" && (
                <LiveView
                  camera={health?.camera ?? undefined}
                  streaming={streaming}
                  onStreamingChange={setStreaming}
                  onSnapshot={setLatestSnapshot}
                />
              )}
              {id === "parking" && <ParkingPanel detector={detector} aspect={aspect} />}
              {id === "photos" && <Gallery refreshMs={galleryRefreshMs} />}
              {id === "settings" && (
                <SettingsPanel
                  settings={settings}
                  camera={!cameraOff}
                  autoStream={autoStream}
                  onAutoStreamChange={setAutoStream}
                />
              )}
            </TabPanel>
          </TabActiveContext.Provider>
        ))}
      </main>
    </div>
  );

  function buildSummaries(): Record<TabId, TabSummary> {
    const camera = health?.camera;
    const live: TabSummary =
      !camera ? { label: "Live", icon: TAB_ICONS.live, value: server.kind === "loading" ? "…" : "Offline", tone: "warn" }
      : !camera.live ? { label: "Live", icon: TAB_ICONS.live, value: "Camera offline", tone: "warn" }
      : streaming ? { label: "Live", icon: TAB_ICONS.live, value: "Streaming", tone: "live" }
      : { label: "Live", icon: TAB_ICONS.live, value: "Paused", tone: "muted" };

    const status = detector.data?.status;
    const since = status?.since ? Date.parse(status.since) : null;
    const parking: TabSummary = {
      label: "Parking",
      icon: TAB_ICONS.parking,
      value: status ? stateName(status.kind, status.label) : detector.error ? "Unavailable" : "…",
      tone: status?.kind === "match" ? undefined : status?.kind === "unconfigured" || !status ? "muted" : "warn",
      swatch: status?.swatch ?? null,
    };
    if (status?.kind === "match" && since !== null) parking.detail = formatDuration(now.getTime() - since);

    const lastAt = [settings.data?.timelapse?.lastCaptureAt, latestSnapshot?.takenAt]
      .filter((t): t is string => !!t)
      .sort()
      .at(-1);
    const photos: TabSummary = {
      label: "Photos",
      icon: TAB_ICONS.photos,
      value: settings.data?.storage.full ? "Disk full"
        : lastAt ? formatAgo(Date.parse(lastAt), now.getTime())
        : "No photos yet",
      tone: settings.data?.storage.full ? "warn" : "muted",
    };

    const settingsTab: TabSummary = {
      label: "Settings",
      icon: TAB_ICONS.settings,
      value: !settings.data ? "…" : cameraOff ? "No camera" : interval > 0 ? `Every ${formatIntervalShort(interval)}` : "Timelapse off",
      tone: interval > 0 || cameraOff ? "muted" : "warn",
    };

    return { live, parking, photos, settings: settingsTab };
  }
}
