import json
import math
from itertools import pairwise
from pathlib import Path

import pytest
from django.core.cache import caches
from django.core.cache.backends.locmem import LocMemCache

from planner import limits, routing
from planner.errors import PlannerError
from planner.geo import Route, cumulative_miles, miles_between
from planner.routing import (
    Provider,
    doubled_back,
    find_routes,
    footprint,
    osrm,
    shared,
    side_point,
    tomtom,
    valhalla,
)
from planner.routing.roads import longest_roads, main_roads

FIXTURES = Path(__file__).parent / "fixtures"


def path(*corners, mph=60):
    points = [
        (a[0] + (b[0] - a[0]) * n / 40, a[1] + (b[1] - a[1]) * n / 40)
        for a, b in pairwise(corners)
        for n in range(40)
    ] + [corners[-1]]
    miles = cumulative_miles(points, sum(miles_between(a, b) for a, b in pairwise(points)))
    return Route(points, miles, [mile / mph * 3600 for mile in miles], [])


STRAIGHT = path((40, -100), (40, -97))
NORTH = path((40, -100), (40.6, -98.5), (40, -97))
SOUTH = path((40, -100), (39.4, -98.5), (40, -97))
SPUR = path((40, -100), (40, -98.5), (40.5, -98.5), (40, -98.5), (40, -97))


@pytest.fixture
def provider(monkeypatch):
    """Install a fake provider that returns the given answers in order."""

    def install(*answers, name="Fake"):
        caches["routes"].clear()
        queue = list(answers)
        asked = []

        def fetch(origin, via, destination, gross_lb, depart):
            asked.append(via)
            answer = queue.pop(0) if queue else []
            if isinstance(answer, PlannerError):
                raise answer
            return answer

        monkeypatch.setattr(
            routing, "_providers", lambda miles: [Provider(name, fetch, True, 9999, 0)]
        )
        return asked

    return install


def test_three_alternatives_need_no_extra_calls(provider):
    asked = provider([STRAIGHT, NORTH, SOUTH])
    assert len(find_routes((40, -100), (40, -97), 60_000, 0).routes) == 3
    assert asked == [None]


def test_duplicates_are_replaced_by_real_routes_through_a_side_point(provider):
    asked = provider([STRAIGHT, STRAIGHT], [NORTH], [SOUTH])
    found = find_routes((40, -100), (40, -97), 60_000, 0).routes
    assert len(found) == 3
    assert asked[0] is None and all(asked[1:])


def test_a_duplicate_of_a_longer_route_is_caught(provider):
    # NORTH is longer than STRAIGHT, so each on its own would get a different comparison grid.
    provider([STRAIGHT, NORTH, NORTH])
    assert len(find_routes((40, -100), (40, -97), 60_000, 0).routes) == 2


def test_a_failed_side_point_doesnt_lose_the_routes_found(provider):
    provider([STRAIGHT], PlannerError("upstream_rejected", ""), [NORTH])
    assert len(find_routes((40, -100), (40, -97), 60_000, 0).routes) == 2


def test_routes_that_double_back_or_take_too_long_are_dropped(provider):
    slow = Route(NORTH.points, NORTH.miles, [s * 2 for s in NORTH.seconds], [])
    provider([STRAIGHT], [SPUR], [slow])
    assert len(find_routes((40, -100), (40, -97), 60_000, 0).routes) == 1


def test_routes_come_back_fastest_first(provider):
    provider([NORTH, STRAIGHT, SOUTH])
    times = [r.drive_s for r in find_routes((40, -100), (40, -97), 60_000, 0).routes]
    assert times == sorted(times)


def test_every_provider_failing_raises(provider):
    provider(PlannerError("upstream_rejected", ""))
    with pytest.raises(PlannerError, match="No truck route"):
        find_routes((40, -100), (40, -97), 60_000, 0)


def test_an_unreadable_answer_falls_through_to_the_next_provider(monkeypatch):
    def broken(*_):
        raise KeyError("trip")

    chain = [Provider("Broken", broken, True, 9999, 0)]
    chain.append(Provider("Backup", lambda *_: [STRAIGHT, NORTH, SOUTH], False, 9999, 0))
    monkeypatch.setattr(routing, "_providers", lambda miles: chain)
    monkeypatch.setattr(routing, "RETRY_SECONDS", 0)
    assert find_routes((40, -100), (40, -97), 60_000, 0).provider == "Backup"
    # The backup's answer isn't kept once the first provider is back.
    chain[0] = Provider("Mended", lambda *_: [STRAIGHT, NORTH, SOUTH], True, 9999, 0)
    assert find_routes((40, -100), (40, -97), 60_000, 0).provider == "Mended"


