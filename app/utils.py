import logging
import os
import time
from datetime import datetime, timezone

logger = logging.getLogger(__name__)

# motion_ is kept so snapshots from the old motion sensor still age out.
_SNAPSHOT_PREFIXES = ("motion_", "timelapse_")


def save_snapshot(frame: bytes, directory: str, prefix: str) -> str:
    os.makedirs(directory, exist_ok=True)
    now = datetime.now(timezone.utc)
    # Millisecond precision so two snapshots in the same second don't overwrite each other.
    timestamp = now.strftime("%Y%m%dT%H%M%S") + f"{now.microsecond // 1000:03d}Z"
    base = os.path.join(directory, f"{prefix}_{timestamp}")
    path, n = f"{base}.jpg", 1
    while True:
        try:
            # "xb" fails instead of overwriting if the name is already taken.
            with open(path, "xb") as f:
                f.write(frame)
            return path
        except FileExistsError:
            path, n = f"{base}_{n}.jpg", n + 1


def prune_snapshots(directory: str, max_age_days: float) -> int:
    """Delete snapshots older than `max_age_days`. Only touches files this app
    wrote (motion_*.jpg, timelapse_*.jpg). Returns the number deleted."""
    if max_age_days <= 0 or not os.path.isdir(directory):
        return 0
    cutoff = time.time() - max_age_days * 86400
    deleted = 0
    for entry in os.scandir(directory):
        if not (entry.is_file() and entry.name.endswith(".jpg") and entry.name.startswith(_SNAPSHOT_PREFIXES)):
            continue
        try:
            if entry.stat().st_mtime < cutoff:
                os.remove(entry.path)
                deleted += 1
        except OSError:
            logger.exception("prune: could not remove %s", entry.path)
    return deleted
