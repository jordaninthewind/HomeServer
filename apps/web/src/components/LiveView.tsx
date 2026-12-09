import { useEffect, useRef, useState } from "react";
import type { CameraStatus, CaptureSource, Snapshot } from "@homeserver/shared";
import { api, STREAM_URL } from "../api";
import { useNow, usePageVisible } from "../hooks";
import { formatTime } from "../format";
import { useTabActive } from "../tabs";

const RETRY_MS = 3_000;

interface Props {
  camera: CameraStatus | undefined;
  /** Whether the user wants the stream on. It is still closed while the tab or page is hidden. */
  streaming: boolean;
  onStreamingChange: (streaming: boolean) => void;
  onSnapshot: (snapshot: Snapshot) => void;
}

export function LiveView({ camera, streaming, onStreamingChange, onSnapshot }: Props) {
  const pageVisible = usePageVisible();
  const tabActive = useTabActive();
  const visible = pageVisible && tabActive;
  const now = useNow();
  const frameRef = useRef<HTMLDivElement>(null);
  // Bumped to force the <img> to open a fresh stream connection.
  const [attempt, setAttempt] = useState(0);
  const [streamState, setStreamState] = useState<"connecting" | "playing" | "error">("connecting");
  const [saving, setSaving] = useState(false);
  const [toast, setToast] = useState<{ text: string; error?: boolean } | null>(null);

  // Show "Connecting…" again when the stream reopens after being hidden.
  useEffect(() => {
    if (visible) setStreamState("connecting");
  }, [visible]);

  // Retry after a dropped connection.
  useEffect(() => {
    if (streamState !== "error") return;
    const timer = setTimeout(() => {
      setStreamState("connecting");
      setAttempt((n) => n + 1);
    }, RETRY_MS);
    return () => clearTimeout(timer);
  }, [streamState]);

  // Reconnect when the camera comes back after an outage.
  const live = camera?.live ?? false;
  const wasLive = useRef(live);
  useEffect(() => {
    if (live && !wasLive.current) setAttempt((n) => n + 1);
    wasLive.current = live;
  }, [live]);

  useEffect(() => {
    if (!toast) return;
    const timer = setTimeout(() => setToast(null), 2_500);
    return () => clearTimeout(timer);
  }, [toast]);

  const takeSnapshot = async () => {
    setSaving(true);
    try {
      const snapshot = await api.takeSnapshot();
      onSnapshot(snapshot);
      setToast({ text: "Snapshot saved" });
    } catch (err) {
      setToast({ text: `Couldn't save snapshot: ${(err as Error).message}`, error: true });
    } finally {
      setSaving(false);
    }
  };

  const startStream = () => {
    setStreamState("connecting");
    setAttempt((n) => n + 1);
    onStreamingChange(true);
  };

  const stopStream = () => {
    onStreamingChange(false);
    if (document.fullscreenElement) void document.exitFullscreen();
  };

  const toggleFullscreen = () => {
    if (document.fullscreenElement) void document.exitFullscreen();
    else void frameRef.current?.requestFullscreen();
  };

  const aspect = camera ? `${camera.width} / ${camera.height}` : "16 / 9";
  // No src while stopped or the tab is hidden: closing the stream saves bandwidth over ngrok.
  const src = streaming && visible ? `${STREAM_URL}?a=${attempt}` : undefined;
  const overlay =
    !streaming ? null
    : !pageVisible ? "Paused while this tab is in the background"
    : camera && !camera.live ? "Camera offline. Waiting for it to come back…"
    : streamState === "error" ? "Connection lost. Reconnecting…"
    : streamState === "connecting" ? "Connecting…"
    : null;

  return (
    <section className="card live">
      <div className="live__frame" ref={frameRef} style={{ aspectRatio: aspect }} onDoubleClick={streaming ? toggleFullscreen : undefined}>
        {src && (
          <img
            key={attempt}
            src={src}
            alt="Live camera feed"
            onLoad={() => setStreamState("playing")}
            onError={() => setStreamState("error")}
          />
        )}
        {!streaming && (
          <div className="live__overlay">
            <button type="button" className="btn btn--primary btn--large" onClick={startStream}>
              <Icon path="M7 4l13 8-13 8z" />
              Start streaming
            </button>
          </div>
        )}
        {overlay && <div className="live__overlay">{overlay}</div>}
        <div className="live__badge">
          {streaming && streamState === "playing" && visible && <span className="live__rec" aria-hidden />}
          {formatTime(now)}
        </div>
        {toast && <div className={`toast${toast.error ? " toast--error" : ""}`}>{toast.text}</div>}
      </div>

      <div className="live__bar">
        <div className="live__meta">
          {camera && (
            <>
              {cameraName(camera)} · {camera.width}×{camera.height} · {camera.fps} fps
              {camera.restarts > 0 && ` · ${camera.restarts} restart${camera.restarts === 1 ? "" : "s"}`}
            </>
          )}
        </div>
        <div className="live__actions">
          {streaming ? (
            <button type="button" className="btn" onClick={stopStream}>
              <Icon path="M6 5h4v14H6z M14 5h4v14h-4z" />
              Stop
            </button>
          ) : (
            <button type="button" className="btn" onClick={startStream}>
              <Icon path="M7 4l13 8-13 8z" />
              Start
            </button>
          )}
          <button type="button" className="btn" onClick={toggleFullscreen} disabled={!streaming}>
            <Icon path="M4 9V4h5M20 9V4h-5M4 15v5h5M20 15v5h-5" />
            Fullscreen
          </button>
          <button type="button" className="btn btn--primary" onClick={takeSnapshot} disabled={saving || !live}>
            <Icon path="M4 8h3l2-3h6l2 3h3v11H4z M12 17a4 4 0 1 0 0-8 4 4 0 0 0 0 8z" />
            {saving ? "Saving…" : "Snapshot"}
          </button>
        </div>
      </div>
    </section>
  );
}

const SOURCE_NAMES: Record<CaptureSource, string> = { usb: "USB camera", rpicam: "Pi camera", mock: "Test image" };

/** E.g. "USB camera", or "USB camera on the Pi" for one reached through the capture service. */
function cameraName(camera: CameraStatus): string {
  const name = camera.source ? SOURCE_NAMES[camera.source] : "Camera";
  return camera.remote ? `${name} on the Pi` : name;
}

export function Icon({ path, size = 16 }: { path: string; size?: number }) {
  return (
    <svg viewBox="0 0 24 24" width={size} height={size} fill="none" stroke="currentColor" strokeWidth="2"
      strokeLinecap="round" strokeLinejoin="round" aria-hidden>
      <path d={path} />
    </svg>
  );
}