@pytest.mark.parametrize(
    ("first", "second", "second_is_truck", "used"),
    [
        ([STRAIGHT, NORTH], [STRAIGHT, NORTH, SOUTH], True, "Second"),
        ([STRAIGHT, NORTH], [STRAIGHT, NORTH], True, "First"),
        ([STRAIGHT, NORTH], [STRAIGHT, NORTH, SOUTH], False, "First"),  # never trucks for cars
    ],
)
def test_too_few_routes_asks_the_next_truck_provider(
    monkeypatch, first, second, second_is_truck, used
):
    def answers(routes):
        return lambda origin, via, *_: [] if via else routes

    chain = [
        Provider("First", answers(first), True, 9999, 0),
        Provider("Second", answers(second), second_is_truck, 9999, 0),
    ]
    monkeypatch.setattr(routing, "_providers", lambda miles: chain)
    caches["routes"].clear()
    assert find_routes((40, -100), (40, -97), 60_000, 0).provider == used


def test_a_broken_second_provider_keeps_the_first_ones_routes(monkeypatch):
    def broken(*_):
        raise AttributeError("a street with no name")

    chain = [
        Provider("First", lambda _, via, *__: [] if via else [STRAIGHT, NORTH], True, 9999, 0),
        Provider("Broken", broken, True, 9999, 0),
    ]
    monkeypatch.setattr(routing, "_providers", lambda miles: chain)
    caches["routes"].clear()
    assert find_routes((40, -100), (40, -97), 60_000, 0).provider == "First"


def test_car_routes_standing_in_for_truck_routes_arent_kept_long(monkeypatch):
    chain = [Provider("Empty", lambda *_: [], True, 9999, 0)]
    chain.append(Provider("Car", lambda *_: [STRAIGHT, NORTH, SOUTH], False, 9999, 0))
    monkeypatch.setattr(routing, "_providers", lambda miles: chain)
    monkeypatch.setattr(routing, "RETRY_SECONDS", 0)
    caches["routes"].clear()
    assert find_routes((40, -100), (40, -97), 60_000, 0).provider == "Car"
    chain[0] = Provider("Truck", lambda *_: [STRAIGHT, NORTH, SOUTH], True, 9999, 0)
    assert find_routes((40, -100), (40, -97), 60_000, 0).provider == "Truck"


def test_detour_limit_holds_when_a_faster_route_turns_up_later(provider):
    slow = Route(NORTH.points, NORTH.miles, [s * 1.8 for s in NORTH.seconds], [])
    provider([slow, STRAIGHT, SOUTH])
    times = [r.drive_s for r in find_routes((40, -100), (40, -97), 60_000, 0).routes]
    assert times[-1] <= 1.6 * times[0]


def test_overlap_and_doubling_back():
    same = footprint(STRAIGHT, 0.01)
    assert shared(same, same) == 1
    assert shared(same, footprint(NORTH, 0.01)) < 0.2
    assert doubled_back(STRAIGHT) == 0
    assert doubled_back(SPUR) > 0.1


def test_side_points_fall_on_both_sides():
    north, south = (side_point((40, -100), (40, -98), side) for side in (0.2, -0.2))
    assert north[0] > 40 > south[0]
    assert north[1] == south[1] == -99


def test_provider_choice(settings):
    settings.TOMTOM_API_KEY = ""
    assert [p.name for p in routing._providers(400)] == ["Valhalla", "OSRM"]
    assert [p.name for p in routing._providers(2400)] == ["OSRM"]
    settings.TOMTOM_API_KEY = "set"
    assert routing._providers(400)[0].name == "TomTom"


def assert_consistent(route):
    assert len(route.points) == len(route.miles) == len(route.seconds)
    assert route.miles == sorted(route.miles)
    assert route.seconds == sorted(route.seconds)
    assert route.miles[0] == route.seconds[0] == 0


