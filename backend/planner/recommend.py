"""Scores and ranks routes in the brief's order. Pure functions."""

from dataclasses import dataclass

from .checkpoints import Checkpoint
from .risk import Tier

# Average risk runs from 0 to 4. A smaller gap than this counts as level, so travel time decides:
# a little more moderate wind isn't worth hours of extra driving.
LEVEL_RISK = 0.25


@dataclass(frozen=True, slots=True)
class RouteScore:
    route_id: str
    miles: dict[Tier, float]
    unknown_mi: float
    average_risk: float  # tier number weighted by miles, 0 to 4
    elapsed_s: float

    @property
    def danger(self) -> tuple[bool, int, int, int]:
        """The rules that always beat travel time. Lower is better, in whole miles.

        A sliver of no-travel road can round to 0 miles, so passable routes come first outright.

        Miles with no forecast count as severe: a road nobody can vouch for isn't a safe one.
        """
        return (
            not self.passable,
            round(self.miles[Tier.NO_TRAVEL]),
            round(self.miles[Tier.SEVERE] + self.unknown_mi),
            round(self.miles[Tier.HIGH]),
        )

    @property
    def passable(self) -> bool:
        return self.miles[Tier.NO_TRAVEL] == 0


@dataclass(frozen=True, slots=True)
class Recommendation:
    route_id: str
    depart_ok: bool
    headline: str
    reason: str


def score(route_id: str, checkpoints: list[Checkpoint], elapsed_s: float) -> RouteScore:
    miles = dict.fromkeys(Tier, 0.0)
    unknown = 0.0
    for checkpoint in checkpoints:
        if checkpoint.assessment.tier is None:
            unknown += checkpoint.covered_mi
        else:
            miles[checkpoint.assessment.tier] += checkpoint.covered_mi
    weighted = sum(tier * covered for tier, covered in miles.items()) + Tier.SEVERE * unknown
    total = sum(miles.values()) + unknown
    return RouteScore(route_id, miles, unknown, weighted / total if total else 0.0, elapsed_s)


def _level(worse: RouteScore, better: RouteScore) -> bool:
    return round(worse.average_risk - better.average_risk, 6) <= LEVEL_RISK


def rank(scores: list[RouteScore]) -> list[RouteScore]:
    left = sorted(scores, key=lambda s: (s.danger, s.average_risk, s.elapsed_s))
    ranked = []
    while left:
        lowest = left[0]
        level = [s for s in left if s.danger == lowest.danger and _level(s, lowest)]
        best = min(level, key=lambda s: s.elapsed_s)
        ranked.append(best)
        left.remove(best)
    return ranked


def _duration(seconds: float) -> str:
    minutes = round(seconds / 60)
    return f"{minutes // 60} h {minutes % 60} min" if minutes >= 60 else f"{minutes} min"


def _miles(value: float) -> str:
    if value < 0.5:
        return "under 1 mile" if value else "none"
    return f"{value:.0f} mile{'' if round(value) == 1 else 's'}"


def _why(best: RouteScore, runner_up: RouteScore) -> str:
    """The first rule that separates the winner from the next route, with its numbers."""
    other = f"route {runner_up.route_id}"
    severe = "severe or unknown" if best.unknown_mi or runner_up.unknown_mi else "severe"
    for name, mine, theirs in (
        ("no-travel", best.miles[Tier.NO_TRAVEL], runner_up.miles[Tier.NO_TRAVEL]),
        (
            severe,
            best.miles[Tier.SEVERE] + best.unknown_mi,
            runner_up.miles[Tier.SEVERE] + runner_up.unknown_mi,
        ),
        ("high-risk", best.miles[Tier.HIGH], runner_up.miles[Tier.HIGH]),
    ):
        if round(mine) != round(theirs) or (name == "no-travel" and bool(mine) != bool(theirs)):
            if mine == 0:
                return (
                    f"It avoids {name} conditions. "
                    f"The next best, {other}, has {_miles(theirs)} of them."
                )
            return (
                f"It has {_miles(mine)} in {name} conditions, against {_miles(theirs)} on {other}."
            )
    if not _level(runner_up, best):
        return (
            "No-travel, severe and high miles are level. Its average risk is lower: "
            f"{best.average_risk:.1f} of 4, against {runner_up.average_risk:.1f} on {other}."
        )
    saved = runner_up.elapsed_s - best.elapsed_s
    if round(saved / 60) == 0:
        return f"It's level with {other} on both weather risk and travel time."
    return f"Weather risk is about level, and it's {_duration(saved)} faster than {other}."


def recommend(ranked: list[RouteScore]) -> Recommendation:
    best = ranked[0]
    if not best.passable:
        subject = "Every route has" if len(ranked) > 1 else "The only route found has"
        return Recommendation(
            best.route_id,
            False,
            "Don't depart at this time",
            f"{subject} no-travel conditions. Route {best.route_id} is the least bad, "
            f"with {_miles(best.miles[Tier.NO_TRAVEL])} of them.",
        )
    if best.unknown_mi > sum(best.miles.values()):
        return Recommendation(
            best.route_id,
            False,
            "Not enough forecast to choose",
            f"{_miles(best.unknown_mi)} of route {best.route_id} have no forecast. "
            "Check again closer to departure.",
        )
    reason = _why(best, ranked[1]) if len(ranked) > 1 else "It's the only route found."
    slower = best.elapsed_s - min(s.elapsed_s for s in ranked)
    if slower >= 60:
        reason += f" Route {best.route_id} takes {_duration(slower)} longer than the fastest one."
    return Recommendation(best.route_id, True, f"Take route {best.route_id}", reason)
