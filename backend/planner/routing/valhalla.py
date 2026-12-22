"""Valhalla on FOSSGIS's public server. No key, and a real truck profile."""

import json
import math

from ..geo import LatLon, Route, cumulative_miles, decode_polyline, miles_between
from ..http import fetch_json
from .roads import longest_roads

URL = "https://valhalla1.openstreetmap.de/route"
TOP_SPEED_KPH = 105  # 65 mph, a common fleet limiter setting
TONNES_PER_LB = 0.000453592


def fetch(
    origin: LatLon, via: LatLon | None, destination: LatLon, gross_lb: float, depart: float
) -> list[Route]:
    locations: list[dict] = [{"lat": lat, "lon": lon} for lat, lon in (origin, destination)]
    if via:
        # Snap the via point to a major road so the detour stays on roads trucks use.
        far = miles_between(origin, destination) > 150
        locations.insert(
            1,
            {
                "lat": via[0],
                "lon": via[1],
                "type": "through",
                "search_cutoff": 60_000,
                "search_filter": {"min_road_class": "motorway" if far else "primary"},
            },
        )
    tonnes = math.ceil(gross_lb * TONNES_PER_LB * 10) / 10  # up, so no weight limit is missed
    body = {
        "locations": locations,
        "costing": "truck",
        "costing_options": {"truck": {"weight": tonnes, "top_speed": TOP_SPEED_KPH}},
        "alternates": 0 if via else 2,
        "units": "miles",
    }
    payload = fetch_json("Valhalla", "POST", URL, content=json.dumps(body))
    trips = [payload["trip"], *(other["trip"] for other in payload.get("alternates", []))]
    return [parse_trip(trip) for trip in trips]


def parse_trip(trip: dict) -> Route:
    points: list[LatLon] = []
    seconds: list[float] = []
    roads: list[tuple[str, float]] = []
    for leg in trip["legs"]:
        shape = decode_polyline(leg["shape"], 6)
        miles = cumulative_miles(shape, leg["summary"]["length"])
        # Valhalla times each maneuver, so spread its time over its own stretch of road.
        times = [0.0] * len(shape)
        clock = 0.0
        for step in leg["maneuvers"]:
            first, last = step["begin_shape_index"], step["end_shape_index"]
            length = miles[last] - miles[first]
            for i in range(first, last + 1):
                part = (miles[i] - miles[first]) / length if length else 1.0
                times[i] = clock + step["time"] * part
            clock += step["time"]
            roads += [(name, step["length"]) for name in step.get("street_names", [])]
        offset = seconds[-1] if seconds else 0.0
        points += shape
        seconds += [offset + value for value in times]
    return Route(
        points=points,
        miles=cumulative_miles(points, trip["summary"]["length"]),
        seconds=seconds,
        roads=longest_roads(roads),
    )