def test_parses_a_real_valhalla_answer():
    trip = json.loads((FIXTURES / "valhalla.json").read_text())["trip"]
    route = valhalla.parse_trip(trip)
    assert_consistent(route)
    assert route.distance_mi == pytest.approx(trip["summary"]["length"])
    assert route.drive_s == pytest.approx(trip["summary"]["time"], rel=0.01)


def test_parses_a_real_osrm_answer_and_caps_speed():
    raw = json.loads((FIXTURES / "osrm.json").read_text())["routes"][0]
    route = osrm.parse_route(raw)
    assert_consistent(route)
    assert route.distance_mi == pytest.approx(raw["distance"] / 1609.344, rel=0.01)
    assert route.drive_s == pytest.approx(raw["duration"], rel=0.05)
    hops = zip(route.miles, route.miles[1:], route.seconds, route.seconds[1:], strict=False)
    assert all((m2 - m1) * 3600 <= 65.01 * (s2 - s1) for m1, m2, s1, s2 in hops)


def test_tomtom_progress_is_interpolated():
    route = tomtom.parse_route(
        {
            "legs": [{"points": [{"latitude": 40, "longitude": -100 + n} for n in (0, 1, 4)]}],
            "progress": [
                {"pointIndex": 0, "travelTimeInSeconds": 0, "distanceInMeters": 0},
                {"pointIndex": 2, "travelTimeInSeconds": 100, "distanceInMeters": 3218.688},
            ],
            "sections": [
                {"startPointIndex": 0, "endPointIndex": 2, "roadNumbers": [{"text": "I-80"}]}
            ],
        }
    )
    assert_consistent(route)
    assert route.miles == pytest.approx([0, 0.5, 2], abs=0.001)
    assert route.seconds == pytest.approx([0, 25, 100], abs=0.05)
    assert route.roads == ["I-80"]


def test_a_used_up_tomtom_limit_sends_the_trip_to_the_next_provider(monkeypatch, settings):
    settings.TOMTOM_API_KEY = "set"
    monkeypatch.setattr(limits, "TOMTOM_A_DAY", 0)
    monkeypatch.setattr(valhalla, "fetch", lambda *_: [STRAIGHT, NORTH, SOUTH])
    # The tests' network raises AssertionError if TomTom is called.
    assert find_routes((40, -100), (40, -97), 60_000, 0).provider == "Valhalla"


def test_one_visitors_used_up_share_doesnt_pick_the_router_for_others(monkeypatch, settings):
    settings.TOMTOM_API_KEY = "set"
    monkeypatch.setattr(limits, "TOMTOM_SHARE", 1)
    monkeypatch.setattr(tomtom, "fetch", lambda *_: [STRAIGHT, NORTH, SOUTH])
    monkeypatch.setattr(valhalla, "fetch", lambda *_: [STRAIGHT, NORTH, SOUTH])
    trip = ((40, -100), (40, -97), 60_000, 0)
    with limits.trip_slot("a"):
        limits.spend_tomtom()
        assert find_routes(*trip).provider == "Valhalla"
    with limits.trip_slot("b"):
        assert find_routes(*trip).provider == "TomTom"
    with limits.trip_slot("a"):  # already worked out, so it costs nothing to share
        assert find_routes(*trip).provider == "TomTom"


def test_a_share_that_runs_out_halfway_isnt_everyones_answer(monkeypatch, settings):
    settings.TOMTOM_API_KEY = "set"
    monkeypatch.setattr(limits, "TOMTOM_SHARE", 1)

    def two_calls(*_):
        limits.spend_tomtom()
        limits.spend_tomtom()

    monkeypatch.setattr(tomtom, "fetch", two_calls)
    monkeypatch.setattr(valhalla, "fetch", lambda *_: [STRAIGHT])
    monkeypatch.setattr(osrm, "fetch", lambda *_: [STRAIGHT])
    trip = ((40, -100), (40, -97), 60_000, 0)
    with limits.trip_slot("a"):
        assert find_routes(*trip).provider == "Valhalla"
    monkeypatch.setattr(tomtom, "fetch", lambda *_: [STRAIGHT, NORTH, SOUTH])
    with limits.trip_slot("b"):
        assert find_routes(*trip).provider == "TomTom"


def tomtom_then(monkeypatch, tomtom_fetch, other_fetch=lambda *_: [STRAIGHT, NORTH, SOUTH]):
    chain = [
        Provider("TomTom", tomtom_fetch, True, 9999, 0),
        Provider("Other", other_fetch, True, 9999, 0),
    ]
    monkeypatch.setattr(routing, "_providers", lambda miles: chain)


