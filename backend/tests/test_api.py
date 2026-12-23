import json
import logging
import re
import runpy
import threading
from concurrent.futures import ThreadPoolExecutor
from datetime import UTC, datetime, timedelta
from zoneinfo import ZoneInfo

import httpx
import pytest
from django.core.cache import caches
from django.core.cache.backends.locmem import LocMemCache
from django.test import Client

from config import settings as settings_file
from planner import geocoding, http, limits, routing, weather
from planner.routing import Provider
from tests.helpers import straight_route, wait_until

PLACE = {"properties": {"countrycode": "US"}, "geometry": {"coordinates": [-105, 40]}}
NOWHERE = {"features": []}  # Photon found no place
CHICAGO, DENVER = "41.8781,-87.6298", "39.7392,-104.9903"


def local_time(hours_ahead):
    """A departure as the form sends it: Denver's time, with no offset."""
    moment = datetime.now(ZoneInfo("America/Denver")) + timedelta(hours=hours_ahead)
    return moment.strftime("%Y-%m-%dT%H:%M")


def trip(**changes):
    return {
        "origin": DENVER,
        "destination": CHICAGO,
        "depart": local_time(3),
        "load_lb": 20000,
        "interval_mi": 50,
    } | changes


def get(path, **params):
    response = Client().get(f"/api/{path}", params)
    return response.status_code, response.json()


@pytest.fixture
def upstream(monkeypatch):
    """Three fixed routes, and weather that's calm except where `storm(lat, lon, hours)` says.

    `hours` counts from now.
    """

    def install(storm=lambda lat, lon, hours: {}):
        north = [(40 + n / 60, -104.99 + n / 20) for n in range(101)]
        south = [(40 - n / 60, -104.99 + n / 20) for n in range(101)]
        middle = [(40, -104.99 + n / 20) for n in range(101)]
        routes = [
            straight_route(100, mph=25, points=middle),
            straight_route(100, mph=20, points=north),
            straight_route(100, mph=18, points=south),
        ]
        fake = Provider("Fake", lambda *_: routes, True, 9999, 0)
        monkeypatch.setattr(routing, "_providers", lambda miles: [fake])

        def fetch(cells, first, last):
            count = (last - first) // 3600 + 1
            first_hour = (first - datetime.now(UTC).timestamp()) / 3600
            series = []
            for lat, lon in cells:
                rows = [storm(lat, lon, first_hour + i) for i in range(count)]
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
    upstream(lambda lat, lon, hours: {"wind": 47.0} if 39.9 < lat < 40.1 and lon > -102 else {})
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
    depart = local_time(3)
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
    _, shifted = get("plan", **trip(depart=re.sub(r"-\d\d:00$", "-09:00", later["depart"])))
    assert shifted["routes"][0]["checkpoints"][0]["eta"] != later["depart"]


def test_later_departures_show_when_the_storm_clears(upstream):
    upstream(lambda lat, lon, hours: {"wind": 60.0} if hours < 12 else {})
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
    _, body = get("plan", **trip(depart=local_time(24 * 9 + 20)))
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
    upstream(lambda lat, lon, hours: {"wind": 47.0})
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
    upstream(lambda lat, lon, hours: {"rain": None})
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
    assert tiers == {"low", "moderate", "high", "severe", "no_travel"}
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
        ({"depart": local_time(24 * 11)}, "depart"),
        ({"load_lb": -1}, "load_lb"),
        ({"load_lb": 60001}, "load_lb"),
        ({"load_lb": "nan"}, "load_lb"),
        ({"interval_mi": 30}, "interval_mi"),
        ({"depart": "0001-01-01T00:00:00+14:00"}, "depart"),
        ({"depart": "9999-12-31T23:59:59-14:00"}, "depart"),
        ({"storm_from": "9999-12-31T23:59:59Z"}, "storm_from"),
        ({"storm_from": "0001-01-01T00:00:00Z"}, "storm_from"),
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

    monkeypatch.setattr(http, "_send", request)


def test_rate_limit_says_when_to_retry(monkeypatch):
    answer(monkeypatch, *[httpx.Response(429, headers={"Retry-After": "30"})] * 2)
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


