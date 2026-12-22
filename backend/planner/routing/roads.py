"""Road numbers that name a route, such as "I-80"."""

import re
from collections import defaultdict
from collections.abc import Iterable

NUMBERED = re.compile(r"^(I|US|[A-Z]{2})[ -]?(\d+)\b")


def longest_roads(stretches: Iterable[tuple[str, float]]) -> list[str]:
    """Numbered roads that make up at least 5% of the numbered miles, longest first."""
    totals: dict[str, float] = defaultdict(float)
    for name, length in stretches:
        for part in name.split(";"):
            if match := NUMBERED.match(part.strip()):
                totals[f"{match[1]}-{match[2]}"] += length
    floor = sum(totals.values()) * 0.05
    return sorted((road for road in totals if totals[road] >= floor), key=lambda r: -totals[r])


def main_roads(roads: list[str], others: list[list[str]]) -> list[str]:
    """The longest road, plus the longest one the other routes don't use when there is one."""
    elsewhere = {road for other in others for road in other}
    second = next((road for road in roads[1:] if road not in elsewhere), None)
    return [roads[0], second] if second else roads[:2]
