import { useState } from "react";
import type { Snapshot } from "@homeserver/shared";
import { useHealth } from "./hooks";
import { formatUptime } from "./format";
import { StatusPill } from "./components/StatusPill";
import { LiveView } from "./components/LiveView";
import { Gallery } from "./components/Gallery";

export function App() {
  const server = useHealth();
  const [latestSnapshot, setLatestSnapshot] = useState<Snapshot | null>(null);
  const health = server.kind === "ok" ? server.health : undefined;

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
        <LiveView camera={health?.camera} onSnapshot={setLatestSnapshot} />
        <Gallery latest={latestSnapshot} />
      </main>
    </div>
  );
}
