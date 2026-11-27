from .base import Sensor
from typing import Any

_registry: dict[str, Sensor] = {}


def register(sensor_id: str, sensor: Sensor) -> None:
    _registry[sensor_id] = sensor


def get(sensor_id: str) -> Sensor | None:
    return _registry.get(sensor_id)


def init_sensors() -> None:
    """Create hardware sensors and register() them here. Called from create_app
    so importing the package never touches hardware. No sensors are in use yet."""


def get_all_readings() -> dict[str, Any]:
    return {sid: s.read() for sid, s in _registry.items()}
