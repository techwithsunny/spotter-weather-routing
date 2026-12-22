"""Three distinct routes from whichever routing engine can serve the trip."""

import hashlib
import logging
import math
import operator
import threading
import time
from collections.abc import Callable, Iterator
from dataclasses import dataclass
from itertools import accumulate, pairwise

from django.conf import settings
from django.core.cache import caches

from ..errors import PlannerError
from ..geo import LatLon, Route, miles_between, simplify
from ..limits import OVER_SHARE, keep_back, once, time_left, tomtom_room
from . import osrm, tomtom, valhalla

log = logging.getLogger(__name__)

WANTED = 3
VALHALLA_MAX_MILES = 930  # the public server's limit is 1,500 km between the ends
MAX_SHARED = 0.85  # a route that shares more road than this is a duplicate
MAX_DETOUR = 1.6  # of the fastest route's time
MAX_DOUBLED_BACK = 0.03  # share of a route that may retrace itself, such as an interchange loop
# How far to the side of the direct line to place a via point, as a fraction of its length.
SIDE_STEPS = (0.22, -0.22, 0.12, -0.12, 0.35, -0.35)
MIN_MILES = 0.5  # both ends can snap to the same spot on the road, which isn't a trip
CACHE_SECONDS = 60 * 60
WEATHER_SECONDS = 15.0  # of a trip's time, kept back for the forecast
NO_TOMTOM = ":no-tomtom"  # ends the cache key of routes found without all of TomTom's
RETRY_SECONDS = 2 * 60  # for a second-best answer, which may only mean a provider was busy
# What a real answer stays well inside. Coast to coast is about 3,000 miles and tens of thousands
# of points. We ask for three routes.
MAX_ROUTES = 10
MAX_POINTS = 250_000
MAX_MILES = 10_000.0
MAX_DRIVE_S = MAX_MILES / 20 * 3600  # at 20 mph
MAX_MPH = 100.0
ROUNDING = 1e-6  # how far a running total may slip back, in miles or seconds

# (origin, via or None, destination, gross weight, departure) -> routes
Fetch = Callable[[LatLon, LatLon | None, LatLon, float, float], list[Route]]


@dataclass(frozen=True, slots=True)
class Provider:
    name: str
    fetch: Fetch
    truck_rules: bool
    max_miles: float
    pause_s: float  # between calls, to respect a shared public server
    uses_departure: bool = False


@dataclass(frozen=True, slots=True)
class RouteSet:
    provider: str
    truck_rules: bool
    routes: list[Route]


def _providers(direct_mi: float) -> list[Provider]:
    every = [
        Provider("TomTom", tomtom.fetch, True, math.inf, 0.25, uses_departure=True),
        Provider("Valhalla", valhalla.fetch, True, VALHALLA_MAX_MILES, 1.0),
        Provider("OSRM", osrm.fetch, False, math.inf, 1.0),
    ]
    return [
        provider
        for provider in every
        if direct_mi <= provider.max_miles
        and (provider.name != "TomTom" or settings.TOMTOM_API_KEY)
    ]


def find_routes(origin: LatLon, destination: LatLon, gross_lb: float, depart: float) -> RouteSet:
    """Routes sorted fastest first. Raises only if every provider fails."""
    providers = _providers(miles_between(origin, destination))
    # Only TomTom uses the departure time. To the quarter hour, or each second would be a new trip.
    when = int(depart) // 900 if providers[0].uses_departure else 0
    trip = f"{origin}:{destination}:{gross_lb}:{when}"
    key = "routes:" + hashlib.sha256(trip.encode()).hexdigest()
    if providers[0].name == "TomTom" and not caches["routes"].get(key) and not tomtom_room():
        # Kept apart, so one visitor's used-up share doesn't pick the router for everyone.
        providers, key = providers[1:], key + NO_TOMTOM

    with keep_back(WEATHER_SECONDS):
        return once(key, lambda: _find(key, providers, origin, destination, gross_lb, depart))


