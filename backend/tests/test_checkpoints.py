import itertools

import pytest

from planner.checkpoints import evaluate, place_stops, track, with_rest
from planner.risk import Conditions, Tier
from tests.helpers import straight_route


@pytest.mark.parametrize("interval", [10, 25, 50])
def test_spacing_covers_the_route_exactly(interval):
    stops = place_stops(straight_route(203.7), interval, rest=False)
    assert stops[0].mile == 0
    assert stops[-1].mile == 203.7
    gaps = [b.mile - a.mile for a, b in itertools.pairwise(stops)]
    assert all(gap == interval for gap in gaps[:-1])
    assert interval / 4 <= gaps[-1] <= interval * 1.25
    assert sum(stop.to_mi - stop.from_mi for stop in stops) == pytest.approx(203.7)
    assert all(a.to_mi == b.from_mi for a, b in itertools.pairwise(stops))


def test_each_stop_covers_half_the_gap_to_its_neighbours():
    stops = place_stops(straight_route(60), 25, rest=False)
    assert [(s.mile, s.from_mi, s.to_mi) for s in stops] == [
        (0, 0, 12.5),
        (25, 12.5, 37.5),
        (50, 37.5, 55),
        (60, 55, 60),
    ]


def test_a_last_gap_of_exactly_a_quarter_is_kept():
    assert [s.mile for s in place_stops(straight_route(62.5), 50, rest=False)] == [0, 50, 62.5]
    assert [s.mile for s in place_stops(straight_route(62), 50, rest=False)] == [0, 62]


def test_trip_shorter_than_the_interval_has_both_ends():
    assert [s.mile for s in place_stops(straight_route(8), 50, rest=False)] == [0, 8]


def test_eta_uses_the_routers_times_not_an_average_speed():
    route = straight_route(100)
    # The first half takes 3 hours, the second half 1.
    route.seconds[:] = [
        m / 50 * 3 * 3600 if m <= 50 else 10800 + (m - 50) * 72 for m in route.miles
    ]
    middle = place_stops(route, 50, rest=False)[1]
    assert middle.elapsed_s == pytest.approx(3 * 3600)


def test_weather_is_read_at_the_eta_not_at_departure():
    asked = []

    def forecast(place, when):
        asked.append(when)
        return Conditions(50.0 if when > 1_000_000 + 3600 else 5.0, 0.0, 0.0)

    found = evaluate(place_stops(straight_route(120), 50, False), 1_000_000, 20_000, forecast)
    assert asked == [1_000_000, 1_003_000, 1_006_000, 1_007_200]
    assert [c.assessment.tier for c in found] == [Tier.LOW, Tier.LOW, Tier.SEVERE, Tier.SEVERE]


@pytest.mark.parametrize(
    ("driving", "elapsed"),
    [(0, 0), (8, 8), (8.01, 8.51), (11, 11.5), (11.01, 21.51), (19, 29.5), (22, 33), (23, 44)],
)
def test_rest_rules(driving, elapsed):
    assert with_rest(driving * 3600) / 3600 == pytest.approx(elapsed)


def test_track_stands_still_during_rests():
    route = straight_route(750, mph=50)  # 15 hours of driving
    points = track(route, place_stops(route, 50, rest=True), rest=True)
    hours = {round(mile, 1): [] for _, mile in points}
    for seconds, mile in points:
        hours[round(mile, 1)].append(round(seconds / 3600, 2))
    assert (hours[400][0], hours[400][-1]) == (8, 8.5)  # half an hour after 8 h at the wheel
    assert (hours[550][0], hours[550][-1]) == (11.5, 21.5)  # ten hours after 11
    assert points[-1] == (25.5 * 3600, 750)
    assert points == sorted(points, key=lambda point: point[1])
    assert len(track(route, place_stops(route, 50, rest=False), rest=False)) == 16
