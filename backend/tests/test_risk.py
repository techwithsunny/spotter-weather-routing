import math

import pytest

from planner.risk import Conditions, Tier, assess, rain_tier, severity, snow_tier, wind_tier

L, M, H, S, N = Tier


@pytest.mark.parametrize(
    ("mph", "tier"),
    [(0, L), (24.9, L), (25, M), (34.5, M), (34.9, M), (35, H), (44.9, H), (45, S), (54.9, S)]
    + [(55, N), (80, N)],
)
def test_wind_edges(mph, tier):
    assert wind_tier(mph) is tier


@pytest.mark.parametrize(
    ("rate", "tier"),
    [(0, L), (0.099, L), (0.1, M), (0.249, M), (0.25, H), (0.499, H), (0.5, S), (1.0, S)]
    + [(1.001, N)],
)
def test_rain_edges(rate, tier):
    assert rain_tier(rate) is tier


@pytest.mark.parametrize(
    ("rate", "tier"),
    [(0, L), (0.49, L), (0.5, M), (0.99, M), (1.0, H), (1.99, H), (2.0, S), (3.0, S), (3.01, N)],
)
def test_snow_edges(rate, tier):
    assert snow_tier(rate) is tier


@pytest.mark.parametrize(
    ("mph", "load", "tier", "raised"),
    [
        (45, 30_000, S, False),
        (45, 30_001, N, True),
        (54.9, 30_001, N, True),
        (44.9, 30_001, H, False),
        (35, 40_000, H, False),
        (35, 40_001, S, True),
        (44.9, 40_001, S, True),
        (34.9, 60_000, M, False),
        (55, 0, N, False),
        (55, 60_000, N, False),
    ],
)
def test_load_rules(mph, load, tier, raised):
    found = assess(Conditions(mph, 0, 0), load)
    assert (found.tier, found.load_rule) == (tier, raised)


def test_worst_condition_wins_and_says_why():
    found = assess(Conditions(30, 0.6, 0.2), 10_000)
    assert found.tier is S
    assert found.reason == "0.6 in/hr rain"


def test_load_rule_reason_names_the_rule():
    found = assess(Conditions(47.3, 0, 0), 35_000)
    assert found.reason == ("47.3 mph wind is severe, raised to no travel by a load over 30,000 lb")


@pytest.mark.parametrize("gap", ["wind_mph", "rain_in_hr", "snow_in_hr"])
def test_missing_data_is_unknown_not_low(gap):
    values = {"wind_mph": 5.0, "rain_in_hr": 0.0, "snow_in_hr": 0.0} | {gap: None}
    found = assess(Conditions(**values), 10_000)
    assert found.tier is None
    assert severity(Conditions(**values), 10_000) is None


def test_no_travel_stands_even_when_other_data_is_missing():
    assert assess(Conditions(60, None, None), 10_000).tier is N
    assert severity(Conditions(60, None, None), 10_000) == 4


def test_gusts_dont_change_the_tier():
    assert assess(Conditions(20, 0, 0, gust_mph=70), 45_000).tier is L


def test_heatmap_score_always_agrees_with_the_tier():
    for load in (10_000, 30_001, 40_001):
        for wind in (0, 24.9, 25, 35, 44.9, 45, 54.9, 55, 70):
            for rain in (0, 0.1, 0.25, 0.5, 1.0, 1.1):
                for snow in (0, 0.5, 1.0, 2.0, 3.0, 3.1):
                    conditions = Conditions(wind, rain, snow)
                    score = severity(conditions, load)
                    assert math.floor(round(score, 2)) == assess(conditions, load).tier
