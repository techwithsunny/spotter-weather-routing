import json
import logging
from datetime import UTC, datetime, timedelta

import httpx
import pytest
from django.test import Client

from planner import http, routing, weather
from planner.routing import Provider
from tests.helpers import straight_route

CHICAGO, DENVER = "41.8781,-87.6298", "39.7392,-104.9903"


def local_time(hours_ahead, offset):
    """A departure as the form sends it: local, with no offset."""
    moment = datetime.now(UTC) + timedelta(hours=hours_ahead + offset)
    return moment.strftime("%Y-%m-%dT%H:%M")


def trip(**changes):
    return {
        "origin": DENVER,
        "destination": CHICAGO,
        "depart": local_time(3, -7),
        "load_lb": 20000,
        "interval_mi": 50,
    } | changes


def get(path, **params):
    response = Client().get(f"/api/{path}", params)
    return response.status_code, response.json()


@pytest.fixture
def upstream(monkeypatch):
    """Three fixed routes, and weather that's calm except where `storm(lat, lon, hour)` says."""

    def install(storm=lambda lat, lon, index: {}):
        north = [(40 + n / 60, -104.99 + n / 20) for n in range(101)]
        south = [(40 - n / 60, -104.99 + n / 20) for n in range(101)]
        middle = [(40, -104.99 + n / 20) for n in range(101)]
        routes = [
            straight_route(300, mph=60),
            straight_route(100, mph=20, points=north),
            straight_route(100, mph=18, points=south),
        ]
        routes[0] = straight_route(100, mph=25, points=middle)
        fake = Provider("Fake", lambda *_: routes, True, 9999, 0)
        monkeypatch.setattr(routing, "_providers", lambda miles: [fake])

        def fetch(cells, first, last):
            count = (last - first) // 3600 + 1
            series = []
            for lat, lon in cells:
                rows = [storm(lat, lon, i) for i in range(count)]
                series.append(
                    weather.Series(
                        first,
                        wind=[row.get("wind", 5.0) for row in rows],
                        gust=[row.get("wind", 5.0) for row in rows],
                        rain=[row.get("rain", 0.0) for row in rows],
                        snow=[row.get("snow", 0.0) for row in rows],
                    )
                )
            return series

        monkeypatch.setattr(weather, "_fetch", fetch)

    return install


def test_plan_recommends_the_route_that_avoids_the_storm(upstream):
    upstream(lambda lat, lon, i: {"wind": 47.0} if 39.9 < lat < 40.1 and lon > -102 else {})
    status, body = get("plan", **trip(load_lb=30001, interval_mi=10))
    assert status == 200
    routes = {route["id"]: route for route in body["routes"]}
    assert routes["A"]["elapsed_s"] < routes["B"]["elapsed_s"]
    assert routes["A"]["miles_by_risk"]["no_travel"] > 0  # the load rule raised it
    assert any(point["load_rule"] for point in routes["A"]["checkpoints"])
    assert body["recommendation"]["route_id"] == "B"
    assert body["recommendation"]["depart_ok"]
    assert [routes[i]["rank"] for i in "BCA"] == [1, 2, 3]
    for route in routes.values():
        assert sum(route["miles_by_risk"].values()) == pytest.approx(100, abs=0.3)


def test_departure_is_the_origins_local_time_and_etas_are_local_to_each_place(upstream):
    upstream()
    depart = local_time(3, -7)
    _, body = get("plan", **trip(depart=depart))
    first, last = (body["routes"][0]["checkpoints"][i] for i in (0, -1))
    assert body["origin_timezone"] == first["timezone"] == "America/Denver"
    assert first["eta"].startswith(depart)
    assert last["timezone"] == "America/Chicago"
    gap = datetime.fromisoformat(last["eta"]) - datetime.fromisoformat(first["eta"])
    assert gap == timedelta(hours=4)  # 100 miles at 25 mph, across the zone change


