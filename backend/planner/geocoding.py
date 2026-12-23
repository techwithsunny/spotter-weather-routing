"""Place search with Photon, or Open-Meteo when Photon is down, plus offline time zones."""

import logging
from collections.abc import Callable
from functools import partial

from django.core.cache import caches
from tzfpy import get_tz

from .errors import PlannerError
from .geo import LatLon
from .http import fetch_json
from .limits import keep_back, once, search_slot, spend_search, spend_weather

log = logging.getLogger(__name__)
PHOTON = "https://photon.komoot.io/api/"
OPEN_METEO = "https://geocoding-api.open-meteo.com/v1/search"
WEST, SOUTH, EAST, NORTH = LOWER_48 = (-125, 24.4, -66.9, 49.4)
CACHE_SECONDS = 24 * 60 * 60
EMPTY_SECONDS = 10 * 60  # so that one bad answer doesn't last all day
BACKUP_SECONDS = 4.0  # of a search's 8, kept for the backup
REST_SECONDS = 5 * 60  # how long Photon isn't asked after it fails, and a backup answer is kept
RESTING = "photon-resting"  # can't be a search's key, which is hex


def in_lower_48(lat: float, lon: float) -> bool:
    return SOUTH <= lat <= NORTH and WEST <= lon <= EAST  # False for nan


def timezone_at(place: LatLon) -> str:
    return get_tz(place[1], place[0]) or "UTC"


def search(query: str, visitor: str) -> list[dict]:
    query = query.strip().lower()  # what is sent and what the answer is kept under must match
    cache, key = caches["places"], query.encode().hex()
    if (cached := cache.get(key)) is not None:
        return cached
    with search_slot(visitor):
        # Per visitor, because the backup can refuse one visitor whose share is used up.
        return once(f"place:{visitor}:{key}", lambda: _find(key, query))


def _find(key: str, query: str) -> list[dict]:
    cache = caches["places"]
    if (cached := cache.get(key)) is not None:  # found by the same search a moment ago
        return cached
    if not cache.get(RESTING):
        try:
            with keep_back(BACKUP_SECONDS):
                places = _ask_photon(query)
        except PlannerError as error:
            if error.code == "busy":  # our own limit, which the backup mustn't get around
                raise
            if error.status == 503:  # down or used up, and not just one odd answer
                # add() leaves a rest that another search has just started as it is.
                cache.add(RESTING, True, error.retry_after or REST_SECONDS)
        else:
            cache.set(key, places, CACHE_SECONDS if places else EMPTY_SECONDS)
            return places
    try:
        places = _ask_open_meteo(query)
    except PlannerError as error:
        message = "Place search isn't working right now. Try again in a minute."
        raise PlannerError(error.code, message, error.status, error.retry_after) from error
    if places:  # nothing found may only mean that it was an address, which Photon would know
        cache.add(key, places, REST_SECONDS)  # never over an answer Photon just gave someone else
    return places


def _ask_photon(query: str) -> list[dict]:
    box = ",".join(map(str, LOWER_48))
    params = {"q": query, "limit": 12, "lang": "en", "bbox": box}
    payload = fetch_json("Photon", "GET", PHOTON, spend_search, params=params)
    return _read("Photon", lambda: payload["features"])


def _ask_open_meteo(query: str) -> list[dict]:
    """Towns only. It doesn't know streets."""
    name = "Open-Meteo place search"
    params = {"name": query, "count": 12, "countryCode": "US", "language": "en", "format": "json"}
    # Its terms don't say whether a search uses up the free weather limit, so it's counted there.
    payload = fetch_json(name, "GET", OPEN_METEO, partial(spend_weather, 1), params=params)
    return _read(name, lambda: _like_photon(payload))


def _like_photon(payload: dict) -> list[dict]:
    return [
        {
            "properties": {
                "name": found["name"],
                "state": found.get("admin1"),
                "countrycode": found.get("country_code"),
            },
            "geometry": {"coordinates": [found["longitude"], found["latitude"]]},
        }
        for found in payload.get("results", [])  # left out when nothing matched
        if found.get("feature_code", "").startswith("PPL")  # a town, not a mountain or an airport
    ]


def _read(name: str, features: Callable[[], list]) -> list[dict]:
    try:
        return _parse(features())
    except (AttributeError, KeyError, TypeError, ValueError) as error:
        log.warning("%s: unreadable answer", name)
        raise PlannerError("upstream", f"{name} sent an unreadable answer.") from error


def _parse(features: list) -> list[dict]:
    """The first six different places in the lower 48 states."""
    places: list[dict] = []
    if not isinstance(features, list):
        raise TypeError("features isn't a list")
    for feature in features:
        facts = feature["properties"]
        label = _label(facts)
        if facts.get("countrycode") != "US" or label in {place["label"] for place in places}:
            continue
        label.encode()  # raises on half a character, which couldn't be sent to the page
        lon, lat = feature["geometry"]["coordinates"]
        if not (abs(lat) <= 90 and abs(lon) <= 180):  # also true for nan
            raise ValueError("a place off the map")
        if not in_lower_48(lat, lon):  # a trip couldn't start or end there
            continue
        places.append(
            {
                "label": label,
                "lat": round(lat, 5),
                "lon": round(lon, 5),
                "timezone": timezone_at((lat, lon)),
            }
        )
    return places[:6]


def _label(facts: dict) -> str:
    street = " ".join(filter(None, (facts.get("housenumber"), facts.get("street"))))
    name = facts.get("name") or street
    if facts.get("osm_value") == "county":
        name += " County"
    parts = [name, street, facts.get("city"), facts.get("state")]
    return ", ".join(dict.fromkeys(part for part in parts if part))
