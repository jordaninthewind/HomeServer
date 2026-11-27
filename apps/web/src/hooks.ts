import { useEffect, useState } from "react";
import type { HealthResponse } from "@homeserver/shared";
import { api } from "./api";

/** True while the tab is visible. Used to stop streaming and polling in background tabs. */
export function usePageVisible(): boolean {
  const [visible, setVisible] = useState(() => document.visibilityState === "visible");
  useEffect(() => {
    const update = () => setVisible(document.visibilityState === "visible");
    document.addEventListener("visibilitychange", update);
    return () => document.removeEventListener("visibilitychange", update);
  }, []);
  return visible;
}

export type ServerState =
  | { kind: "loading" }
  | { kind: "ok"; health: HealthResponse }
  | { kind: "unreachable"; error: string };

/** Poll /api/health while the page is visible. */
export function useHealth(intervalMs = 5_000): ServerState {
  const visible = usePageVisible();
  const [state, setState] = useState<ServerState>({ kind: "loading" });

  useEffect(() => {
    if (!visible) return;
    let cancelled = false;
    const poll = async () => {
      try {
        const health = await api.health();
        if (!cancelled) setState({ kind: "ok", health });
      } catch (err) {
        if (!cancelled) setState({ kind: "unreachable", error: (err as Error).message });
      }
    };
    void poll();
    const timer = setInterval(poll, intervalMs);
    return () => {
      cancelled = true;
      clearInterval(timer);
    };
  }, [visible, intervalMs]);

  return state;
}

/** Re-render every `intervalMs` (for clocks and relative times). */
export function useNow(intervalMs = 1_000): Date {
  const [now, setNow] = useState(() => new Date());
  useEffect(() => {
    const timer = setInterval(() => setNow(new Date()), intervalMs);
    return () => clearInterval(timer);
  }, [intervalMs]);
  return now;
}