def two_routes(origin, via, *_):
    """TomTom with two routes to offer, and none through a side point."""
    limits.spend_tomtom()
    return [] if via else [STRAIGHT, NORTH]


def test_another_engines_three_routes_arent_everyones_when_one_share_runs_out(monkeypatch):
    monkeypatch.setattr(limits, "TOMTOM_SHARE", 1)
    tomtom_then(monkeypatch, two_routes)
    trip = ((40, -100), (40, -97), 60_000, 0)
    with limits.trip_slot("a"):
        assert find_routes(*trip).provider == "Other"
    tomtom_then(monkeypatch, lambda *_: [STRAIGHT, NORTH, SOUTH])
    with limits.trip_slot("b"):
        assert find_routes(*trip).provider == "TomTom"


def test_a_full_answer_from_a_visitors_last_call_is_shared(monkeypatch):
    monkeypatch.setattr(limits, "TOMTOM_SHARE", 1)
    calls = []

    def fetch(*_):
        limits.spend_tomtom()
        calls.append(1)
        return [STRAIGHT, NORTH, SOUTH]

    tomtom_then(monkeypatch, fetch)
    for visitor in ("a", "b"):
        with limits.trip_slot(visitor):
            assert find_routes((40, -100), (40, -97), 60_000, 0).provider == "TomTom"
    assert len(calls) == 1


def test_an_answer_standing_in_for_a_busy_tomtom_isnt_kept_long(monkeypatch):
    def busy_at_side_points(origin, via, *_):
        if via:
            raise PlannerError("rate_limited", "")
        return [STRAIGHT, NORTH]

    monkeypatch.setattr(routing, "RETRY_SECONDS", 0)
    trip = ((40, -100), (40, -97), 60_000, 0)
    with limits.trip_slot("a"):
        tomtom_then(monkeypatch, busy_at_side_points)
        assert find_routes(*trip).provider == "Other"
        tomtom_then(monkeypatch, lambda *_: [STRAIGHT, NORTH, SOUTH])
        assert find_routes(*trip).provider == "TomTom"


def test_a_second_best_answer_never_replaces_a_better_one(monkeypatch):
    monkeypatch.setattr(limits, "TOMTOM_SHARE", 1)
    trip = ((40, -100), (40, -97), 60_000, 0)
    with limits.trip_slot("b"):
        limits.spend_tomtom()
        tomtom_then(monkeypatch, two_routes)
        assert len(find_routes(*trip).routes) == 3
    with limits.trip_slot("a"):  # its last call goes well, and then everything else is down
        tomtom_then(monkeypatch, two_routes, lambda *_: [])
        assert len(find_routes(*trip).routes) == 2
    with limits.trip_slot("b"):
        assert len(find_routes(*trip).routes) == 3


def test_a_share_that_frees_up_during_the_search_still_isnt_everyones_answer(monkeypatch):
    monkeypatch.setattr(limits, "TOMTOM_SHARE", 1)

    def other(*_):
        limits.reset()  # a call from a day ago has just stopped counting
        return [STRAIGHT, NORTH, SOUTH]

    tomtom_then(monkeypatch, two_routes, other)
    trip = ((40, -100), (40, -97), 60_000, 0)
    with limits.trip_slot("a"):
        assert find_routes(*trip).provider == "Other"
    tomtom_then(monkeypatch, lambda *_: [STRAIGHT, NORTH, SOUTH])
    with limits.trip_slot("b"):
        assert find_routes(*trip).provider == "TomTom"


@pytest.mark.parametrize(
    ("code", "found_all", "kept"),
    [
        ("upstream", False, routing.RETRY_SECONDS),
        ("upstream_rejected", False, routing.CACHE_SECONDS),  # that point is just in a lake
        ("upstream", True, routing.CACHE_SECONDS),
    ],
)
def test_a_passing_fault_at_a_side_point_isnt_kept_long(monkeypatch, code, found_all, kept):
    calls = []

    def fetch(origin, via, *_):
        calls.append(via)
        if found_all and len(calls) == 3:
            return [SOUTH]
        if via:
            raise PlannerError(code, "")
        return [STRAIGHT, NORTH]

    lives = []
    for name in ("set", "add"):
        monkeypatch.setattr(LocMemCache, name, lambda *args: lives.append(args[3]))
    tomtom_then(monkeypatch, fetch)
    find_routes((40, -100), (40, -97), 60_000, 0)
    assert lives == [kept]