@pytest.mark.parametrize(
    "payload",
    [
        [],
        {"message": "Service unavailable"},
        {"features": None},
        {"features": {}},
        {"features": [{**PLACE, "properties": {"countrycode": "US", "name": "\ud800"}}]},
        {"features": [{"properties": {"countrycode": "US"}, "geometry": {"coordinates": [0, 91]}}]},
        {"features": [{}]},
        {"features": [{"properties": {"countrycode": "US"}, "geometry": None}]},
        {"features": [{"properties": {"countrycode": "US"}, "geometry": {"coordinates": ["a"]}}]},
        {"features": [{"properties": {"countrycode": "US"}, "geometry": {"coordinates": "ab"}}]},
    ],
)
def test_an_odd_place_answer_is_a_clean_error_and_isnt_kept(monkeypatch, payload):
    answer(
        monkeypatch,
        httpx.Response(200, content=json.dumps(payload)),
        httpx.Response(200, json={"results": None}),
        httpx.Response(200, json=NOWHERE),
    )
    status, body = get("geocode", q="denver")
    assert (status, body["error"]["code"]) == (502, "upstream")
    assert get("geocode", q="denver") == (200, {"places": []})


def town(name="Denver", state="Colorado", lat=39.739, lon=-104.985, **changes):
    """One place as Open-Meteo sends it."""
    place = {"name": name, "admin1": state, "latitude": lat, "longitude": lon}
    return place | {"country_code": "US", "feature_code": "PPL"} | changes


def two_services(monkeypatch, photon, backup):
    """Answer each service with its own function. Returns the hosts called, in order."""
    called = []

    def request(method, url, **kwargs):
        host = httpx.URL(url).host
        called.append(host)
        return {"photon.komoot.io": photon, "geocoding-api.open-meteo.com": backup}[host]()

    monkeypatch.setattr(http, "_send", request)
    return called


def refuse_connection():
    raise httpx.ConnectError("refused")


def test_the_backup_answers_when_photon_cant_be_reached(monkeypatch):
    called = two_services(
        monkeypatch,
        photon=refuse_connection,
        backup=lambda: httpx.Response(200, json={"results": [town()]}),
    )
    places = [
        {"label": "Denver, Colorado", "lat": 39.739, "lon": -104.985, "timezone": "America/Denver"}
    ]
    assert get("geocode", q="denver") == (200, {"places": places})
    assert called == ["photon.komoot.io"] * 2 + ["geocoding-api.open-meteo.com"]
    called.clear()
    assert get("geocode", q="denver, co") == (200, {"places": places})
    assert called == ["geocoding-api.open-meteo.com"]  # Photon is left alone for a while
    assert sum(count for *_, count in limits._spent) == 2  # out of the weather limit


def test_photon_is_asked_again_after_a_rest(monkeypatch):
    now = [1_800_000_000.0]
    monkeypatch.setattr("django.core.cache.backends.locmem.time.time", lambda: now[0])
    found = {"results": [town()]}
    called = two_services(monkeypatch, refuse_connection, lambda: httpx.Response(200, json=found))
    get("geocode", q="denver")
    get("geocode", q="denver")
    assert len(called) == 3  # the backup's answer is kept for as long as Photon rests
    now[0] += geocoding.REST_SECONDS + 1
    get("geocode", q="denver")
    assert called[3:] == called[:3]


@pytest.mark.parametrize("backup_hangs", [False, True])
def test_a_hanging_photon_leaves_time_for_the_backup(monkeypatch, backup_hangs):
    now = [1000.0]
    monkeypatch.setattr(limits.time, "monotonic", lambda: now[0])

    def hang():
        now[0] += limits.time_left()  # the network layer ends it there
        raise httpx.ReadTimeout("slow")

    def reply():
        now[0] += geocoding.BACKUP_SECONDS - 1
        return httpx.Response(200, json={"results": [town()]})

    two_services(monkeypatch, hang, hang if backup_hangs else reply)
    assert get("geocode", q="denver")[0] == (503 if backup_hangs else 200)
    assert now[0] - 1000 <= limits.SEARCH_SECONDS


