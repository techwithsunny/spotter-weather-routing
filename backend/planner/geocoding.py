"""Place search with Photon (OpenStreetMap data, no key), plus offline time zones."""

from django.core.cache import caches
from tzfpy import get_tz

from .errors import PlannerError
from .geo import LatLon
from .http import fetch_json
from .limits import once, search_slot, spend_search

URL = "https://photon.komoot.io/api/"
LOWER_48 = "-125,24.4,-66.9,49.4"
CACHE_SECONDS = 24 * 60 * 60
EMPTY_SECONDS = 10 * 60  # so that one bad answer doesn't last all day


def timezone_at(place: LatLon) -> str:
    return get_tz(place[1], place[0]) or "UTC"


def search(query: str, visitor: str) -> list[dict]:
    query = query.strip().lower()  # what is sent and what the answer is kept under must match
    cache, key = caches["places"], query.encode().hex()
    if (cached := cache.get(key)) is not None:
        return cached
    with search_slot(visitor):
        return once(f"place:{key}", lambda: _find(key, query))


def _find(key: str, query: str) -> list[dict]:
    cache = caches["places"]
    if (cached := cache.get(key)) is not None:  # found by the same search a moment ago
        return cached
    payload = fetch_json(
        "Photon",
        "GET",
        URL,
        spend_search,
        params={"q": query, "limit": 12, "lang": "en", "bbox": LOWER_48},
    )
    try:
        places = _parse(payload)
    except (AttributeError, KeyError, TypeError, ValueError) as error:
        raise PlannerError("upstream", "Photon sent an unreadable answer.") from error
    cache.set(key, places, CACHE_SECONDS if places else EMPTY_SECONDS)
    return places


def _parse(payload: dict) -> list[dict]:
    """The first six different places in the US."""
    places: list[dict] = []
    if not isinstance(payload["features"], list):
        raise TypeError("features isn't a list")
    for feature in payload["features"]:
        facts = feature["properties"]
        label = _label(facts)
        if facts.get("countrycode") != "US" or label in {place["label"] for place in places}:
            continue
        label.encode()  # raises on half a character, which couldn't be sent to the page
        lon, lat = feature["geometry"]["coordinates"]
        if not (abs(lat) <= 90 and abs(lon) <= 180):  # also true for nan
            raise ValueError("a place off the map")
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
