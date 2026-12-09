// API shapes shared by the server and the web UI. Types only: nothing here runs.

/** The kind of camera taking the pictures. */
export type CaptureSource = "usb" | "rpicam" | "mock";

export interface CameraStatus {
  /** Null when a remote capture service doesn't say (an older version, or not reached yet). */
  source: CaptureSource | null;
  /** True when the camera is on another machine, reached through its capture service (apps/infra). */
  remote: boolean;
  /** True when a frame has arrived in the last few seconds. */
  live: boolean;
  /** True for the test image (source "mock"). */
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
  /** Null when the server's camera features are turned off (CAMERA_ENABLED=false). */
  camera: CameraStatus | null;
}

export type SnapshotKind = "timelapse" | "manual" | "motion";

export interface Snapshot {
  name: string;
  url: string;
  /** A small version, for grids. */
  thumbUrl: string;
  kind: SnapshotKind;
  takenAt: string;
}

export interface SnapshotList {
  snapshots: Snapshot[];
  /** The oldest snapshot there is (null if none), so a client can tell what's been pruned and when it has them all. */
  oldest: { name: string; takenAt: string } | null;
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

export interface StorageStatus {
  /** Null until the snapshot folder has been counted, shortly after startup. */
  photos: number | null;
  bytes: number | null;
  /** Free space on the snapshot folder's disk; null if unknown. */
  freeBytes: number | null;
  /** True while snapshots aren't being saved for lack of space. */
  full: boolean;
  /** Snapshots older than this are deleted; 0 keeps them forever. */
  retentionDays: number;
  /** The oldest snapshots are deleted past this; 0 for no limit. */
  maxBytes: number;
  /** Snapshots aren't saved while less than this is free. */
  minFreeBytes: number;
}

export interface SettingsResponse {
  settings: Settings;
  /** Null when the camera is turned off: there is no timelapse without one. */
  timelapse: TimelapseStatus | null;
  limits: {
    minIntervalSeconds: number;
    maxIntervalSeconds: number;
  };
  storage: StorageStatus;
}

// --- Spot detector: classifies a fixed region of the frame against saved references ---

/** A rectangle in normalized frame coordinates (0 to 1). */
export interface Region {
  x: number;
  y: number;
  width: number;
  height: number;
}

export interface DetectorReference {
  id: string;
  /** The state this reference stands for, e.g. "Our car". Several references may share a label. */
  label: string;
  createdAt: string;
  /** The full frame the reference was taken from. */
  imageUrl: string;
  /** Average colour of the region in that frame, as #rrggbb. */
  swatch: string;
}

export interface ReferenceScore {
  id: string;
  label: string;
  /** Colour difference from the current view (CIE ΔE). Lower is closer; under ~10 is a near match. */
  distance: number;
}

export type DetectorKind = "match" | "unknown" | "unconfigured" | "offline";

export interface DetectorStatus {
  /**
   * "unconfigured": no region or references yet. "unknown": nothing is within the threshold.
   * "offline": no camera frame to look at.
   */
  kind: DetectorKind;
  /** The settled state's label when kind is "match". */
  label: string | null;
  /** When the settled state began. */
  since: string | null;
  checkedAt: string | null;
  /** Average colour of the region right now, as #rrggbb. */
  swatch: string | null;
  /** Closest first. */
  scores: ReferenceScore[];
}

export interface DetectorChange {
  label: string | null;
  kind: DetectorStatus["kind"];
  at: string;
}

export interface DetectorResponse {
  region: Region | null;
  /** The largest distance that still counts as a match. */
  threshold: number;
  references: DetectorReference[];
  status: DetectorStatus;
  /** Recent state changes, newest first. Kept across restarts. */
  history: DetectorChange[];
}

export interface AddReferenceRequest {
  label: string;
  /** Use a saved snapshot instead of the live frame. */
  snapshot?: string;
}

export interface UpdateDetectorRequest {
  region?: Region;
  threshold?: number;
}

// --- Notifications: Web Push to the browsers that turned them on ---

/**
 * What a device wants to hear about. "spot": the spot changed to a saved reference (e.g. "Our car" arrived,
 * or it's "Empty"). "unknown": something that matches no reference. "offline": the camera stopped, or came back.
 */
export type NotificationEvent = "spot" | "unknown" | "offline";

export interface PushConfig {
  /** VAPID public key, for PushManager.subscribe({ applicationServerKey }). */
  publicKey: string;
}

/** A browser's push subscription, as PushSubscription.toJSON() gives it. */
export interface PushSubscriptionData {
  endpoint: string;
  expirationTime?: number | null;
  keys: { p256dh: string; auth: string };
}

export interface SaveDeviceRequest {
  subscription: PushSubscriptionData;
  events: NotificationEvent[];
}

export interface PushDevice {
  /** SHA-256 of the subscription endpoint, in hex. */
  id: string;
  events: NotificationEvent[];
  createdAt: string;
}

/** What the service worker receives in each push. */
export interface PushMessage {
  title: string;
  body: string;
  /** Notifications with the same tag replace each other. */
  tag: string;
  /** Opened when the notification is tapped. */
  url: string;
}

export type SensorReadings = Record<string, unknown>;

export interface ApiError {
  error: string;
}
