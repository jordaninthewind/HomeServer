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

export interface DeleteSnapshotsRequest {
  names: string[];
}

export interface DeleteSnapshotsResponse {
  deleted: string[];
  /** Names that were already gone. */
  missing: string[];
}

/** Settings changeable from the UI. Saved on the server and kept across restarts. */
export interface Settings {
  /** Seconds between timelapse captures; 0 pauses the timelapse. */
  timelapseIntervalSeconds: number;
}

export interface TimelapseStatus {
  intervalSeconds: number;
  nextCaptureAt: string | null;
  lastCaptureAt: string | null;
}

export interface SettingsResponse {
  settings: Settings;
  timelapse: TimelapseStatus;
  limits: {
    minIntervalSeconds: number;
    maxIntervalSeconds: number;
  };
}

export type SensorReadings = Record<string, unknown>;

export interface ApiError {
  error: string;
}