@pytest.mark.parametrize(
    "found, labels",
    [
        ({"generationtime_ms": 0.1}, []),  # nothing matched
        (
            {
                "results": [
                    town("Hilo", "Hawaii", 19.73, -155.09),
                    town("Denali", "Alaska", 63.07, -151.0),
                    town("Denver Hill", feature_code="MT"),
                    town("Somewhere", feature_code=""),
                    town("Denver", "Ontario", 43.0, -80.0, country_code="CA"),
                    town(),
                    town(lat=39.8),
                ]
            },
            ["Denver, Colorado"],
        ),
    ],
)
def test_the_backup_offers_only_towns_a_trip_can_use(monkeypatch, found, labels):
    two_services(monkeypatch, refuse_connection, lambda: httpx.Response(200, json=found))
    status, body = get("geocode", q="denver")
    assert (status, [place["label"] for place in body["places"]]) == (200, labels)


@pytest.mark.parametrize(
    "payload",
    [
        [],
        {"results": None},
        {"results": ["Denver"]},
        {"results": [{"feature_code": "PPL"}]},
        {"results": [town(name=5)]},
        {"results": [town(name="\ud800")]},
        {"results": [town(lat=float("nan"))]},
        {"results": [town(lat="39.7")]},
    ],
)
def test_an_odd_backup_answer_is_a_clean_error_and_isnt_kept(monkeypatch, payload):
    replies = [json.dumps(payload), json.dumps({"results": [town()]})]
    two_services(
        monkeypatch, refuse_connection, lambda: httpx.Response(200, content=replies.pop(0))
    )
    status, body = get("geocode", q="denver")
    assert (status, body["error"]["code"]) == (502, "upstream")
    assert get("geocode", q="denver")[1]["places"][0]["label"] == "Denver, Colorado"


def test_one_visitors_used_up_share_doesnt_refuse_another(monkeypatch):
    """Even when both ask for the same place at the same moment."""
    monkeypatch.setattr(limits, "WEATHER_SHARE", ((60.0, 1),))
    limits._spent.append((limits.time.monotonic(), "greedy", 1))
    failing, both_asked = threading.Event(), threading.Event()

    def refuse_slowly():
        failing.set()
        both_asked.wait(5)
        refuse_connection()

    two_services(
        monkeypatch, refuse_slowly, lambda: httpx.Response(200, json={"results": [town()]})
    )
    with ThreadPoolExecutor(2) as pool:
        greedy = pool.submit(geocoding.search, "denver", "greedy")
        failing.wait(5)
        other = pool.submit(geocoding.search, "denver", "someone else")
        wait_until(lambda: limits._searches.total() == 2)
        both_asked.set()
    assert (greedy.exception().code, greedy.exception().status) == ("rate_limited", 429)
    assert other.result()[0]["label"] == "Denver, Colorado"


def test_an_address_the_backup_doesnt_know_isnt_remembered_as_missing(monkeypatch):
    two_services(monkeypatch, refuse_connection, lambda: httpx.Response(200, json={}))
    assert get("geocode", q="1600 main st, dallas") == (200, {"places": []})
    caches["places"].delete(geocoding.RESTING)
    address = {**PLACE, "properties": {"countrycode": "US", "street": "Main Street"}}
    answer(monkeypatch, httpx.Response(200, json={"features": [address]}))
    assert get("geocode", q="1600 main st, dallas")[1]["places"][0]["label"] == "Main Street"


def test_a_late_backup_answer_doesnt_replace_photons(monkeypatch):
    def reply():
        caches["places"].set(b"denver".hex(), ["Photon's"])  # another visitor's search, meanwhile
        return httpx.Response(200, json={"results": [town()]})

    two_services(monkeypatch, refuse_connection, reply)
    assert get("geocode", q="denver")[1]["places"][0]["label"] == "Denver, Colorado"
    assert get("geocode", q="denver")[1]["places"] == ["Photon's"]


def test_our_own_search_limit_isnt_passed_on_to_the_backup(monkeypatch):
    monkeypatch.setattr(limits, "SEARCHES_A_MINUTE", 0)
    limits._photon.append(limits.time.monotonic())
    status, body = get("geocode", q="denver")
    assert (status, body["error"]["code"]) == (503, "busy")


