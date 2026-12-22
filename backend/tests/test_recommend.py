import pytest

from planner.recommend import RouteScore, rank, recommend, score
from planner.risk import Tier
from tests.helpers import checkpoint


def make(route_id, hours=10.0, avg=0.0, unknown=0.0, **miles):
    tiers = {tier: float(miles.get(tier.name.lower(), 0)) for tier in Tier}
    return RouteScore(route_id, tiers, unknown, avg, hours * 3600)


@pytest.mark.parametrize(
    ("winner", "loser"),
    [
        # Each rule beats every rule below it.
        (dict(no_travel=0, severe=90, high=90, avg=3, hours=20), dict(no_travel=1)),
        (dict(no_travel=0, severe=90), dict(no_travel=0.2)),
        (dict(severe=5, high=90, avg=3, hours=20), dict(severe=6)),
        (dict(high=5, avg=3, hours=20), dict(high=6)),
        (dict(avg=0.2, hours=20), dict(avg=0.5)),
        (dict(hours=10), dict(hours=10.1)),
        # Differences below the rounding fall through to the next rule.
        (dict(severe=5.4, hours=9), dict(severe=5.0, hours=10)),
        (dict(avg=0.24, hours=9), dict(avg=0.21, hours=10)),
        # Unknown road counts as severe.
        (dict(severe=9, hours=20), dict(unknown=10)),
    ],
)
def test_ranking_order(winner, loser):
    ranked = rank([make("A", **loser), make("B", **winner)])
    assert [s.route_id for s in ranked] == ["B", "A"]


def test_average_risk_is_weighted_by_miles():
    found = score("A", [checkpoint(Tier.LOW, 90), checkpoint(Tier.SEVERE, 10)], 0)
    assert found.average_risk == pytest.approx(0.3)
    assert found.miles[Tier.SEVERE] == 10


def test_unknown_miles_are_kept_apart_and_never_low():
    found = score("A", [checkpoint(Tier.LOW, 50), checkpoint(None, 50)], 0)
    assert (found.miles[Tier.LOW], found.unknown_mi) == (50, 50)
    assert found.average_risk == pytest.approx(1.5)


def advice(*scores):
    return recommend(rank(list(scores)))


def test_all_no_travel_says_dont_depart_and_names_the_least_bad():
    found = advice(make("A", no_travel=40), make("B", no_travel=12))
    assert (found.route_id, found.depart_ok) == ("B", False)
    assert found.headline == "Don't depart at this time"
    assert "Route B is the least bad, with 12 miles" in found.reason


def test_reason_names_the_deciding_rule():
    assert advice(make("A"), make("B", no_travel=30)).reason.startswith(
        "It avoids no-travel conditions. The next best, route B, has 30 miles of them."
    )
    assert "3 miles in severe conditions, against 9 miles on route B" in (
        advice(make("A", severe=3), make("B", severe=9)).reason
    )
    assert (
        "average risk is lower: 0.1 of 4" in advice(make("A", avg=0.1), make("B", avg=0.5)).reason
    )
    assert "1 h 30 min faster than route B" in advice(make("A"), make("B", hours=11.5)).reason
    assert "level with route B" in advice(make("A"), make("B")).reason


def test_small_risk_gap_does_not_cost_hours():
    slow, quick = make("A", avg=0.0, hours=52), make("B", avg=0.2, hours=44)
    assert [s.route_id for s in rank([slow, quick])] == ["B", "A"]
    assert (
        advice(slow, quick).reason
        == "Weather risk is about level, and it's 8 h 0 min faster than route A."
    )
    # A gap of exactly 0.25 is level, however floating point rounds it.
    assert advice(make("A", avg=0.3, hours=4), make("B", avg=0.55, hours=3.5)).route_id == "B"
    # A real gap in risk still beats time.
    assert advice(slow, make("B", avg=0.3, hours=44)).route_id == "A"
    # So does a single mile of worse weather.
    assert advice(slow, make("B", high=1, avg=0.0, hours=44)).route_id == "A"


def test_reason_owns_up_to_a_slower_pick():
    found = advice(make("A", high=20, hours=8), make("B", hours=10))
    assert found.route_id == "B"
    assert found.reason.endswith("Route B takes 2 h 0 min longer than the fastest one.")


def test_mostly_unknown_route_is_not_recommended():
    found = advice(make("A", unknown=80, low=20))
    assert not found.depart_ok
    assert found.headline == "Not enough forecast to choose"