def test_departures_in_the_same_quarter_hour_share_their_routes(monkeypatch):
    calls = []

    def fetch(*_):
        calls.append(1)
        return [STRAIGHT, NORTH, SOUTH]

    fake = Provider("TomTom", fetch, True, 9999, 0, uses_departure=True)
    monkeypatch.setattr(routing, "_providers", lambda miles: [fake])
    for depart in (900, 901, 1799):
        find_routes((40, -100), (40, -97), 60_000, depart)
    assert len(calls) == 1
    find_routes((40, -100), (40, -97), 60_000, 1800)
    assert len(calls) == 2


def test_road_names():
    assert longest_roads(
        [("I 80;US 30", 90), ("WY 230", 40), ("Main Street", 99), ("I-25", 2)]
    ) == [
        "I-80",
        "US-30",
        "WY-230",
    ]
    assert main_roads(["I-80", "US-30"], [["I-80", "US-40"]]) == ["I-80", "US-30"]
    assert main_roads(["I-80"], [["I-80"]]) == ["I-80"]
    assert main_roads([], []) == []


def test_a_faster_duplicate_replaces_the_slower_one(provider):
    slower = Route(STRAIGHT.points, STRAIGHT.miles, [s * 1.2 for s in STRAIGHT.seconds], [])
    long_way = Route(NORTH.points, NORTH.miles, _spread(NORTH, STRAIGHT.drive_s * 1.75), [])
    provider([slower, long_way], [STRAIGHT])
    found = find_routes((40, -100), (40, -97), 60_000, 0).routes
    assert [round(r.drive_s) for r in found] == [round(STRAIGHT.drive_s)]


def _spread(route, total_s):
    return [mile / route.distance_mi * total_s for mile in route.miles]


def test_a_first_answer_that_doubles_back_gives_way(provider):
    provider([SPUR, STRAIGHT])
    found = find_routes((40, -100), (40, -97), 60_000, 0).routes
    assert [round(r.distance_mi) for r in found] == [round(STRAIGHT.distance_mi)]


def test_ends_that_snap_together_are_not_a_route(provider):
    provider([Route([(40, -100), (40, -100)], [0.0, 0.0], [0.0, 0.0], [])])
    with pytest.raises(PlannerError, match="No truck route"):
        find_routes((40, -100), (40.02, -100), 60_000, 0)


def test_doubling_back_is_measured_in_miles_not_points():
    dense = [(40, -100 + n / 1000) for n in range(1500)]
    spur = [(40, -98.5), (40.15, -98.5), (40, -98.5)]
    after = [(40, -98.5 + n / 1000) for n in range(1, 1500)]
    sparse = doubled_back(path((40, -100), *spur, (40, -97)))
    assert doubled_back(path(*dense, *spur, *after)) == pytest.approx(sparse, abs=0.005)
    assert sparse > 0.03


def test_valhalla_weight_is_rounded_up(monkeypatch):
    sent = {}

    def fake(*_, content):
        sent.update(json.loads(content))
        return {"trip": {"legs": []}}

    monkeypatch.setattr(valhalla, "fetch_json", fake)
    with pytest.raises((IndexError, ValueError, KeyError)):
        valhalla.fetch((40, -100), None, (40, -97), 79_400, 0)
    assert sent["costing_options"]["truck"]["weight"] == 36.1  # 36.015 tonnes


def test_a_trip_running_out_of_time_keeps_the_routes_it_has(provider, monkeypatch):
    asked = provider([STRAIGHT], [NORTH], [SOUTH])
    monkeypatch.setattr(routing, "time_left", lambda: 0.5)
    assert len(find_routes((40, -100), (40, -97), 60_000, 0).routes) == 1
    assert asked == [None]


def test_a_call_that_cannot_start_in_time_isnt_waited_for(monkeypatch):
    slow = Provider("Slow", lambda *_: [STRAIGHT, NORTH, SOUTH], True, 9999, 100)
    quick = Provider("Quick", lambda *_: [STRAIGHT, NORTH, SOUTH], True, 9999, 0)
    monkeypatch.setattr(routing, "_providers", lambda miles: [slow, quick])
    monkeypatch.setattr(routing, "time_left", lambda: 20.0)
    assert find_routes((40, -100), (40, -97), 60_000, 0).provider == "Slow"
    assert find_routes((41, -100), (41, -97), 60_000, 0).provider == "Quick"


