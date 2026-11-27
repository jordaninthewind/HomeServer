import type { ApiError, HealthResponse, Snapshot, SnapshotList } from "@homeserver/shared";

async function request<T>(url: string, init?: RequestInit): Promise<T> {
  const res = await fetch(url, init);
  if (!res.ok) {
    const body = (await res.json().catch(() => null)) as ApiError | null;
    throw new Error(body?.error ?? `${res.status} ${res.statusText}`);
  }
  return (await res.json()) as T;
}

export const api = {
  health: () => request<HealthResponse>("/api/health"),

  snapshots: (limit: number, before?: string) => {
    const params = new URLSearchParams({ limit: String(limit) });
    if (before) params.set("before", before);
    return request<SnapshotList>(`/api/snapshots?${params}`);
  },

  takeSnapshot: () => request<Snapshot>("/api/snapshots", { method: "POST" }),
};

export const STREAM_URL = "/stream/video";
