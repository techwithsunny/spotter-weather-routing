import json
import math
from datetime import UTC, datetime
from pathlib import Path

import pytest
from django.core.cache import cache

from planner import weather
from planner.errors import PlannerError
from planner.weather import Series, load_forecast, parse_series, snap

FIXTURES = Path(__file__).parent / "fixtures"
START = int(datetime(2026, 1, 5, 14, tzinfo=UTC).timestamp())
SERIES = Series(
    start=START,
    wind=[10.0, 20.0, None],
    gust=[15.0, 25.0, None],
    rain=[0.1, 0.2, 0.3],
    snow=[1.0, 2.0, None],
)


def test_rain_and_snow_come_from_the_hour_that_contains_the_eta():
    # The 15:00 row holds 14:00 to 15:00, so an ETA of 14:20 reads the 15:00 row.
    found = SERIES.at(START + 20 * 60)
    assert (found.rain_in_hr, found.snow_in_hr) == (0.2, 2.0)


def test_wind_is_interpolated():
    found = SERIES.at(START + 15 * 60)
    assert (found.wind_mph, found.gust_mph) == (12.5, 17.5)


def test_past_the_end_or_before_the_start_is_unknown():
    for when in (START + 3 * 3600, START - 2 * 3600):
        found = SERIES.at(when)
        assert (found.wind_mph, found.rain_in_hr, found.snow_in_hr) == (None, None, None)


def test_a_missing_hour_is_unknown_not_zero():
    assert SERIES.at(START + 90 * 60).wind_mph is None
    assert SERIES.at(START + 90 * 60).snow_in_hr is None


def test_parses_a_real_answer():
    results = json.loads((FIXTURES / "open_meteo.json").read_text())
    series = parse_series(results[0])
    assert series.start == 1797951600  # 2026-12-22 15:00 UTC
    assert len(series.wind) == len(series.rain) == 4


@pytest.mark.parametrize(
    "result",
    [
        {},
        None,
        lambda: fake_result(wind_speed_10m=float("nan")),
        lambda: fake_result(wind_speed_10m=False),
        lambda: fake_result(rain=1e308, showers=1e308),
        lambda: fake_result(rain="wet"),
        lambda: {**fake_result(), "hourly": {**fake_result()["hourly"], "time": [None]}},
        lambda: {**fake_result(), "hourly": {**fake_result()["hourly"], "time": []}},
        lambda: {**fake_result(), "hourly": {**fake_result()["hourly"], "time": [math.inf]}},
        lambda: with_hours(START, START + 2 * 3600),
        lambda: {**fake_result(), "hourly": {**fake_result()["hourly"], "snowfall": []}},
    ],
)
def test_an_unreadable_forecast_is_a_clean_error_and_isnt_kept(monkeypatch, result):
    answers = [[result() if callable(result) else result], [fake_result()]]
    monkeypatch.setattr(weather, "fetch_json", lambda *_, **__: answers.pop(0))
    now = datetime.now(UTC).timestamp()
    with pytest.raises(PlannerError, match="unreadable"):
        load_forecast([(40, -100)], now, now, 5)
    assert load_forecast([(40, -100)], now, now, 5)


def fake_result(**hourly):
    columns = {"wind_speed_10m": 5.0, "wind_gusts_10m": 9.0, "rain": 0.0, "showers": 0.0}
    columns |= {"snowfall": 0.0} | hourly
    return {
        "hourly_units": dict(weather.VARIABLES),
        "hourly": {"time": [START]} | {name: [value] for name, value in columns.items()},
    }


def with_hours(*times):
    result = fake_result()
    columns = {name: values * len(times) for name, values in result["hourly"].items()}
    return result | {"hourly": columns | {"time": list(times)}}


def test_rain_includes_showers():
    assert parse_series(fake_result(rain=0.2, showers=0.3)).rain == [0.5]
    assert parse_series(fake_result(rain=0.2, showers=None)).rain == [None]


def test_refuses_metric_units():
    result = fake_result()
    result["hourly_units"]["snowfall"] = "cm"
    with pytest.raises(PlannerError, match="unexpected unit"):
        parse_series(result)


@pytest.fixture
def calls(monkeypatch):
    """Counts the locations asked for, which is what Open-Meteo bills."""
    cache.clear()
    asked = []

    def fetch(cells, first, last):
        asked.extend(cells)
        return [parse_series(fake_result()) for _ in cells]

    monkeypatch.setattr(weather, "_fetch", fetch)
    return asked


def test_shared_places_are_fetched_once_then_cached(calls):
    places = [(40.0, -100.0), (40.001, -100.001), (41.0, -100.0)]
    load_forecast(places, START, START + 3600, 300)
    assert len(calls) == 2
    load_forecast(places, START + 1800, START + 3600, 300)  # same day, other hour
    assert len(calls) == 2


def test_too_many_places_snap_to_a_coarser_grid(calls):
    places = [(40 + i * 0.03, -100.0) for i in range(100)]
    forecast = load_forecast(places, START, START + 3600, 40)
    assert len(calls) <= 40
    assert forecast.cell_size == 0.1
    assert forecast(places[57], START).wind_mph == 5.0


def test_snap_is_stable():
    assert snap((40.04, -99.96), 0.1) == (40.0, -100.0)
