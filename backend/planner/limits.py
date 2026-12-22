"""Keeps one visitor, or one slow upstream, from using up what everyone shares.

Counts live in this process's memory. Several server instances each keep their own.
"""

import math
import threading
import time
from collections import Counter, deque
from collections.abc import Callable, Iterator
from concurrent.futures import Future
from contextlib import contextmanager
from contextvars import ContextVar
from itertools import accumulate

from .errors import PlannerError

TRIPS_AT_ONCE = 8  # half the server's threads, so health checks and place search still answer
TRIPS_PER_VISITOR = 3  # one on screen, and a couple the visitor has already moved on from
TRIP_SECONDS = 40.0

HOUR, DAY = 3600.0, 86400.0
# Open-Meteo's free plan allows 600 places a minute, 5,000 an hour and 10,000 a day.
WEATHER_LIMITS = ((60.0, 580), (HOUR, 4_900), (DAY, 9_800))
WEATHER_SHARE = ((HOUR, 3_000), (DAY, 6_000))  # the most one visitor can use
TOMTOM_A_DAY = 640  # its free plan allows 20,000 route requests a month
TOMTOM_SHARE = 200  # the most one visitor can use, about 60 new trips

_guard = threading.Lock()
_running: Counter[str] = Counter()
_shared: dict[str, Future] = {}
_spent: deque[tuple[float, str, int]] = deque()  # (when, visitor, places)
_tomtom: deque[tuple[float, str]] = deque()  # (when, visitor)
_visitor: ContextVar[str] = ContextVar("visitor", default="")
_deadline: ContextVar[float] = ContextVar("deadline", default=math.inf)


def reset() -> None:
    """Forget every count. For tests."""
    _running.clear()
    _spent.clear()
    _tomtom.clear()


def _busy() -> PlannerError:
    message = "The planner is busy. Try again in a few seconds."
    return PlannerError("busy", message, 503, retry_after=5)


@contextmanager
def trip_slot(visitor: str) -> Iterator[None]:
    """Room to work out one trip, with a time limit. Refuses at once when there's no room."""
    with _guard:
        if _running.total() >= TRIPS_AT_ONCE or _running[visitor] >= TRIPS_PER_VISITOR:
            raise _busy()
        _running[visitor] += 1
    who = _visitor.set(visitor)
    until = _deadline.set(time.monotonic() + TRIP_SECONDS)
    try:
        yield
    finally:
        _deadline.reset(until)
        _visitor.reset(who)
        with _guard:
            _running[visitor] -= 1
            if not _running[visitor]:
                del _running[visitor]


@contextmanager
def keep_back(seconds: float) -> Iterator[None]:
    """Make the time limit come sooner, so that the next step still has `seconds`."""
    until = _deadline.set(_deadline.get() - seconds)
    try:
        yield
    finally:
        _deadline.reset(until)


def visitor() -> str:
    return _visitor.get()


def time_left() -> float:
    """Seconds this trip may still take."""
    return _deadline.get() - time.monotonic()


def once[T](key: str, work: Callable[[], T]) -> T:
    """Run `work`, or wait for the answer if another request is already running it."""
    with _guard:
        mine = key not in _shared
        future = _shared.setdefault(key, Future())
    if not mine:
        try:
            return future.result(timeout=max(0.0, min(time_left(), TRIP_SECONDS)))
        except TimeoutError as error:
            raise _busy() from error
    try:
        result = work()
    except BaseException as error:
        future.set_exception(error)
        raise
    else:
        future.set_result(result)
        return result
    finally:
        with _guard:
            del _shared[key]


def spend_weather(places: int) -> None:
    """Count places about to be looked up. Refuses before the free limit does, for everyone."""
    now, asking = time.monotonic(), visitor()
    with _guard:
        while _spent and _spent[0][0] <= now - DAY:
            _spent.popleft()
        checks: list[tuple[tuple[float, int], str | None]] = [
            *((limit, None) for limit in WEATHER_LIMITS),
            *((limit, asking) for limit in WEATHER_SHARE),
        ]
        refusals: list[tuple[int, bool]] = []  # (seconds to wait, whether it's everyone's limit)
        for (window, most), only in checks:
            used = [
                (when, count)
                for when, who, count in _spent
                if when > now - window and only in (None, who)
            ]
            too_many = sum(count for _, count in used) + places - most
            if too_many > 0:
                # Wait until enough of the oldest lookups have left the window.
                freed = accumulate(count for _, count in used)
                last = next((i for i, total in enumerate(freed) if total >= too_many), -1)
                wait = math.floor(used[last][0] + window - now) + 1 if used else 60
                refusals.append((wait, only is None))
        if refusals:
            wait, everyones = max(refusals)
            raise PlannerError(
                "rate_limited",
                "The free weather limit is used up for the moment."
                if everyones
                else "You've looked up a lot of weather. Try again later, "
                "or use the simulated storm, which has no limit.",
                status=503 if everyones else 429,
                retry_after=wait,
            )
        _spent.append((now, asking, places))


def _tomtom_room() -> bool:
    while _tomtom and _tomtom[0][0] <= time.monotonic() - DAY:
        _tomtom.popleft()
    mine = sum(who == visitor() for _, who in _tomtom)
    return len(_tomtom) < TOMTOM_A_DAY and mine < TOMTOM_SHARE


def tomtom_room() -> bool:
    """Whether this visitor may still use TomTom today."""
    with _guard:
        return _tomtom_room()


def spend_tomtom() -> None:
    """Count one TomTom call. A refusal sends the trip to the next routing engine."""
    with _guard:
        if not _tomtom_room():
            raise PlannerError("rate_limited", "TomTom's daily limit is used up.", 503)
        _tomtom.append((time.monotonic(), visitor()))
