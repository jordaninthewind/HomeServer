import logging
import threading
import time
from flask import Flask
from flask_cors import CORS
from flask_socketio import SocketIO, emit
from .routes import health, sensors, stream
import config

logger = logging.getLogger(__name__)

socketio = SocketIO(async_mode="threading", cors_allowed_origins="*")

_PRUNE_INTERVAL = 3600  # seconds between snapshot-retention sweeps


def _timelapse_loop() -> None:
    from .camera import Camera
    from .utils import prune_snapshots, save_snapshot

    # warm up the camera before entering the interval loop
    Camera()
    last_prune = 0.0
    while True:
        time.sleep(config.TIMELAPSE_INTERVAL)
        try:
            frame = Camera().snapshot(timeout=5.0)
            if frame is None:
                logger.warning("timelapse: snapshot returned no frame")
            else:
                path = save_snapshot(frame, config.SNAPSHOT_DIR, prefix="timelapse")
                logger.info("timelapse: saved %s", path)
        except Exception:
            logger.exception("timelapse: error saving snapshot")

        if time.monotonic() - last_prune >= _PRUNE_INTERVAL:
            last_prune = time.monotonic()
            try:
                n = prune_snapshots(config.SNAPSHOT_DIR, config.SNAPSHOT_RETENTION_DAYS)
                if n:
                    logger.info("timelapse: pruned %d old snapshots", n)
            except Exception:
                logger.exception("timelapse: error pruning snapshots")


def create_app():
    app = Flask(__name__)
    CORS(app)
    socketio.init_app(app)

    app.register_blueprint(health.bp)
    app.register_blueprint(sensors.bp)
    app.register_blueprint(stream.bp)

    from .sensors import get, init_sensors
    init_sensors()

    # MotionSensor saves the snapshot itself and includes its path in `data`.
    motion = get("motion")
    if motion:
        motion.on_trigger(lambda data: socketio.emit("motion", data))

    threading.Thread(target=_timelapse_loop, daemon=True, name="timelapse").start()

    @socketio.on("connect")
    def on_connect():
        from .sensors import get_all_readings
        emit("sensor_state", get_all_readings())

    return app
