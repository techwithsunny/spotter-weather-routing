import gzip
import socket
import threading
import time
import tracemalloc
from concurrent.futures import Future, ThreadPoolExecutor
from contextlib import suppress
from functools import partial

import httpx
import pytest

from planner import http, limits
from planner.errors import PlannerError
from planner.limits import (
    once,
    search_slot,
    spend_search,
    spend_tomtom,
    spend_weather,
    trip_slot,
)
from tests.helpers import wait_until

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
    with trip_slot("someone else"):
        spend_weather(480)
    spend_weather(20)
    clock[0] += 20
    error = refused(spend_weather, 100)
    assert (error.code, error.status, error.retry_after) == ("rate_limited", 503, 41)
    clock[0] += 41
    spend_weather(100)


def test_the_wait_is_long_enough_for_the_whole_lookup(clock):
    spend_weather(100)
    clock[0] += 10
    spend_weather(350)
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
        halves = iter([body[:9], body[9:]])
        return httpx.Response(
            200, headers={"Content-Encoding": "gzip", "X-Note": "é".encode()}, content=halves
        )

    monkeypatch.setattr(http, "client", httpx.Client(transport=httpx.MockTransport(reply)))
    monkeypatch.setattr(http, "_send", REAL_SEND)
    assert http.fetch_json("Any", "GET", "https://example.com") == {"a": 1}


def test_a_refusal_with_an_unreadable_body_is_still_a_refusal(monkeypatch):
    def reply(request):
        headers = {"Content-Encoding": "gzip", "Retry-After": "90"}
        return httpx.Response(429, headers=headers, content=iter([b"slow down"]))

    monkeypatch.setattr(http, "client", httpx.Client(transport=httpx.MockTransport(reply)))
    monkeypatch.setattr(http, "_send", REAL_SEND)
    error = refused(http.fetch_json, "Any", "GET", "https://example.com")
    assert (error.code, error.retry_after) == ("rate_limited", 91)


def test_the_pause_before_a_retry_ends_in_time_for_it(monkeypatch):
    pauses = []
    monkeypatch.setattr(http, "_send", lambda *_, **__: httpx.Response(500))
    monkeypatch.setattr(http, "time_left", lambda: 1.25)
    monkeypatch.setattr(http.time, "sleep", pauses.append)
    assert refused(http.fetch_json, "Any", "GET", "https://example.com").code == "upstream"
    assert pauses == [0.25]


@pytest.mark.parametrize("encoding, layers", [("identity", 0), ("gzip", 1), ("gzip, gzip", 2)])
def test_a_huge_answer_is_refused_before_it_fills_the_memory(monkeypatch, encoding, layers):
    body = b" " * (http.MAX_BYTES * 5)
    for _ in range(layers):
        body = gzip.compress(body, 1)

    def reply(request):
        parts = (body[i : i + 65_536] for i in range(0, len(body), 65_536))
        return httpx.Response(200, headers={"Content-Encoding": encoding}, content=parts)

    monkeypatch.setattr(http, "client", httpx.Client(transport=httpx.MockTransport(reply)))
    monkeypatch.setattr(http, "_send", REAL_SEND)
    tracemalloc.start()
    try:
        assert refused(http.fetch_json, "Any", "GET", "https://example.com").code == "upstream"
        assert tracemalloc.get_traced_memory()[1] < http.MAX_BYTES * 3
    finally:
        tracemalloc.stop()


CHUNKED = b"HTTP/1.1 200 OK\r\nTransfer-Encoding: chunked\r\n"


