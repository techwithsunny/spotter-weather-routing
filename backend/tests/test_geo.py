import pytest

from planner.geo import Route, decode_polyline, interpolate, miles_between, simplify


def test_decode_matches_googles_published_example():
    assert decode_polyline("_p~iF~ps|U_ulLnnqC_mqNvxq`@", 5) == [
        (38.5, -120.2),
        (40.7, -120.95),
        (43.252, -126.453),
    ]


def test_a_number_longer_than_any_coordinate_is_refused():
    with pytest.raises(ValueError, match="too long"):
        decode_polyline("~" * 100 + "??", 5)


def test_distance_chicago_to_denver():
    assert miles_between((41.8781, -87.6298), (39.7392, -104.9903)) == pytest.approx(919, abs=2)


def test_interpolate_holds_past_the_ends():
    assert [interpolate(x, [0, 10], [0, 100]) for x in (-1, 0, 5, 10, 11)] == [0, 0, 50, 100, 100]


def test_a_place_on_the_route_is_found_without_copying_the_route():
    class Uncopied(list):
        def __iter__(self):
            raise AssertionError("went through every point")

    points = Uncopied([(40.0, -100.0), (40.0, -99.0), (41.0, -99.0)])
    route = Route(points, [0, 50, 100], [0, 10, 30], [])
    assert [route.at_mile(mile) for mile in (-1, 0, 25, 50, 75, 100, 101)] == [
        ((40.0, -100.0), 0),
        ((40.0, -100.0), 0),
        ((40.0, -99.5), 5),
        ((40.0, -99.0), 10),
        ((40.5, -99.0), 20),
        ((41.0, -99.0), 30),
        ((41.0, -99.0), 30),
    ]


def test_simplify_keeps_corners_distance_and_time():
    points = [(40.0, -100.0), (40.0, -99.5), (40.0, -99.0), (41.0, -99.0)]
    small = simplify(Route(points, [0, 26.5, 53, 122], [0, 1, 2, 5], ["I-80"]), 0.1)
    assert small.points == [points[0], points[2], points[3]]
    assert (small.miles, small.seconds) == ([0, 53, 122], [0, 2, 5])


def test_simplify_keeps_speed_changes_on_a_straight_road():
    points = [(40.0, -100.0 + n / 53) for n in range(101)]
    seconds = [n * 216.0 if n <= 50 else 10_800 + (n - 50) * 72.0 for n in range(101)]
    small = simplify(Route(points, [float(n) for n in range(101)], seconds, []), 0.1)
    assert len(small.points) < 10
    assert small.at_mile(50)[1] == pytest.approx(10_800, abs=60)


def test_a_wait_at_the_very_end_counts_towards_the_arrival():
    route = Route([(40, -100), (40, -99), (40, -99)], [0.0, 50.0, 50.0], [0.0, 3600.0, 4200.0], [])
    assert route.at_mile(50) == ((40, -99), 4200.0)
