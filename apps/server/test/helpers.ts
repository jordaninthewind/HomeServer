import type { FastifyBaseLogger } from "fastify";

const noop = () => {};
export const log = { debug: noop, info: noop, warn: noop, error: noop } as unknown as FastifyBaseLogger;

/** Wait until `condition` holds, failing after `timeoutMs`. */
export async function until(condition: () => boolean, what: string, timeoutMs = 8_000): Promise<void> {
  const deadline = Date.now() + timeoutMs;
  while (!condition()) {
    if (Date.now() > deadline) throw new Error(`timed out waiting for: ${what}`);
    await new Promise((r) => setTimeout(r, 20));
  }
}
