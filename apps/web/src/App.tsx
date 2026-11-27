import { useState } from "react";
import type { Snapshot } from "@homeserver/shared";
import { useDetector, useHealth, useSettings } from "./hooks";
import { formatUptime } from "./format";
import { StatusPill } from "./components/StatusPill";
import { LiveView } from "./components/LiveView";
import { ParkingPanel } from "./components/ParkingPanel";
import { SettingsPanel } from "./components/SettingsPanel";
import { useLocalStorage } from "./storage";
import { Gallery } from "./components/Gallery";

export function App() {
  const server = useHealth();
  const settings = useSettings();
  const detector = useDetector();
  const [autoStream, setAutoStream] = useLocalStorage("homeserver.autoStream", false);
  const [latestSnapshot, setLatestSnapshot] = useState<Snapshot | null>(null);
  const health = server.kind === "ok" ? server.health : undefined;
  const aspect = health ? health.camera.width / health.camera.height : 16 / 9;

  // Check for new photos about as often as the timelapse takes them (10s to 60s).
  const interval = settings.data?.settings.timelapseIntervalSeconds ?? 0;
  const galleryRefreshMs = interval > 0 ? Math.min(Math.max(interval, 10), 60) * 1000 : 60_000;

  return (
    <div className="app">
      <header className="topbar">
        <h1>HomeServer</h1>
        <div className="topbar__status">
          {health && <span className="topbar__uptime">Up {formatUptime(health.uptimeSeconds)}</span>}
          <StatusPill state={server} />
        </div>
      </header>
      <main>
        <LiveView camera={health?.camera} autoStart={autoStream} onSnapshot={setLatestSnapshot} />
        <ParkingPanel detector={detector} aspect={aspect} />
        <Gallery latest={latestSnapshot} refreshMs={galleryRefreshMs} />
        <SettingsPanel settings={settings} autoStream={autoStream} onAutoStreamChange={setAutoStream} />
      </main>
    </div>
  );
}