def _find(
    key: str,
    providers: list[Provider],
    origin: LatLon,
    destination: LatLon,
    gross_lb: float,
    depart: float,
) -> RouteSet:
    cache = caches["routes"]
    if (cached := cache.get(key)) is not None:
        return cached
    failure: PlannerError | None = None
    found: RouteSet | None = None
    troubles: set[str] = set()  # why a provider may have had more routes than it gave
    for provider in providers:
        if found and not provider.truck_rules:
            break  # two truck routes beat three car routes
        missed: set[str] = set()
        try:
            routes = _collect(provider, origin, destination, gross_lb, depart, missed)
        except PlannerError as error:
            log.warning("%s gave no route: %s", provider.name, error.code)
            failure = error
            troubles.add(error.code)
            continue
        if len(routes) < WANTED:
            troubles |= missed
        if routes and (found is None or len(routes) > len(found.routes)):
            found = RouteSet(provider.name, provider.truck_rules, routes)
        if found and len(found.routes) == WANTED:
            break
    if found:
        best = (
            not troubles
            and len(found.routes) == WANTED
            and found.truck_rules == providers[0].truck_rules
        )
        if OVER_SHARE in troubles:
            key += NO_TOMTOM  # this visitor's share ran out halfway
        if best:
            cache.set(key, found, CACHE_SECONDS)
        else:
            cache.add(key, found, RETRY_SECONDS)  # never in place of a better one
        return found
    failure = failure or PlannerError(
        "no_route", "No truck route was found between these places.", 422
    )
    if failure.code in ("upstream_rejected", OVER_SHARE):
        failure = PlannerError(
            "no_route",
            "No truck route was found between these places. Try a nearby city or a lighter load.",
            422,
        )
    raise failure


def _collect(
    provider: Provider,
    origin: LatLon,
    destination: LatLon,
    gross_lb: float,
    depart: float,
    missed: set[str],
) -> list[Route]:
    pool: list[Route] = []
    direct: list[Route] = []
    kept: list[Route] = []
    for route in _candidates(provider, origin, destination, gross_lb, depart, missed):
        if route.distance_mi < MIN_MILES:
            continue
        pool.append(route)
        if doubled_back(route) <= MAX_DOUBLED_BACK:
            direct.append(route)
        kept = _choose(direct or pool)
        if len(kept) == WANTED:
            break
    # Tolerance grows with the trip: 50 ft on a short hop, about 500 ft coast to coast.
    return [simplify(route, min(0.01 + route.distance_mi * 3e-5, 0.1)) for route in kept]


def _candidates(
    provider: Provider,
    origin: LatLon,
    destination: LatLon,
    gross_lb: float,
    depart: float,
    missed: set[str],
) -> Iterator[Route]:
    """The provider's own alternatives, then real routes through a point off to one side."""
    yield from _ask(provider, origin, None, destination, gross_lb, depart)
    for side in SIDE_STEPS:
        if time_left() < 1:
            missed.add("busy")
            return
        via = side_point(origin, destination, side)
        try:
            yield from _ask(provider, origin, via, destination, gross_lb, depart)
        except PlannerError as error:
            # A via point can land in a lake or a desert. The next one may not.
            log.info("%s: via point at %+.2f gave %s", provider.name, side, error.code)
            if error.code != "upstream_rejected":
                missed.add(error.code)
            if error.code in ("rate_limited", OVER_SHARE):
                return


_turn = threading.Lock()
_next_call: dict[str, float] = {}


def _ask(
    provider: Provider,
    origin: LatLon,
    via: LatLon | None,
    destination: LatLon,
    gross_lb: float,
    depart: float,
) -> list[Route]:
    """One call to a provider, spaced out so that concurrent trips share its rate limit."""
    with _turn:
        turn = max(_next_call.get(provider.name, -math.inf), time.monotonic())
        if turn - time.monotonic() > time_left():
            raise PlannerError("busy", f"{provider.name} has a queue.", 503, retry_after=10)
        _next_call[provider.name] = turn + provider.pause_s
    time.sleep(max(0.0, turn - time.monotonic()))
    try:
        routes = provider.fetch(origin, via, destination, gross_lb, depart)
        _check(routes)
        return routes
    except (AttributeError, KeyError, IndexError, TypeError, ValueError, OverflowError) as error:
        log.warning("%s sent a route that can't be read: %r", provider.name, error)
        raise PlannerError("upstream", f"{provider.name} sent an unreadable answer.") from error


