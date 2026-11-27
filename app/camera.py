import atexit
import collections
import logging
import subprocess
import threading
import time
import config

logger = logging.getLogger(__name__)

_JPEG_SOI = b"\xff\xd8"
_JPEG_EOI = b"\xff\xd9"
# If this much data arrives without a complete frame, the stream is corrupt: drop it.
_MAX_BUFFER = 8 * 1024 * 1024
_RESTART_DELAY_MAX = 30.0
# A run longer than this counts as healthy and resets the restart backoff.
_HEALTHY_RUN_SECONDS = 60.0


class Camera:
    """Singleton that runs rpicam-vid, parses MJPEG frames from its stdout,
    and restarts it with backoff whenever it exits."""

    _instance: "Camera | None" = None
    _lock = threading.Lock()

    def __new__(cls) -> "Camera":
        with cls._lock:
            if cls._instance is None:
                inst = super().__new__(cls)
                inst._start()
                cls._instance = inst
        return cls._instance

    def _start(self) -> None:
        self._frame: bytes | None = None
        self._frame_time = 0.0  # time.monotonic() of the latest frame
        self._condition = threading.Condition()
        self._proc: subprocess.Popen | None = None
        self._stopping = threading.Event()
        self._runner = threading.Thread(target=self._run, daemon=True, name="camera")
        self._runner.start()
        atexit.register(self.stop)

    @staticmethod
    def _command() -> list[str]:
        return [
            "rpicam-vid",
            "--nopreview",
            "--timeout", "0",
            "--codec", "mjpeg",
            "--width", str(config.CAMERA_WIDTH),
            "--height", str(config.CAMERA_HEIGHT),
            "--framerate", str(config.CAMERA_FPS),
            "--output", "-",
        ]

    def _run(self) -> None:
        delay = 1.0
        while not self._stopping.is_set():
            started = time.monotonic()
            try:
                self._proc = subprocess.Popen(
                    self._command(),
                    stdout=subprocess.PIPE,
                    stderr=subprocess.PIPE,
                )
            except OSError:
                logger.exception("camera: failed to launch rpicam-vid")
            else:
                stderr_tail: collections.deque[str] = collections.deque(maxlen=20)
                drain = threading.Thread(
                    target=self._drain_stderr,
                    args=(self._proc.stderr, stderr_tail),
                    daemon=True,
                )
                drain.start()
                self._read_frames(self._proc.stdout)
                code = self._proc.wait()
                drain.join(timeout=1)
                if self._stopping.is_set():
                    break
                logger.error(
                    "camera: rpicam-vid exited with code %s; last output:\n%s",
                    code,
                    "\n".join(stderr_tail) or "(none)",
                )

            if time.monotonic() - started > _HEALTHY_RUN_SECONDS:
                delay = 1.0
            logger.info("camera: restarting rpicam-vid in %.0fs", delay)
            self._stopping.wait(delay)
            delay = min(delay * 2, _RESTART_DELAY_MAX)

    @staticmethod
    def _drain_stderr(stream, tail: collections.deque) -> None:
        # Keep only the last few lines so a failure can be explained without log spam.
        for line in iter(stream.readline, b""):
            tail.append(line.decode(errors="replace").rstrip())

    def _read_frames(self, stdout) -> None:
        buf = bytearray()
        while True:
            # read1 returns as soon as any data is available, instead of waiting for 64 KB.
            chunk = stdout.read1(65536)
            if not chunk:
                return
            buf += chunk
            while True:
                start = buf.find(_JPEG_SOI)
                if start == -1:
                    # Keep the last byte: it may be the first half of a marker.
                    del buf[:-1]
                    break
                end = buf.find(_JPEG_EOI, start + 2)
                if end == -1:
                    if start:
                        del buf[:start]
                    if len(buf) > _MAX_BUFFER:
                        logger.warning("camera: no frame end within %d bytes; discarding", _MAX_BUFFER)
                        buf.clear()
                    break
                frame = bytes(buf[start : end + 2])
                del buf[: end + 2]
                with self._condition:
                    self._frame = frame
                    self._frame_time = time.monotonic()
                    self._condition.notify_all()

    def read_frame(self, timeout: float = 5.0) -> bytes | None:
        """Block until the next frame arrives. Returns None if none arrives in `timeout`."""
        with self._condition:
            if not self._condition.wait(timeout):
                return None
            return self._frame

    def snapshot(self, timeout: float = 2.0, max_age: float = 2.0) -> bytes | None:
        """Return a recent frame (no older than `max_age` seconds), waiting up to
        `timeout` for one. Returns None rather than a stale frame from a dead camera."""

        def fresh() -> bool:
            return self._frame is not None and time.monotonic() - self._frame_time <= max_age

        with self._condition:
            if self._condition.wait_for(fresh, timeout):
                return self._frame
            return None

    def stop(self) -> None:
        self._stopping.set()
        proc = self._proc
        if proc and proc.poll() is None:
            proc.terminate()
            try:
                proc.wait(timeout=5)
            except subprocess.TimeoutExpired:
                proc.kill()
