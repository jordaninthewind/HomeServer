// API shapes shared by the server and the web UI. Types only: nothing here runs.

export interface CameraStatus {
  /** True when a frame has arrived in the last few seconds. */
  live: boolean;
  mock: boolean;
  width: number;
  height: number;
  fps: number;
  lastFrameAt: string | null;
  restarts: number;
  lastError: string | null;
}

export interface HealthResponse {
  status: "ok";
  timestamp: string;
  uptimeSeconds: number;
  camera: CameraStatus;
}

export type SnapshotKind = "timelapse" | "manual" | "motion";

export interface Snapshot {
  name: string;
  url: string;
  kind: SnapshotKind;
  takenAt: string;
}

export interface SnapshotList {
  snapshots: Snapshot[];
}

export type SensorReadings = Record<string, unknown>;

export interface ApiError {
  error: string;
}
