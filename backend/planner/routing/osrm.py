"""OSRM's public demo server, for trips too long for the public Valhalla server.

It only has a car profile. Speeds are capped at 65 mph so ETAs suit a truck, and the UI says
that truck restrictions weren't checked.
"""

from ..geo import METERS_PER_MILE, LatLon, Route, decode_polyline
from ..http import fetch_json
from .roads import longest_roads

URL = "https://router.project-osrm.org/route/v1/driving/"
TOP_SPEED_MPS = 65 * METERS_PER_MILE / 3600


def fetch(
    origin: LatLon, via: LatLon | None, destination: LatLon, gross_lb: float, depart: float
) -> list[Route]:
    stops = [origin, *([via] if via else []), destination]
    payload = fetch_json(
        "OSRM",
        "GET",
        URL + ";".join(f"{lon:.5f},{lat:.5f}" for lat, lon in stops),
        params={
            "overview": "full",
            "geometries": "polyline",
            "annotations": "duration,distance",
            "steps": "true",
            "alternatives": "false" if via else "3",
            "continue_straight": "true",
        },
    )
    return [parse_route(route) for route in payload["routes"]]


def parse_route(route: dict) -> Route:
    miles, seconds = [0.0], [0.0]
    roads: list[tuple[str, float]] = []
    for leg in route["legs"]:
        notes = leg["annotation"]
        # Annotations leave out the time spent turning, so spread that over the leg.
        turns = leg["duration"] / max(sum(notes["duration"]), 1)
        for meters, duration in zip(notes["distance"], notes["duration"], strict=True):
            miles.append(miles[-1] + meters / METERS_PER_MILE)
            seconds.append(seconds[-1] + max(duration * turns, meters / TOP_SPEED_MPS))
        roads += [(step["ref"], step["distance"]) for step in leg["steps"] if step.get("ref")]
    points = decode_polyline(route["geometry"], 5)
    return Route(points, miles, seconds, longest_roads(roads))
