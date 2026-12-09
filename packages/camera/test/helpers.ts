import type { Logger } from "../src/types.js";

const noop = () => {};
export const log: Logger = { debug: noop, info: noop, warn: noop, error: noop };

export async function until(condition: () => boolean, what: string, timeoutMs = 10_000): Promise<void> {
  const deadline = Date.now() + timeoutMs;
  while (!condition()) {
    if (Date.now() > deadline) throw new Error(`timed out waiting for: ${what}`);
    await new Promise((r) => setTimeout(r, 20));
  }
}
