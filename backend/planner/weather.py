"""Hourly forecasts from Open-Meteo, read for a place and a moment."""

import math
from collections.abc import Iterable
from dataclasses import dataclass
from datetime import UTC, datetime
from functools import partial

from django.conf import settings
from django.core.cache import cache

from .errors import PlannerError
from .geo import LatLon
from .http import fetch_json
from .limits import once, spend_weather, visitor
from .risk import Conditions

HOUR = 3600
DAY = 24 * HOUR
FORECAST_DAYS = 16
CACHE_SECONDS = 30 * 60
BATCH = 150  # locations per request
VARIABLES = {
    "wind_speed_10m": "mp/h",
    "wind_gusts_10m": "mp/h",
    "rain": "inch",
    "showers": "inch",
    "snowfall": "inch",
}
# Rounding steps in degrees. The first only merges duplicates, 0.1 is about one model cell.
CELL_SIZES = (0.01, 0.1, 0.2, 0.3, 0.4, 0.5, 0.6, 0.75, 1.0, 1.5, 2.0)

Values = list[float | None]


@dataclass(frozen=True, slots=True)
class Series:
    """Hourly values for one place. `start` is unix seconds on the hour."""

    start: int
    wind: Values
    gust: Values
    rain: Values  # total for the hour BEFORE each timestamp, as Open-Meteo reports it
    snow: Values

    def at(self, when: float) -> Conditions:
        hours = (when - self.start) / HOUR
        before = math.floor(hours)
        # 14:20 falls in the hour that ends at 15:00, so its rain and snow are in the next row.
        # Rounded to the precision Open-Meteo reports, so the number shown is the number judged.
        return Conditions(
            wind_mph=_round(_between(self.wind, before, hours - before), 1),
            rain_in_hr=_round(_get(self.rain, before + 1), 3),
            snow_in_hr=_round(_get(self.snow, before + 1), 3),
            gust_mph=_round(_between(self.gust, before, hours - before), 1),
        )


def _get(values: Values, index: int) -> float | None:
    return values[index] if 0 <= index < len(values) else None


def _between(values: Values, index: int, fraction: float) -> float | None:
    first = _get(values, index)
    if fraction == 0 or first is None:
        return first
    second = _get(values, index + 1)
    return None if second is None else first + (second - first) * fraction


def _round(value: float | None, digits: int) -> float | None:
    return None if value is None else round(value, digits)


def snap(place: LatLon, size: float) -> LatLon:
    return round(round(place[0] / size) * size, 4), round(round(place[1] / size) * size, 4)


class Forecast:
    """Callable (place, unix time) -> Conditions, for places given up front."""

    def __init__(self, cell_size: float, series: dict[LatLon, Series]) -> None:
        self.cell_size = cell_size
        self._series = series

    def __call__(self, place: LatLon, when: float) -> Conditions:
        return self._series[snap(place, self.cell_size)].at(when)


def load_forecast(places: Iterable[LatLon], start: float, end: float, max_cells: int) -> Forecast:
    """Fetch every place once. Snaps to a coarser grid only when there are too many."""
    places = list(places)
    for size in CELL_SIZES:
        cells = {snap(place, size) for place in places}
        if len(cells) <= max_cells:
            break
    return Forecast(size, _load_cells(sorted(cells), start, end))


def _load_cells(cells: list[LatLon], start: float, end: float) -> dict[LatLon, Series]:
    # Whole UTC days, so changing the departure hour or the load is answered from cache.
    first = int(start // DAY) * DAY
    today = int(datetime.now(UTC).timestamp() // DAY) * DAY
    last = min((int(end // DAY) + 1) * DAY + HOUR, today + FORECAST_DAYS * DAY - HOUR)

    keys = {cell: f"wx:{cell[0]}:{cell[1]}:{first}:{last}" for cell in cells}
    cached = cache.get_many(keys.values())
    found = {cell: cached[key] for cell, key in keys.items() if key in cached}
    missing = [cell for cell in cells if cell not in found]
    for i in range(0, len(missing), BATCH):
        batch = missing[i : i + BATCH]
        # Shared per visitor, so that nobody is refused because of someone else's limit.
        same = f"wx:{visitor()}:{first}:{last}:{batch}"
        found |= once(same, partial(_fetch_batch, batch, keys, first, last))
    return found


def _fetch_batch(
    batch: list[LatLon], keys: dict[LatLon, str], first: int, last: int
) -> dict[LatLon, Series]:
    # An identical request may have finished between the first look and now.
    cached = cache.get_many([keys[cell] for cell in batch])
    found = {cell: cached[keys[cell]] for cell in batch if keys[cell] in cached}
    if missing := [cell for cell in batch if cell not in found]:
        fetched = dict(zip(missing, _fetch(missing, first, last), strict=True))
        cache.set_many({keys[cell]: series for cell, series in fetched.items()}, CACHE_SECONDS)
        found |= fetched
    return found


def _fetch(cells: list[LatLon], first: int, last: int) -> list[Series]:
    host = "customer-api" if settings.OPEN_METEO_API_KEY else "api"
    data = {
        "latitude": ",".join(str(lat) for lat, _ in cells),
        "longitude": ",".join(str(lon) for _, lon in cells),
        "hourly": ",".join(VARIABLES),
        "wind_speed_unit": "mph",
        "precipitation_unit": "inch",
        "timeformat": "unixtime",
        "timezone": "GMT",
        "start_hour": _iso_hour(first),
        "end_hour": _iso_hour(last),
    }
    if settings.OPEN_METEO_API_KEY:
        data["apikey"] = settings.OPEN_METEO_API_KEY
    payload = fetch_json(
        "Open-Meteo",
        "POST",
        f"https://{host}.open-meteo.com/v1/forecast",
        before=lambda: None if settings.OPEN_METEO_API_KEY else spend_weather(len(cells)),
        data=data,
    )
    results = payload if isinstance(payload, list) else [payload]
    if len(results) != len(cells):
        raise PlannerError("upstream", "Open-Meteo sent an incomplete answer.")
    try:
        return [parse_series(result) for result in results]
    except (AttributeError, LookupError, TypeError, ValueError) as error:
        raise PlannerError("upstream", "Open-Meteo sent an unreadable answer.") from error


def parse_series(result: dict) -> Series:
    units, hourly = result["hourly_units"], result["hourly"]
    times = hourly["time"]
    # Readings are found by counting hours from the first, so a skipped one would shift the rest.
    if times != list(range(times[0], times[0] + len(times) * HOUR, HOUR)):
        raise ValueError("the hours don't follow each other")
    for name, unit in VARIABLES.items():
        if units.get(name) != unit:
            raise PlannerError("upstream", f"Open-Meteo sent {name} in an unexpected unit.")
        # JSON can hold NaN and false, which would both be judged low.
        if any(isinstance(v, bool) or not abs(v or 0) < 1e6 for v in hourly[name]):
            raise ValueError(f"{name} isn't a number")
        if len(hourly[name]) != len(times):
            raise ValueError(f"{len(hourly[name])} values of {name} for {len(times)} hours")
    return Series(
        start=times[0],
        wind=hourly["wind_speed_10m"],
        gust=hourly["wind_gusts_10m"],
        rain=[
            None if rain is None or showers is None else rain + showers
            for rain, showers in zip(hourly["rain"], hourly["showers"], strict=True)
        ],
        snow=hourly["snowfall"],
    )


def _iso_hour(unix: int) -> str:
    return datetime.fromtimestamp(unix, UTC).strftime("%Y-%m-%dT%H:%M")
