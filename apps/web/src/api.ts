import type {
  ApiError,
  DeleteSnapshotsRequest,
  DeleteSnapshotsResponse,
  HealthResponse,
  Settings,
  SettingsResponse,
  Snapshot,
  SnapshotList,
} from "@homeserver/shared";

async function request<T>(url: string, init?: RequestInit): Promise<T> {
  const res = await fetch(url, init);
  if (!res.ok) {
    const body = (await res.json().catch(() => null)) as ApiError | null;
    throw new Error(body?.error ?? `${res.status} ${res.statusText}`);
  }
  if (res.status === 204) return undefined as T;
  return (await res.json()) as T;
}

const json = (method: string, body: unknown): RequestInit => ({
  method,
  headers: { "Content-Type": "application/json" },
  body: JSON.stringify(body),
});

export const api = {
  health: () => request<HealthResponse>("/api/health"),

  settings: () => request<SettingsResponse>("/api/settings"),
  updateSettings: (patch: Partial<Settings>) => request<SettingsResponse>("/api/settings", json("PATCH", patch)),

  snapshots: (limit: number, before?: string) => {
    const params = new URLSearchParams({ limit: String(limit) });
    if (before) params.set("before", before);
    return request<SnapshotList>(`/api/snapshots?${params}`);
  },
  takeSnapshot: () => request<Snapshot>("/api/snapshots", { method: "POST" }),
  deleteSnapshots: (names: string[]) =>
    request<DeleteSnapshotsResponse>("/api/snapshots/delete", json("POST", { names } satisfies DeleteSnapshotsRequest)),
};

export const STREAM_URL = "/stream/video";
