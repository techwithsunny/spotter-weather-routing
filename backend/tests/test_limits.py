import gzip
import threading
from concurrent.futures import ThreadPoolExecutor
from functools import partial

import httpx
import pytest

from planner import http, limits
from planner.errors import PlannerError
from planner.limits import once, spend_tomtom, spend_weather, trip_slot

REAL_SEND = http._send  # before the tests' guard replaces it


@pytest.fixture
def clock(monkeypatch):
    now = [1000.0]
    monkeypatch.setattr(limits.time, "monotonic", lambda: now[0])
    return now


def refused(work, *args):
    with pytest.raises(PlannerError) as caught:
        work(*args)
    return caught.value


def test_one_visitor_cannot_take_every_slot():
    with trip_slot("a"), trip_slot("a"), trip_slot("a"):
        assert refused(trip_slot("a").__enter__).code == "busy"
        with trip_slot("b"):
            pass
    with trip_slot("a"):  # given back
        pass


def test_a_trip_stops_calling_out_when_its_time_is_up(clock):
    with trip_slot("a"):
        clock[0] += limits.TRIP_SECONDS
        # The test's network would raise AssertionError if anything were called.
        assert refused(http.fetch_json, "Any", "GET", "https://example.com").code == "upstream"


def test_the_shared_weather_limit_frees_up_after_a_minute(clock):
    spend_weather(500)
    clock[0] += 20
    error = refused(spend_weather, 100)
    assert (error.code, error.status, error.retry_after) == ("rate_limited", 503, 41)
    clock[0] += 41
    spend_weather(100)


def test_the_wait_is_long_enough_for_the_whole_lookup(clock):
    spend_weather(100)
    clock[0] += 10
    spend_weather(450)
    clock[0] += 10
    clock[0] += refused(spend_weather, 200).retry_after
    spend_weather(200)


def test_the_wait_covers_every_limit_that_is_used_up(clock):
    for visitor in "abcdefghij":
        with trip_slot(visitor):
            spend_weather(480)
        clock[0] += 61
    spend_weather(90)  # now both the minute and the hour are nearly full
    assert refused(spend_weather, 500).retry_after > 2000


def test_tomtom_calls_stop_before_the_free_plan_does(clock):
    # The counts may never add up to more than the plan's 20,000 in a 31-day month.
    assert limits.TOMTOM_A_DAY * 31 <= 20_000
    for visitor in "abcd":
        with trip_slot(visitor):
            for _ in range(160):
                spend_tomtom()
    assert refused(spend_tomtom).code == "rate_limited"
    clock[0] += limits.DAY
    spend_tomtom()


def test_one_visitor_cannot_use_every_tomtom_call(clock):
    with trip_slot("a"):
        for _ in range(limits.TOMTOM_SHARE):
            spend_tomtom()
        assert refused(spend_tomtom).code == "rate_limited"
    with trip_slot("b"):
        spend_tomtom()


def test_nothing_is_counted_when_no_request_is_sent(clock):
    with trip_slot("a"):
        clock[0] += limits.TRIP_SECONDS
        refused(partial(http.fetch_json, before=lambda: spend_weather(5)), "Any", "GET", "")
    assert not limits._spent


def test_a_slow_trickle_is_given_up_on(clock, monkeypatch):
    def trickle(request):
        def body():
            while True:
                clock[0] += 5
                yield b" "

        return httpx.Response(200, content=body())

    monkeypatch.setattr(http, "client", httpx.Client(transport=httpx.MockTransport(trickle)))
    monkeypatch.setattr(http, "_send", REAL_SEND)
    with trip_slot("a"):
        assert refused(http.fetch_json, "Any", "GET", "https://example.com").code == "upstream"
    assert clock[0] < 1000 + limits.TRIP_SECONDS + 10


def test_a_real_answer_is_read_whole(monkeypatch):
    def reply(request):
        body = gzip.compress(b'{"a": 1}')
        return httpx.Response(
            200, headers={"Content-Encoding": "gzip", "X-Note": "é".encode()}, content=body
        )

    monkeypatch.setattr(http, "client", httpx.Client(transport=httpx.MockTransport(reply)))
    monkeypatch.setattr(http, "_send", REAL_SEND)
    assert http.fetch_json("Any", "GET", "https://example.com") == {"a": 1}


def test_one_visitor_gets_a_share_of_the_weather_limit(clock):
    for _ in range(6):
        with trip_slot("greedy"):
            spend_weather(500)
        clock[0] += 61
    with trip_slot("greedy"):
        assert refused(spend_weather, 100).status == 429
    with trip_slot("someone else"):
        spend_weather(500)


@pytest.mark.parametrize("fails", [False, True])
def test_identical_work_at_the_same_time_runs_once(fails):
    runs, finish = [], threading.Event()

    def work():
        runs.append(1)
        finish.wait(5)
        if fails:
            raise PlannerError("upstream", "No.")
        return "answer"

    def ask():
        try:
            return once("same", work)
        except PlannerError as error:
            return error.code

    with ThreadPoolExecutor(5) as pool:
        first = pool.submit(ask)
        while not runs:
            pass
        others = [pool.submit(ask) for _ in range(4)]
        while pool._work_queue.qsize():
            pass
        finish.wait(0.05)  # lets the last one get from the queue to the waiting line
        finish.set()
        answers = [job.result() for job in (first, *others)]
    assert (answers, len(runs)) == ([("upstream" if fails else "answer")] * 5, 1)
    assert once("same", lambda: "fresh") == "fresh"  # neither answer is kept
