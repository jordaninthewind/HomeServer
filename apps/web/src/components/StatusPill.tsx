import type { ServerState } from "../hooks";

export function StatusPill({ state }: { state: ServerState }) {
  let tone: "live" | "warn" | "down" | "idle";
  let label: string;
  let title: string | undefined;

  if (state.kind === "loading") {
    tone = "idle";
    label = "Connecting";
  } else if (state.kind === "unreachable") {
    tone = "down";
    label = "Server offline";
    title = state.error;
  } else if (!state.health.camera) {
    tone = "idle";
    label = "No camera";
    title = "The camera is turned off on the server (CAMERA_ENABLED=false)";
  } else if (state.health.camera.live) {
    tone = "live";
    label = state.health.camera.mock ? "Live (test image)" : "Live";
  } else {
    tone = "warn";
    label = "Camera offline";
    title = state.health.camera.lastError ?? undefined;
  }

  return (
    <span className={`pill pill--${tone}`} title={title} role="status">
      <span className="pill__dot" aria-hidden />
      {label}
    </span>
  );
}
