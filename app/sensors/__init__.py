from .base import Sensor
from typing import Any

_registry: dict[str, Sensor] = {}


def register(sensor_id: str, sensor: Sensor) -> None:
    _registry[sensor_id] = sensor


def get(sensor_id: str) -> Sensor | None:
    return _registry.get(sensor_id)


def init_sensors() -> None:
    """Create hardware sensors. Called from create_app so importing the
    package doesn't claim GPIO pins or start the camera."""
    from .motion import MotionSensor

    if "motion" not in _registry:
        register("motion", MotionSensor())


def get_all_readings() -> dict[str, Any]:
    return {sid: s.read() for sid, s in _registry.items()}
