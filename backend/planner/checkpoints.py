"""Where along a route the weather is read, when the truck gets there, and what it finds."""

import math
from collections.abc import Callable
from dataclasses import dataclass
from itertools import pairwise

from .geo import LatLon, Route
from .risk import Assessment, Conditions, assess

HOUR = 3600.0
ForecastAt = Callable[[LatLon, float], Conditions]


@dataclass(frozen=True, slots=True)
class Stop:
    """A checkpoint before any weather is attached."""

    mile: float
    from_mi: float  # the stretch of road this checkpoint stands for
    to_mi: float
    position: LatLon
    elapsed_s: float


@dataclass(frozen=True, slots=True)
class Checkpoint:
    stop: Stop
    eta: float  # unix seconds
    conditions: Conditions
    assessment: Assessment

    @property
    def covered_mi(self) -> float:
        return self.stop.to_mi - self.stop.from_mi


def with_rest(drive_s: float) -> float:
    """Elapsed time once required rest is added.

    US hours-of-service rules, simplified: 30 minutes off after 8 hours of driving and 10 hours
    off after 11. The 14-hour window and the 60/70-hour weekly limits aren't modelled.
    """
    full_shifts = max(0, math.ceil(drive_s / (11 * HOUR)) - 1)  # arriving at 11 h needs no rest
    this_shift = drive_s - full_shifts * 11 * HOUR
    return drive_s + full_shifts * 10.5 * HOUR + (0.5 * HOUR if this_shift > 8 * HOUR else 0)


def place_stops(route: Route, interval_mi: float, rest: bool) -> list[Stop]:
    """Origin, one stop per interval, destination. Each covers half the gap to its neighbours."""
    total = route.distance_mi
    marks = [0.0]
    while marks[-1] + interval_mi <= total - interval_mi / 4:
        marks.append(marks[-1] + interval_mi)
    marks.append(total)

    edges = [0.0, *((a + b) / 2 for a, b in pairwise(marks)), total]
    stops = []
    for i, mile in enumerate(marks):
        position, drive_s = route.at_mile(mile)
        elapsed = with_rest(drive_s) if rest else drive_s
        stops.append(Stop(mile, edges[i], edges[i + 1], position, elapsed))
    return stops


def track(route: Route, stops: list[Stop], rest: bool) -> list[tuple[float, float]]:
    """(elapsed seconds, mile) points that the truck moves between in straight lines.

    Checkpoints alone would show it creeping forward while the driver sleeps, so each rest adds a
    point where it stops and one where it sets off again.
    """
    points = [(stop.elapsed_s, stop.mile) for stop in stops]
    drive_s = [route.at_mile(stop.mile)[1] for stop in stops]
    if rest:
        shift = 11 * HOUR
        for start in range(math.ceil(drive_s[-1] / shift)):
            for stop_at in (start * shift + 8 * HOUR, (start + 1) * shift):
                if stop_at >= drive_s[-1]:
                    continue
                i = next(n for n, driven in enumerate(drive_s) if driven > stop_at)
                part = (stop_at - drive_s[i - 1]) / (drive_s[i] - drive_s[i - 1])
                mile = stops[i - 1].mile + part * (stops[i].mile - stops[i - 1].mile)
                points += [(with_rest(stop_at), mile), (with_rest(stop_at + 0.001), mile)]
    return sorted(points)


def evaluate(
    stops: list[Stop], depart: float, load_lb: float, forecast: ForecastAt
) -> list[Checkpoint]:
    """Read the forecast at each stop for the hour the truck is there."""
    checkpoints = []
    for stop in stops:
        eta = depart + stop.elapsed_s
        conditions = forecast(stop.position, eta)
        checkpoints.append(Checkpoint(stop, eta, conditions, assess(conditions, load_lb)))
    return checkpoints
