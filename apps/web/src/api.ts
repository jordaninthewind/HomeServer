import type {
  AddReferenceRequest,
  ApiError,
  DetectorReference,
  DetectorResponse,
  UpdateDetectorRequest,
  DeleteSnapshotsRequest,
  DeleteSnapshotsResponse,
  HealthResponse,
  NotificationEvent,
  PushConfig,
  PushDevice,
  PushSubscriptionData,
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
    // A request that never answers would block the gallery's later loads.
    return request<SnapshotList>(`/api/snapshots?${params}`, { signal: AbortSignal.timeout(15_000) });
  },
  takeSnapshot: () => request<Snapshot>("/api/snapshots", { method: "POST" }),
  deleteSnapshots: (names: string[]) =>
    request<DeleteSnapshotsResponse>("/api/snapshots/delete", json("POST", { names } satisfies DeleteSnapshotsRequest)),

  pushConfig: () => request<PushConfig>("/api/push"),
  pushDevice: (id: string) => request<PushDevice>(`/api/push/devices/${id}`),
  savePushDevice: (id: string, subscription: PushSubscriptionData, events: NotificationEvent[]) =>
    request<PushDevice>(`/api/push/devices/${id}`, json("PUT", { subscription, events })),
  deletePushDevice: (id: string) => request<void>(`/api/push/devices/${id}`, { method: "DELETE" }),
  testPushDevice: (id: string) => request<void>(`/api/push/devices/${id}/test`, { method: "POST" }),

  detector: () => request<DetectorResponse>("/api/detector"),
  updateDetector: (patch: UpdateDetectorRequest) => request<DetectorResponse>("/api/detector", json("PATCH", patch)),
  addReference: (body: AddReferenceRequest) =>
    request<DetectorReference>("/api/detector/references", json("POST", body)),
  renameReference: (id: string, label: string) =>
    request<DetectorReference>(`/api/detector/references/${id}`, json("PATCH", { label })),
  deleteReference: (id: string) => request<void>(`/api/detector/references/${id}`, { method: "DELETE" }),
};

/** The camera's current frame as a still image (add a cache-busting query). */
export const DETECTOR_FRAME_URL = "/api/detector/frame.jpg";

export const STREAM_URL = "/stream/video";
