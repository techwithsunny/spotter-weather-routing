"""A made-up storm for demos, so every tier and a load rule can be seen on a calm day.

Only used when the user turns it on. The API and the UI both label it as simulated.
"""

import math

from .geo import LatLon, interpolate, miles_between
from .risk import Conditions


class SimulatedStorm:
    """Callable like Forecast. A windy, snowy band that crosses the trip from west to east."""

    cell_size = 0.0

    def __init__(self, origin: LatLon, destination: LatLon, depart: float, drive_s: float) -> None:
        self._middle = (
            (origin[0] + destination[0]) / 2,
            (origin[1] + destination[1]) / 2,
        )
        self._depart = depart
        self._peak = depart + drive_s / 2
        self._radius = max(miles_between(origin, destination) * 0.3, 15.0)

    def __call__(self, place: LatLon, when: float) -> Conditions:
        hours = (when - self._peak) / 3600
        lat, lon = self._middle
        # Drifts north-east at 12 mph and sits just north of the direct line at the peak.
        center = (
            lat + self._radius * 0.35 / 69 + hours * 5 / 69,
            lon + hours * 11 / (69 * math.cos(math.radians(lat))),
        )
        distance = miles_between(place, center) / self._radius
        strength = interpolate(distance, [0.0, 0.35, 1.0, 1.8], [1.0, 0.8, 0.35, 0.0])
        strength *= math.exp(-((hours / 16) ** 2))
        wind = round(9 + 50 * strength, 1)
        # Rain and snow reach "high" out at the edge, before a loaded truck's wind limits take over.
        return Conditions(
            wind_mph=wind,
            rain_in_hr=round(0.7 * strength if place[0] < center[0] else 0.0, 3),
            snow_in_hr=round(3.0 * strength if place[0] >= center[0] else 0.0, 3),
            gust_mph=round(wind * 1.35, 1),
        )
