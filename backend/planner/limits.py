"""Keeps one visitor, or one slow upstream, from using up what everyone shares.

Counts live in this process's memory. Several server instances each keep their own.
"""

import math
import threading
import time
from collections import Counter, deque
from collections.abc import Callable, Iterator
from concurrent.futures import Future
from contextlib import AbstractContextManager, contextmanager
from contextvars import ContextVar
from itertools import accumulate

from .errors import PlannerError

# The server has 16 threads, so two are always left for health checks.
TRIPS_AT_ONCE = 8
TRIPS_PER_VISITOR = 3  # one on screen, and a couple the visitor has already moved on from
TRIP_SECONDS = 40.0
SEARCHES_AT_ONCE = 6
SEARCHES_PER_VISITOR = 3  # someone typing leaves unfinished searches behind
SEARCH_SECONDS = 8.0

HOUR, DAY = 3600.0, 86400.0
# Open-Meteo's free plan allows 600 places a minute, 5,000 an hour and 10,000 a day.
WEATHER_LIMITS = ((60.0, 580), (HOUR, 4_900), (DAY, 9_800))
WEATHER_SHARE = ((60.0, 480), (HOUR, 3_000), (DAY, 6_000))  # the most one visitor can use
TOMTOM_A_DAY = 640  # its free plan allows 20,000 route requests a month
TOMTOM_SHARE = 200  # the most one visitor can use, about 60 new trips
OVER_SHARE = "over_share"  # our own refusal, unlike a "rate_limited" from TomTom itself
SEARCHES_A_MINUTE = 300  # calls to Photon, a free service that asks for fair use

_guard = threading.Lock()
_trips: Counter[str] = Counter()  # running now, by visitor
_searches: Counter[str] = Counter()
_shared: dict[str, Future] = {}
_spent: deque[tuple[float, str, int]] = deque()  # (when, visitor, places)
_tomtom: deque[tuple[float, str]] = deque()  # (when, visitor)
_photon: deque[float] = deque()
_visitor: ContextVar[str] = ContextVar("visitor", default="")
_deadline: ContextVar[float] = ContextVar("deadline", default=math.inf)


def reset() -> None:
    """Forget every count. For tests."""
    for counts in (_trips, _searches, _spent, _tomtom, _photon):
        counts.clear()


def _busy(wait: int = 5) -> PlannerError:
    message = f"The planner is busy. Try again in {'a few' if wait <= 5 else wait} seconds."
    return PlannerError("busy", message, 503, retry_after=wait)


def trip_slot(visitor: str) -> AbstractContextManager[None]:
    """Room to work out one trip, with a time limit. Refuses at once when there's no room."""
    return _slot(_trips, visitor, TRIPS_AT_ONCE, TRIPS_PER_VISITOR, TRIP_SECONDS)


def search_slot(visitor: str) -> AbstractContextManager[None]:
    """The same for one place search."""
    return _slot(_searches, visitor, SEARCHES_AT_ONCE, SEARCHES_PER_VISITOR, SEARCH_SECONDS)


@contextmanager
def _slot(
    running: Counter[str], visitor: str, at_once: int, each: int, seconds: float
) -> Iterator[None]:
    with _guard:
        if running.total() >= at_once or running[visitor] >= each:
            raise _busy()
        running[visitor] += 1
    who = _visitor.set(visitor)
    until = _deadline.set(time.monotonic() + seconds)
    try:
        yield
    finally:
        _deadline.reset(until)
        _visitor.reset(who)
        with _guard:
            running[visitor] -= 1
            if not running[visitor]:
                del running[visitor]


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
    """Seconds this request may still take."""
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
        _finish(key).set_exception(error)
        raise
    _finish(key).set_result(result)
    return result


def _finish(key: str) -> Future:
    """Make room for new work first, so that a waiter that asks again isn't given the old answer."""
    with _guard:
        return _shared.pop(key)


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
            raise PlannerError(OVER_SHARE, "TomTom's daily limit is used up.", 503)
        _tomtom.append((time.monotonic(), visitor()))


def spend_search() -> None:
    """Count one call to Photon, for everyone together."""
    with _guard:
        now = time.monotonic()
        while _photon and _photon[0] <= now - 60:
            _photon.popleft()
        if len(_photon) >= SEARCHES_A_MINUTE:
            raise _busy(math.floor(_photon[0] + 60 - now) + 1)
        _photon.append(now)