def _check(routes: list[Route]) -> None:
    """Refuse numbers no real route has. Later steps do work for every mile, so they must add up."""
    if len(routes) > MAX_ROUTES:
        raise ValueError(f"{len(routes)} routes")
    for route in routes:
        if not 2 <= len(route.points) <= MAX_POINTS:
            raise ValueError(f"{len(route.points)} points")
        # Both tests are written so that nan fails too.
        if not all(-90 <= lat <= 90 and -180 <= lon <= 180 for lat, lon in route.points):
            raise ValueError("a point off the map")
        for totals, most in ((route.miles, MAX_MILES), (route.seconds, MAX_DRIVE_S)):
            if len(totals) != len(route.points):
                raise ValueError(f"{len(totals)} totals for {len(route.points)} points")
            # Every step counts, because a stretch backwards can hide a huge one.
            rising = all(b >= a - ROUNDING for a, b in pairwise(totals))
            if not (0 <= totals[0] < 1 and rising and totals[-1] <= most):
                raise ValueError(f"totals from {totals[0]} to {totals[-1]} that don't add up")
        # No stretch may be faster than any road, or the truck would be early for its weather.
        ahead = [m - s / 3600 * MAX_MPH for m, s in zip(route.miles, route.seconds, strict=True)]
        gains = map(operator.sub, ahead, accumulate(ahead, min))
        if max(gains) > MIN_MILES:
            raise ValueError("a stretch faster than any road")


def side_point(origin: LatLon, destination: LatLon, side: float) -> LatLon:
    """A point level with the middle of the trip, pushed sideways by a fraction of its length."""
    lat, lon = (origin[0] + destination[0]) / 2, (origin[1] + destination[1]) / 2
    scale = math.cos(math.radians(lat))
    north, east = destination[0] - origin[0], (destination[1] - origin[1]) * scale
    return lat + east * side, lon - north * side / scale


def _choose(pool: list[Route]) -> list[Route]:
    """The fastest route, then each next fastest that is a different road and not a long detour."""
    ranked = sorted(pool, key=lambda route: route.drive_s)
    size = _cell_size(pool[0])  # one size for all, or the footprints can't be compared
    kept: list[Route] = []
    taken: list[set[tuple[int, int]]] = []
    for route in ranked:
        if route.drive_s > MAX_DETOUR * ranked[0].drive_s:
            break
        mine = footprint(route, size)
        if all(shared(mine, other) < MAX_SHARED for other in taken):
            kept.append(route)
            taken.append(mine)
    return kept[:WANTED]


def _cell_size(route: Route) -> float:
    """Cells for comparing routes, in degrees: about 0.4 miles on short trips, 3 on long ones."""
    return min(max(route.distance_mi / 20_000, 0.006), 0.05)


def _walk(route: Route, step_mi: float) -> Iterator[tuple[float, LatLon]]:
    """Points along the route at least every `step_mi`."""
    for i in range(1, len(route.points)):
        (lat1, lon1), (lat2, lon2) = route.points[i - 1], route.points[i]
        start, length = route.miles[i - 1], route.miles[i] - route.miles[i - 1]
        parts = max(1, math.ceil(length / step_mi))
        for n in range(parts):
            f = n / parts
            yield start + length * f, (lat1 + (lat2 - lat1) * f, lon1 + (lon2 - lon1) * f)


def footprint(route: Route, size: float) -> set[tuple[int, int]]:
    return {(round(lat / size), round(lon / size)) for _, (lat, lon) in _walk(route, size * 35)}


def shared(a: set[tuple[int, int]], b: set[tuple[int, int]]) -> float:
    """Share of a's cells that are on or next to b's."""
    near = {(x + dx, y + dy) for x, y in b for dx in (-1, 0, 1) for dy in (-1, 0, 1)}
    return len(a & near) / len(a)


def doubled_back(route: Route) -> float:
    """Share of the route that passes a place it already passed over 2 miles earlier."""
    size = 0.004  # about a quarter mile, wide enough to pair both sides of a divided highway
    first_seen: dict[tuple[int, int], float] = {}
    repeated = 0.0
    walk = [*_walk(route, size * 35), (route.distance_mi, route.points[-1])]
    # Counted in miles, so a stretch with many points weighs no more than a straight one.
    for (mile, (lat, lon)), (next_mile, _) in pairwise(walk):
        cell = (round(lat / size), round(lon / size))
        if mile - first_seen.setdefault(cell, mile) > 2:
            repeated += next_mile - mile
    return repeated / route.distance_mi if route.distance_mi else 0.0
