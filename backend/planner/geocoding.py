"""Place search with Photon (OpenStreetMap data, no key), plus offline time zones."""

from django.core.cache import cache
from tzfpy import get_tz

from .geo import LatLon
from .http import fetch_json

URL = "https://photon.komoot.io/api/"
LOWER_48 = "-125,24.4,-66.9,49.4"
CACHE_SECONDS = 24 * 60 * 60


def timezone_at(place: LatLon) -> str:
    return get_tz(place[1], place[0]) or "UTC"


def search(query: str) -> list[dict]:
    key = f"geo:{query.strip().lower().encode().hex()}"
    if (cached := cache.get(key)) is not None:
        return cached
    payload = fetch_json(
        "Photon",
        "GET",
        URL,
        params={"q": query, "limit": 12, "lang": "en", "bbox": LOWER_48},
    )
    places: list[dict] = []
    for feature in payload.get("features", []):
        facts = feature["properties"]
        label = _label(facts)
        if facts.get("countrycode") != "US" or label in {place["label"] for place in places}:
            continue
        lon, lat = feature["geometry"]["coordinates"]
        places.append(
            {
                "label": label,
                "lat": round(lat, 5),
                "lon": round(lon, 5),
                "timezone": timezone_at((lat, lon)),
            }
        )
    cache.set(key, places[:6], CACHE_SECONDS)
    return places[:6]


def _label(facts: dict) -> str:
    street = " ".join(filter(None, (facts.get("housenumber"), facts.get("street"))))
    name = facts.get("name") or street
    if facts.get("osm_value") == "county":
        name += " County"
    parts = [name, street, facts.get("city"), facts.get("state")]
    return ", ".join(dict.fromkeys(part for part in parts if part))
