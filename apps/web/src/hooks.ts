import { useCallback, useEffect, useState } from "react";
import type { DetectorResponse, HealthResponse, Settings, SettingsResponse } from "@homeserver/shared";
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

export interface SettingsState {
  data: SettingsResponse | null;
  error: string | null;
  update: (patch: Partial<Settings>) => Promise<void>;
}

/** Server settings and timelapse status, refreshed while the page is visible. */
export function useSettings(intervalMs = 30_000): SettingsState {
  const visible = usePageVisible();
  const [data, setData] = useState<SettingsResponse | null>(null);
  const [error, setError] = useState<string | null>(null);

  const load = useCallback(async () => {
    try {
      setData(await api.settings());
      setError(null);
    } catch (err) {
      setError((err as Error).message);
    }
  }, []);

  useEffect(() => {
    if (!visible) return;
    void load();
    const timer = setInterval(load, intervalMs);
    return () => clearInterval(timer);
  }, [visible, intervalMs, load]);

  // Throws on failure so the caller can show the error next to the control.
  const update = useCallback(async (patch: Partial<Settings>) => {
    setData(await api.updateSettings(patch));
  }, []);

  return { data, error, update };
}

export interface DetectorState {
  data: DetectorResponse | null;
  error: string | null;
  /** Fetch now, e.g. after a change. */
  refresh: () => Promise<void>;
}

/** The parking-spot detector's state and setup, polled while the page is visible and `enabled`. */
export function useDetector(enabled = true, intervalMs = 3_000): DetectorState {
  const visible = usePageVisible();
  const [data, setData] = useState<DetectorResponse | null>(null);
  const [error, setError] = useState<string | null>(null);

  const refresh = useCallback(async () => {
    try {
      setData(await api.detector());
      setError(null);
    } catch (err) {
      setError((err as Error).message);
    }
  }, []);

  useEffect(() => {
    if (!visible || !enabled) return;
    void refresh();
    const timer = setInterval(refresh, intervalMs);
    return () => clearInterval(timer);
  }, [visible, enabled, intervalMs, refresh]);

  return { data, error, refresh };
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