POINTS = [(40, -100 + n) for n in range(4)]
HOURS_1_TO_3 = [0.0, 3600.0, 7200.0, 10_800.0]


@pytest.mark.parametrize(
    "bad",
    [
        Route([(40, -100)], [0.0], [0.0], []),
        Route(POINTS, [0.0, 53.0, 106.0], HOURS_1_TO_3, []),
        Route(POINTS, [0.0, 53.0, 106.0, 159.0], HOURS_1_TO_3[:3], []),
        Route([(40, -100), (40, math.nan)], [0.0, 53.0], [0.0, 3600.0], []),
        Route([(40, -100), (91, -99)], [0.0, 53.0], [0.0, 3600.0], []),
        Route([(40, -100), (40, -181)], [0.0, 53.0], [0.0, 3600.0], []),
        Route(POINTS, [0.0, 53.0, math.nan, 159.0], HOURS_1_TO_3, []),
        Route(POINTS, [0.0, 53.0, 106.0, math.inf], HOURS_1_TO_3, []),
        Route(POINTS, [0.0, 53.0, 106.0, 1e12], HOURS_1_TO_3, []),
        Route(POINTS, [0.0, 100.0, 30_100.0, 300.0], HOURS_1_TO_3, []),  # hidden by the total
        Route(POINTS, [100.0, 153.0, 206.0, 259.0], HOURS_1_TO_3, []),  # starts part way
        Route(POINTS, [0.0, 53.0, 106.0, 159.0], [40_000.0] * 4, []),
        Route(POINTS, [0.0, 53.0, 106.0, 159.0], [0.0, 1.0, 2.0, 3.0], []),  # too fast
        Route(POINTS, [0.0, 50.0, 100.0, 150.0], [0.0, 0.0, 7200.0, 10_800.0], []),  # one hop
        Route(POINTS, [-1e12, 53.0, 106.0, 159.0], HOURS_1_TO_3, []),
        Route(POINTS, [0.0, 53.0, 106.0, 159.0], [0.0, 7200.0, 3600.0, 10_800.0], []),
        Route(POINTS, [0.0, 53.0, 106.0, 159.0], [0.0, 3600.0, 7200.0, 1e9], []),
    ],
)
def test_a_route_with_impossible_numbers_goes_to_the_next_provider(monkeypatch, bad):
    tomtom_then(monkeypatch, lambda *_: [STRAIGHT, NORTH, SOUTH, bad])
    assert find_routes((40, -100), (40, -97), 60_000, 0).provider == "Other"


def test_too_many_routes_or_points_go_to_the_next_provider(monkeypatch):
    tomtom_then(monkeypatch, lambda *_: [STRAIGHT, NORTH, SOUTH] * 4)
    assert find_routes((40, -100), (40, -97), 60_000, 0).provider == "Other"
    monkeypatch.setattr(routing, "MAX_POINTS", len(NORTH.points) - 1)
    tomtom_then(monkeypatch, lambda *_: [NORTH], lambda *_: [STRAIGHT])
    assert find_routes((41, -100), (41, -97), 60_000, 0).provider == "Other"


def test_a_number_too_big_for_a_float_goes_to_the_next_provider(monkeypatch):
    tomtom_then(monkeypatch, lambda *_: [10**400 / tomtom.METERS_PER_MILE])
    assert find_routes((40, -100), (40, -97), 60_000, 0).provider == "Other"


def test_repeated_points_stops_and_rounding_are_part_of_real_routes(provider):
    points = [(40, -100), (40, -100), (40, -99), (40, -99), (40, -97)]
    miles = [0.0, 0.0, 53.0, 53.0 - 1e-12, 159.0]
    provider([Route(points, miles, [0.0, 0.0, 3600.0, 3900.0, 10_800.0], [])])
    assert len(find_routes((40, -100), (40, -97), 60_000, 0).routes) == 1


def test_a_coast_to_coast_route_is_accepted():
    long = path(*[(40, -124 + n / 50) for n in range(2501)])  # 100,000 points
    routing._check([long, long, long, long])
