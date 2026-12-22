"""TomTom Routing API, used when TOMTOM_API_KEY is set."""

from datetime import UTC, datetime

from django.conf import settings

from ..geo import METERS_PER_MILE, LatLon, Route, cumulative_miles, interpolate
from ..http import fetch_json
from ..limits import spend_tomtom
from .roads import longest_roads

URL = "https://api.tomtom.com/routing/1/calculateRoute/"
KG_PER_LB = 0.453592


def fetch(
    origin: LatLon, via: LatLon | None, destination: LatLon, gross_lb: float, depart: float
) -> list[Route]:
    stops = [origin, *([via] if via else []), destination]
    params: dict[str, object] = {
        "key": settings.TOMTOM_API_KEY,
        "travelMode": "truck",
        "vehicleCommercial": "true",
        "vehicleWeight": round(gross_lb * KG_PER_LB),
        "vehicleMaxSpeed": 105,
        "traffic": "true",
        "maxAlternatives": 0 if via else 2,
        "extendedRouteRepresentation": ["distance", "travelTime"],
        "sectionType": "importantRoadStretch",
    }
    if depart > datetime.now(UTC).timestamp() + 60:
        params["departAt"] = datetime.fromtimestamp(depart, UTC).strftime("%Y-%m-%dT%H:%M:%SZ")
    path = ":".join(f"{lat:.5f},{lon:.5f}" for lat, lon in stops)
    payload = fetch_json("TomTom", "GET", f"{URL}{path}/json", spend_tomtom, params=params)
    return [parse_route(route) for route in payload["routes"]]


def parse_route(route: dict) -> Route:
    points = [
        (point["latitude"], point["longitude"]) for leg in route["legs"] for point in leg["points"]
    ]
    # Progress lists only some points. TomTom's docs say to interpolate the ones between by their
    # distance along the line.
    progress = route["progress"]
    along = cumulative_miles(points, 1.0)
    index = [along[entry["pointIndex"]] for entry in progress]
    miles = [entry["distanceInMeters"] / METERS_PER_MILE for entry in progress]
    seconds = [float(entry["travelTimeInSeconds"]) for entry in progress]
    all_miles = [interpolate(place, index, miles) for place in along]
    roads = [
        (
            number["text"],
            all_miles[section["endPointIndex"]] - all_miles[section["startPointIndex"]],
        )
        for section in route.get("sections", [])
        for number in section.get("roadNumbers", [])
    ]
    return Route(
        points,
        all_miles,
        [interpolate(place, index, seconds) for place in along],
        longest_roads(roads),
    )
