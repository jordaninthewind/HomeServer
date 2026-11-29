import { networkInterfaces } from "node:os";
import type { Logger } from "./log.js";

const RETRY_MS = 5_000;

/** Tailscale hands out IPv4 addresses from the CGNAT range 100.64.0.0/10. */
function isTailscaleV4(address: string): boolean {
  const [a, b] = address.split(".").map(Number);
  return a === 100 && b !== undefined && b >= 64 && b <= 127;
}

export function findTailscaleAddress(): string | null {
  for (const addrs of Object.values(networkInterfaces())) {
    for (const addr of addrs ?? []) {
      if (addr.family === "IPv4" && !addr.internal && isTailscaleV4(addr.address)) return addr.address;
    }
  }
  return null;
}

/**
 * Resolve the configured host. For "tailscale", wait until the Tailscale interface is up:
 * at boot this service can start before tailscaled has connected.
 */
export async function resolveHost(host: string, log: Logger): Promise<string> {
  if (host !== "tailscale") return host;
  for (let warned = false; ; warned = true) {
    const address = findTailscaleAddress();
    if (address) return address;
    if (!warned) log.warn("no Tailscale address yet (is tailscaled running and logged in?); waiting…");
    await new Promise((r) => setTimeout(r, RETRY_MS));
  }
}
