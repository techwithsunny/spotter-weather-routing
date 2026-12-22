"""The brief's risk and load rules. Pure functions: no I/O, no clock."""

from dataclasses import dataclass
from enum import IntEnum


class Tier(IntEnum):
    LOW = 0
    MODERATE = 1
    HIGH = 2
    SEVERE = 3
    NO_TRAVEL = 4

    @property
    def label(self) -> str:
        return self.name.replace("_", " ").lower()


@dataclass(frozen=True, slots=True)
class Conditions:
    """Weather at one place and time. None means the forecast has no value."""

    wind_mph: float | None
    rain_in_hr: float | None
    snow_in_hr: float | None
    gust_mph: float | None = None


@dataclass(frozen=True, slots=True)
class Assessment:
    tier: Tier | None  # None is "unknown", which is never treated as low
    reason: str
    load_rule: bool = False


# Lower edges of moderate, high, severe and no travel. A shared edge goes to the worse tier.
WIND_EDGES = (25.0, 35.0, 45.0, 55.0)
RAIN_EDGES = (0.10, 0.25, 0.50, 1.00)
SNOW_EDGES = (0.5, 1.0, 2.0, 3.0)

NO_TRAVEL_LOAD_LB = 30_000  # strictly above this, severe wind means no travel
SEVERE_LOAD_LB = 40_000  # strictly above this, high wind means severe


def wind_tier(mph: float) -> Tier:
    return Tier(sum(mph >= edge for edge in WIND_EDGES))


def _precipitation_tier(rate: float, edges: tuple[float, ...]) -> Tier:
    # The brief writes no travel as ">1.00" and ">3.0", so the last edge itself stays severe.
    return Tier(sum(rate >= edge for edge in edges[:3]) + (rate > edges[3]))


def rain_tier(rate: float) -> Tier:
    return _precipitation_tier(rate, RAIN_EDGES)


def snow_tier(rate: float) -> Tier:
    return _precipitation_tier(rate, SNOW_EDGES)


def loaded_wind_tier(mph: float, load_lb: float) -> Tier:
    """Wind tier after the load rules."""
    tier = wind_tier(mph)
    if tier is Tier.SEVERE and load_lb > NO_TRAVEL_LOAD_LB:
        return Tier.NO_TRAVEL
    if tier is Tier.HIGH and load_lb > SEVERE_LOAD_LB:
        return Tier.SEVERE
    return tier


def assess(conditions: Conditions, load_lb: float) -> Assessment:
    """Worst of wind, rain and snow, with the reason in words."""
    found: list[tuple[Tier, str, bool]] = []
    missing: list[str] = []

    if conditions.wind_mph is None:
        missing.append("wind")
    else:
        base = wind_tier(conditions.wind_mph)
        tier = loaded_wind_tier(conditions.wind_mph, load_lb)
        text = f"{conditions.wind_mph:g} mph wind"
        if tier is not base:
            limit = NO_TRAVEL_LOAD_LB if base is Tier.SEVERE else SEVERE_LOAD_LB
            text += f" is {base.label}, raised to {tier.label} by a load over {limit:,} lb"
        found.append((tier, text, tier is not base))

    for name, rate, classify in (
        ("rain", conditions.rain_in_hr, rain_tier),
        ("snow", conditions.snow_in_hr, snow_tier),
    ):
        if rate is None:
            missing.append(name)
        else:
            found.append((classify(rate), f"{rate:g} in/hr {name}", False))

    worst = max((tier for tier, _, _ in found), default=Tier.LOW)
    if missing and worst is not Tier.NO_TRAVEL:
        return Assessment(None, f"No forecast for {' or '.join(missing)} at this time")
    if worst is Tier.LOW:
        return Assessment(worst, "Wind, rain and snow are all in the low range")
    causes = [(text, load_rule) for tier, text, load_rule in found if tier is worst]
    return Assessment(
        worst, "; ".join(text for text, _ in causes), any(load_rule for _, load_rule in causes)
    )


def _score(value: float, edges: tuple[float, ...], tier: Tier) -> float:
    """Position inside the tier, so that floor(score) is the tier itself."""
    if tier is Tier.NO_TRAVEL:
        return float(tier)
    band = min(sum(value >= edge for edge in edges), 3)
    low, high = (0.0, *edges)[band], edges[band]
    return tier + min((value - low) / (high - low), 0.99)


def severity(conditions: Conditions, load_lb: float) -> float | None:
    """Continuous 0-4 score for the heatmap. Its whole number is always the assessed tier."""
    if assess(conditions, load_lb).tier is None:
        return None
    scores = [0.0]
    if (wind := conditions.wind_mph) is not None:
        scores.append(_score(wind, WIND_EDGES, loaded_wind_tier(wind, load_lb)))
    if (rain := conditions.rain_in_hr) is not None:
        scores.append(_score(rain, RAIN_EDGES, rain_tier(rain)))
    if (snow := conditions.snow_in_hr) is not None:
        scores.append(_score(snow, SNOW_EDGES, snow_tier(snow)))
    return max(scores)