def test_the_same_search_at_the_same_time_is_sent_once(monkeypatch):
    sent, sending, reply = [], threading.Event(), threading.Event()

    def request(*_, **__):
        sent.append(1)
        sending.set()
        reply.wait(5)
        return httpx.Response(200, json=NOWHERE)

    monkeypatch.setattr(http, "_send", request)
    with ThreadPoolExecutor(3) as pool:
        first = pool.submit(get, "geocode", q="denver")
        sending.wait(5)
        others = [pool.submit(get, "geocode", q="denver") for _ in range(2)]
        wait_until(lambda: limits._searches.total() == 3)
        reply.set()
    assert [job.result()[0] for job in (first, *others)] == [200] * 3
    assert len(sent) == 1


def test_searches_that_share_an_answer_send_the_same_text(monkeypatch):
    sent = []

    def request(method, url, params):
        sent.append(params["q"])
        return httpx.Response(200, json=NOWHERE)

    monkeypatch.setattr(http, "_send", request)
    for query in ("KANSAS City", "\u212aansas city", "kansas city"):  # \u212a is the Kelvin sign
        get("geocode", q=query)
    assert sent == ["kansas city"]


def test_known_places_are_answered_even_when_searches_are_full(monkeypatch):
    answer(monkeypatch, httpx.Response(200, json=NOWHERE))
    assert get("geocode", q="denver")[0] == 200
    monkeypatch.setattr(limits, "SEARCHES_AT_ONCE", 0)
    assert get("geocode", q="denver")[0] == 200
    status, body = get("geocode", q="boston")
    assert (status, body["error"]["code"]) == (503, "busy")


@pytest.mark.parametrize("status_code", [502, 408])
def test_upstream_down_is_a_clean_error(monkeypatch, status_code):
    answer(monkeypatch, *[httpx.Response(status_code)] * 4)  # both services, twice each
    status, body = get("geocode", q="denver")
    assert (status, body["error"]["code"]) == (503, "upstream")
    assert body["error"]["message"].startswith("Place search isn't working right now.")


def test_too_many_trips_are_throttled(upstream, monkeypatch):
    upstream()
    monkeypatch.setattr("planner.throttles.TripThrottle.THROTTLE_RATES", {"trip": "2/min"})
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
    def boom(query, visitor):
        raise RuntimeError("internal detail")

    monkeypatch.setattr("planner.geocoding.search", boom)
    status, body = get("geocode", q="denver")
    assert status == 500
    assert "internal detail" not in json.dumps(body)


def test_notices_say_what_the_plan_could_not_do(upstream, monkeypatch):
    upstream()
    assert get("plan", **trip())[1]["notices"] == []

    routes = [straight_route(100, mph=25)]
    car = Provider("Car", lambda *_: routes, False, 9999, 0)
    monkeypatch.setattr(routing, "_providers", lambda miles: [car])
    monkeypatch.setattr("planner.service.MAX_WEATHER_POINTS", 5)
    heavy = trip(load_lb=50000, interval_mi=10, destination="40,-100")
    notices = " ".join(get("plan", **heavy)[1]["notices"])
    assert "Only one distinct route was found" in notices
    assert "car profile" in notices
    assert "gross weight is 85,000 lb" in notices
    assert "degree grid" in notices


def test_thousands_of_parameters_are_a_bad_request():
    response = Client().get("/api/health?" + "a&" * 1100)
    assert (response.status_code, response.json()["error"]["code"]) == (400, "request")


def test_addresses_in_one_ipv6_network_count_as_one_visitor(monkeypatch):
    monkeypatch.setattr("planner.throttles.VisitorThrottle.THROTTLE_RATES", {"anon": "2/min"})
    codes = [
        Client(REMOTE_ADDR=address).get("/api/health").status_code
        for address in (
            *("2001:db8::1", "2001:db8::2", "2001:db8::3", "2001:db8:0:1::1"),
            *("::ffff:192.0.2.1", "::ffff:192.0.2.2", "::ffff:192.0.2.3"),  # IPv4 in disguise
        )
    ]
    assert codes == [200, 200, 429, 200, 200, 200, 200]


