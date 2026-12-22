"""Distances, polylines and the Route type every provider returns."""

import math
from bisect import bisect_left
from dataclasses import dataclass
from itertools import pairwise

EARTH_RADIUS_MI = 3958.8
METERS_PER_MILE = 1609.344
MILES_PER_DEGREE = math.radians(1) * EARTH_RADIUS_MI
MAX_TIME_ERROR_S = 30

LatLon = tuple[float, float]


def miles_between(a: LatLon, b: LatLon) -> float:
    lat1, lat2 = math.radians(a[0]), math.radians(b[0])
    h = (
        math.sin((lat2 - lat1) / 2) ** 2
        + math.cos(lat1) * math.cos(lat2) * math.sin(math.radians(b[1] - a[1]) / 2) ** 2
    )
    return 2 * EARTH_RADIUS_MI * math.asin(min(1.0, math.sqrt(h)))


def decode_polyline(encoded: str, precision: int) -> list[LatLon]:
    """Google's encoded polyline format. OSRM uses 5 digits, Valhalla 6."""
    points: list[LatLon] = []
    index = lat = lon = 0
    while index < len(encoded):
        deltas = []
        for _ in range(2):
            shift = value = 0
            while True:
                if shift > 35:  # a coordinate needs 30 bits, and work grows with their square
                    raise ValueError("A number in the line is too long")
                chunk = ord(encoded[index]) - 63
                index += 1
                value |= (chunk & 0x1F) << shift
                shift += 5
                if chunk < 0x20:
                    break
            deltas.append(~(value >> 1) if value & 1 else value >> 1)
        lat += deltas[0]
        lon += deltas[1]
        points.append((lat / 10**precision, lon / 10**precision))
    return points


def interpolate(x: float, xs: list[float], ys: list[float]) -> float:
    """y at x on a rising series, held flat past either end."""
    i = bisect_left(xs, x)
    if i == 0:
        return ys[0]
    if i == len(xs):
        return ys[-1]
    span = xs[i] - xs[i - 1]
    return ys[i - 1] + (ys[i] - ys[i - 1]) * ((x - xs[i - 1]) / span if span else 0.0)


@dataclass(frozen=True, slots=True)
class Route:
    """A road path. `miles` and `seconds` are running totals at each point (driving time only)."""

    points: list[LatLon]
    miles: list[float]
    seconds: list[float]
    roads: list[str]  # main road numbers, longest stretch first

    @property
    def distance_mi(self) -> float:
        return self.miles[-1]

    @property
    def drive_s(self) -> float:
        return self.seconds[-1]

    def at_mile(self, mile: float) -> tuple[LatLon, float]:
        """Position and driving seconds at a distance along the route."""
        if mile >= self.distance_mi:  # several points can share the last mile, such as in a yard
            return self.points[-1], self.drive_s
        i = bisect_left(self.miles, mile)
        near = slice(max(i - 1, 0), i + 1)  # the points either side, or the end it's past
        miles, points = self.miles[near], self.points[near]
        lat = interpolate(mile, miles, [p[0] for p in points])
        lon = interpolate(mile, miles, [p[1] for p in points])
        return (lat, lon), interpolate(mile, miles, self.seconds[near])


def cumulative_miles(points: list[LatLon], total_mi: float) -> list[float]:
    """Running distance, scaled so the end matches the router's own total."""
    running = [0.0]
    for a, b in pairwise(points):
        running.append(running[-1] + miles_between(a, b))
    scale = total_mi / running[-1] if running[-1] else 1.0
    return [mile * scale for mile in running]


def simplify(route: Route, tolerance_mi: float) -> Route:
    """Douglas-Peucker. Drops points that change neither the drawn line nor the ETAs.

    A straight road can still have a speed change on it, so a point also stays when leaving it out
    would move the truck's time there by more than MAX_TIME_ERROR_S.
    """
    points = route.points
    keep = {0, len(points) - 1}
    stack = [(0, len(points) - 1)]
    while stack:
        first, last = stack.pop()
        if last - first < 2:
            continue
        a, b = points[first], points[last]
        lon_scale = math.cos(math.radians(a[0]))
        bx, by = (b[1] - a[1]) * lon_scale, b[0] - a[0]
        length_sq = bx * bx + by * by
        worst, worst_index = 0.0, first
        for i in range(first + 1, last):
            px, py = (points[i][1] - a[1]) * lon_scale, points[i][0] - a[0]
            t = max(0.0, min(1.0, (px * bx + py * by) / length_sq)) if length_sq else 0.0
            offset = (px - t * bx) ** 2 + (py - t * by) ** 2
            covered = route.miles[last] - route.miles[first]
            along = (route.miles[i] - route.miles[first]) / covered if covered else 0.0
            drive_s = route.seconds[first] + along * (route.seconds[last] - route.seconds[first])
            error = max(
                math.sqrt(offset) * MILES_PER_DEGREE / tolerance_mi,
                abs(route.seconds[i] - drive_s) / MAX_TIME_ERROR_S,
            )
            if error > worst:
                worst, worst_index = error, i
        if worst > 1:
            keep.add(worst_index)
            stack += [(first, worst_index), (worst_index, last)]
    order = sorted(keep)
    return Route(
        points=[points[i] for i in order],
        miles=[route.miles[i] for i in order],
        seconds=[route.seconds[i] for i in order],
        roads=route.roads,
    )