@pytest.mark.parametrize(
    "start",
    [
        pytest.param(b"", id="silence"),
        pytest.param(b"HTTP/1.1 200 OK\r\nX-Pad: ", id="headers"),
        pytest.param(CHUNKED + b"\r\n1;", id="chunk size"),
        pytest.param(
            CHUNKED + b"Content-Encoding: gzip\r\n\r\nffff\r\n\x1f\x8b\x08\x08" + b"\0" * 6,
            id="gzip file name",
        ),
    ],
)
def test_no_part_of_an_answer_can_trickle_past_the_deadline(monkeypatch, start):
    """On a real socket, because the time limit sits in the network layer."""
    monkeypatch.setattr(http, "_send", REAL_SEND)
    monkeypatch.setattr(limits, "SEARCH_SECONDS", 1.2)  # a call isn't started with less than 1
    server = socket.create_server(("127.0.0.1", 0))

    connected = threading.Event()

    def trickle():
        connection, _ = server.accept()
        connected.set()
        with connection, suppress(OSError):
            connection.sendall(start)
            for _ in range(80):  # 4 seconds
                threading.Event().wait(0.05)  # the tests' sleep doesn't wait
                connection.sendall(b"a" if start else b"")

    threading.Thread(target=trickle, daemon=True).start()
    began = time.perf_counter()
    with server, search_slot("a"):
        url = f"http://127.0.0.1:{server.getsockname()[1]}"
        assert refused(http.fetch_json, "Any", "GET", url).code == "upstream"
    assert connected.is_set()
    assert time.perf_counter() - began < 2.5


@pytest.mark.parametrize("value", ["inf", "nan", "-inf", "1e999", "soon"])
def test_an_odd_wait_becomes_a_minute(value):
    assert http._seconds_until_reset(httpx.Response(429, headers={"Retry-After": value})) == 60


def test_place_searches_leave_threads_for_everyone_else():
    assert limits.TRIPS_AT_ONCE + limits.SEARCHES_AT_ONCE < 16  # the server's threads
    with search_slot("a"), search_slot("a"), search_slot("a"):
        assert refused(search_slot("a").__enter__).code == "busy"
        with trip_slot("a"), search_slot("b"), search_slot("b"), search_slot("b"):
            assert refused(search_slot("c").__enter__).code == "busy"


def test_calls_to_photon_have_a_limit_for_everyone_together(clock):
    for _ in range(limits.SEARCHES_A_MINUTE):
        spend_search()
    clock[0] += 20
    error = refused(spend_search)
    assert (error.code, error.retry_after) == ("busy", 41)
    clock[0] += 41
    spend_search()


def test_one_visitor_gets_a_share_of_the_weather_limit(clock):
    for _ in range(6):
        with trip_slot("greedy"):
            spend_weather(480)
            assert refused(spend_weather, 1).status == 429  # a minute isn't theirs alone either
        with trip_slot("someone else"):
            spend_weather(100)
        clock[0] += 61
    with trip_slot("greedy"):
        assert refused(spend_weather, 200).status == 429  # nor is the hour
    with trip_slot("someone else"):
        spend_weather(480)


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
        wait_until(lambda: runs)
        others = [pool.submit(ask) for _ in range(4)]
        wait_until(lambda: not pool._work_queue.qsize())
        finish.wait(0.05)  # lets the last one get from the queue to the waiting line
        finish.set()
        answers = [job.result() for job in (first, *others)]
    assert (answers, len(runs)) == ([("upstream" if fails else "answer")] * 5, 1)
    assert once("same", lambda: "fresh") == "fresh"  # neither answer is kept


def test_a_waiter_that_asks_again_gets_new_work(monkeypatch):
    waiting = threading.Event()

    class SlowToFinish(Future):
        def result(self, timeout=None):
            waiting.set()
            return super().result(timeout)

        def set_result(self, result):
            super().set_result(result)
            threading.Event().wait(0.2)  # tests skip time.sleep

    monkeypatch.setattr(limits, "Future", SlowToFinish)
    with ThreadPoolExecutor(2) as pool:
        first = pool.submit(once, "key", lambda: waiting.wait(5) and "old")
        wait_until(lambda: limits._shared)
        again = pool.submit(lambda: (once("key", lambda: "early"), once("key", lambda: "new")))
        assert (first.result(), again.result()) == ("old", ("old", "new"))
