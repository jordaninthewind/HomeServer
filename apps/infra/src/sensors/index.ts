import type { SensorReadings } from "@homeserver/shared";

/** A hardware sensor. Implement `read` to return a JSON-serialisable value. */
export interface Sensor {
  read(): unknown | Promise<unknown>;
  /** Release hardware (GPIO lines, file handles) on shutdown. */
  close?(): void | Promise<void>;
}

const registry = new Map<string, Sensor>();

export function register(id: string, sensor: Sensor): void {
  registry.set(id, sensor);
}

export function getSensor(id: string): Sensor | undefined {
  return registry.get(id);
}

/**
 * Create hardware sensors and register() them here. Called at startup so that
 * importing this module never touches hardware. No sensors are in use yet.
 */
export function initSensors(): void {}

export async function readSensor(id: string): Promise<unknown> {
  return registry.get(id)?.read();
}

export async function readAll(): Promise<SensorReadings> {
  const entries = await Promise.all([...registry].map(async ([id, s]) => [id, await s.read()] as const));
  return Object.fromEntries(entries);
}

export async function closeSensors(): Promise<void> {
  await Promise.all([...registry.values()].map((s) => s.close?.()));
}