def test_a_departure_with_an_offset_means_that_exact_moment(upstream):
    upstream()
    later = get("plan", **trip())[1]["departures"][1]
    _, body = get("plan", **trip(depart=later["depart"]))
    assert body["routes"][0]["checkpoints"][0]["eta"] == later["depart"]
    # Not read as local time, which would ignore the offset.
    _, shifted = get("plan", **trip(depart=later["depart"].replace("-07:00", "-08:00")))
    assert shifted["routes"][0]["checkpoints"][0]["eta"] != later["depart"]


def test_later_departures_show_when_the_storm_clears(upstream):
    clears = int(datetime.now(UTC).timestamp() // 86400) * 86400
    now_hour = int((datetime.now(UTC).timestamp() - clears) // 3600)
    upstream(lambda lat, lon, i: {"wind": 60.0} if i < now_hour + 12 else {})
    _, body = get("plan", **trip())
    assert body["recommendation"]["headline"] == "Don't depart at this time"
    later = body["departures"]
    assert [option["hours_later"] for option in later] == list(range(0, 25, 3))
    assert not later[0]["depart_ok"]
    assert later[-1]["depart_ok"] and later[-1]["average_risk"] == 0


def test_picking_a_later_departure_keeps_the_simulated_storm_where_it_was(upstream):
    upstream()
    storm = {"simulate": "true", "destination": "40,-100"}
    now = get("plan", **trip(**storm))[1]
    later = now["departures"][-1]
    replay = trip(**storm, depart=later["depart"])
    _, moved_on = get("plan", **replay, storm_from=now["departures"][0]["depart"])
    assert moved_on["departures"][0]["miles_by_risk"] == later["miles_by_risk"]
    _, followed = get("plan", **replay)
    assert followed["departures"][0]["miles_by_risk"] != later["miles_by_risk"]


def test_later_departures_stop_at_the_last_one_the_form_accepts(upstream):
    upstream()
    _, body = get("plan", **trip(depart=local_time(24 * 9 + 20, -7)))
    assert [option["hours_later"] for option in body["departures"]] == [0, 3]


def test_rest_breaks_are_opt_in(upstream):
    upstream()
    for route in routing._providers(0)[0].fetch():  # shared, so every plan sees the change
        route.seconds[-1] = 12 * 3600
    _, plain = get("plan", **trip())
    _, rested = get("plan", **trip(rest="true"))
    longest = [max(r["elapsed_s"] for r in body["routes"]) for body in (plain, rested)]
    assert longest[1] - longest[0] >= 10.5 * 3600


def test_heatmap_agrees_with_the_same_rules_and_covers_48_hours(upstream):
    upstream(lambda lat, lon, i: {"wind": 47.0})
    status, body = get("heatmap", **trip(load_lb=30001))
    assert status == 200
    count = len(body["grid"]["cells"])
    assert 20 < count <= 180
    for name in ("risk", "wind", "rain", "snow"):
        assert len(body["layers"][name]) == 49
        assert all(len(frame) == count for frame in body["layers"][name])
    assert body["layers"]["risk"][0][0] == 4
    _, light = get("heatmap", **trip(load_lb=30000))
    assert 3 <= light["layers"]["risk"][0][0] < 4


def test_missing_weather_is_reported_as_unknown(upstream):
    upstream(lambda lat, lon, i: {"rain": None})
    _, body = get("plan", **trip())
    route = body["routes"][0]
    assert {point["risk"] for point in route["checkpoints"]} == {"unknown"}
    assert route["miles_by_risk"]["low"] == 0
    assert body["recommendation"]["headline"] == "Not enough forecast to choose"
    assert not any(option["depart_ok"] for option in body["departures"])


def test_simulated_storm_shows_every_tier_and_is_labelled(upstream):
    upstream()
    _, body = get(
        "plan", **trip(destination="40,-100", simulate="true", load_lb=42000, interval_mi=10)
    )
    assert body["simulated"] is True
    tiers = {p["risk"] for route in body["routes"] for p in route["checkpoints"]}
    assert {"low", "no_travel"} <= tiers
    assert any(p["load_rule"] for route in body["routes"] for p in route["checkpoints"])


@pytest.mark.parametrize(
    ("changes", "field"),
    [
        ({"origin": "Chicago"}, "origin"),
        ({"origin": "nan,nan"}, "origin"),
        ({"destination": "51.5,-0.12"}, "destination"),
        ({"destination": DENVER}, "destination"),
        ({"depart": "tomorrow"}, "depart"),
        ({"depart": "2020-01-01T08:00"}, "depart"),
        ({"depart": local_time(24 * 11, -7)}, "depart"),
        ({"load_lb": -1}, "load_lb"),
        ({"load_lb": 60001}, "load_lb"),
        ({"load_lb": "nan"}, "load_lb"),
        ({"interval_mi": 30}, "interval_mi"),
    ],
)
def test_bad_input_names_the_field(changes, field):
    status, body = get("plan", **trip(**changes))
    assert status == 400
    assert body["error"]["code"] == "invalid"
    assert list(body["error"]["fields"]) == [field]


def answer(monkeypatch, *responses):
    queue = list(responses)

    def request(method, url, **kwargs):
        found = queue.pop(0)
        if isinstance(found, Exception):
            raise found
        return found

    monkeypatch.setattr(http.client, "request", request)


def test_rate_limit_says_when_to_retry(monkeypatch):
    answer(monkeypatch, httpx.Response(429, headers={"Retry-After": "30"}))
    status, body = get("geocode", q="denver")
    assert status == 503
    assert body["error"]["code"] == "rate_limited"
    assert body["error"]["retry_after"] == 31


def test_one_transient_failure_is_retried(monkeypatch):
    place = {
        "properties": {"name": "Denver", "state": "Colorado", "countrycode": "US"},
        "geometry": {"coordinates": [-104.99, 39.74]},
    }
    abroad = {**place, "properties": {**place["properties"], "countrycode": "CA"}}
    answer(
        monkeypatch,
        httpx.ReadTimeout("slow"),
        httpx.Response(200, json={"features": [place, abroad, place]}),
    )
    status, body = get("geocode", q="denver")
    assert status == 200
    assert body["places"] == [
        {"label": "Denver, Colorado", "lat": 39.74, "lon": -104.99, "timezone": "America/Denver"}
    ]


def test_upstream_down_is_a_clean_error(monkeypatch):
    answer(monkeypatch, httpx.Response(502), httpx.Response(502))
    status, body = get("geocode", q="denver")
    assert (status, body["error"]["code"]) == (503, "upstream")


def test_too_many_trips_are_throttled(upstream, monkeypatch):
    upstream()
    monkeypatch.setattr("planner.views.TripThrottle.THROTTLE_RATES", {"trip": "2/min"})
    assert [get("plan", **trip())[0] for _ in range(3)] == [200, 200, 429]
    _, body = get("plan", **trip())
    assert body["error"]["code"] == "throttled"
    assert 0 < body["error"]["retry_after"] <= 60


def test_short_searches_dont_call_anyone():
    assert get("geocode", q="de") == (200, {"places": []})


def test_api_key_never_reaches_logs_or_errors(monkeypatch, settings, caplog):
    settings.TOMTOM_API_KEY = "super-secret-value"
    refused = [httpx.Response(403, text="bad key") for _ in range(9)]
    answer(monkeypatch, *refused)
    with caplog.at_level(logging.DEBUG):
        status, body = get("plan", **trip())
    assert status == 422
    assert "super-secret-value" not in caplog.text + json.dumps(body)


def test_unexpected_errors_dont_leak_details(monkeypatch):
    def boom(query):
        raise RuntimeError("internal detail")

    monkeypatch.setattr("planner.geocoding.search", boom)
    status, body = get("geocode", q="denver")
    assert status == 500
    assert "internal detail" not in json.dumps(body)