def test_text_that_isnt_an_address_doesnt_make_a_new_visitor(monkeypatch):
    monkeypatch.setattr("planner.throttles.VisitorThrottle.THROTTLE_RATES", {"anon": "2/min"})
    codes = [
        Client(REMOTE_ADDR=text).get("/api/health").status_code for text in ("one", "two", "three")
    ]
    assert codes == [200, 200, 429]


@pytest.mark.parametrize(
    ("addresses", "other"),
    [
        (("192.0.2.1:4711", "192.0.2.1:4712", "192.0.2.1"), "192.0.2.2:4711"),
        (("[2001:db8::1]:4711", "[2001:db8::2]:4712", "2001:db8::1"), "[2001:db8:1::1]:4711"),
    ],
)
def test_a_port_after_the_address_doesnt_make_a_new_visitor(monkeypatch, addresses, other):
    monkeypatch.setattr("planner.throttles.VisitorThrottle.THROTTLE_RATES", {"anon": "2/min"})
    codes = [
        Client(REMOTE_ADDR=text).get("/api/health").status_code for text in (*addresses, other)
    ]
    assert codes == [200, 200, 429, 200]


def test_a_visitor_without_an_address_is_still_counted(monkeypatch):
    monkeypatch.setattr("planner.throttles.VisitorThrottle.THROTTLE_RATES", {"anon": "1/min"})
    assert [Client(REMOTE_ADDR=None).get("/api/health").status_code for _ in "ab"] == [200, 429]


@pytest.mark.parametrize(("proxies", "second"), [(None, 429), ("1", 200)])
def test_the_address_header_only_counts_behind_our_own_proxy(
    monkeypatch, settings, proxies, second
):
    if proxies:
        monkeypatch.setenv("NUM_PROXIES", proxies)
    else:
        monkeypatch.delenv("NUM_PROXIES", raising=False)
    settings.REST_FRAMEWORK = runpy.run_path(settings_file.__file__)["REST_FRAMEWORK"]
    monkeypatch.setattr("planner.throttles.VisitorThrottle.THROTTLE_RATES", {"anon": "1/min"})
    codes = [
        Client().get("/api/health", headers={"X-Forwarded-For": address}).status_code
        for address in ("192.0.2.1", "192.0.2.2")
    ]
    assert codes == [200, second]


def test_requests_at_the_same_time_are_all_counted(monkeypatch):
    monkeypatch.setattr("planner.throttles.VisitorThrottle.THROTTLE_RATES", {"anon": "5/min"})
    read = LocMemCache.get

    def slow_read(*args, **kwargs):
        found = read(*args, **kwargs)
        threading.Event().wait(0.005)
        return found

    monkeypatch.setattr(LocMemCache, "get", slow_read)
    with ThreadPoolExecutor(20) as pool:
        codes = list(pool.map(lambda _: get("health")[0], range(20)))
    assert codes.count(200) == 5


def test_a_busy_server_refuses_trips_but_still_answers_the_rest(upstream, monkeypatch):
    upstream()
    monkeypatch.setattr(limits, "TRIPS_AT_ONCE", 0)
    status, body = get("plan", **trip())
    assert (status, body["error"]["code"], body["error"]["retry_after"]) == (503, "busy", 5)
    assert get("health")[0] == 200


@pytest.mark.parametrize("path", ["plan", "heatmap", "geocode"])
def test_another_website_cannot_spend_the_limits_through_a_browser(path):
    # The test's network would raise AssertionError if anything were called.
    response = Client().get(
        f"/api/{path}", trip(q="denver"), headers={"Sec-Fetch-Site": "cross-site"}
    )
    assert response.status_code == 403
    assert "own page" in response.json()["error"]["message"]


def test_answers_carry_security_headers():
    headers = Client().get("/api/health").headers
    assert headers["X-Frame-Options"] == "DENY"
    assert headers["X-Content-Type-Options"] == "nosniff"
    assert "default-src 'none'" in headers["Content-Security-Policy"]
    assert "Set-Cookie" not in headers
    assert "no-store" in Client().get("/api/geocode").headers["Cache-Control"]
