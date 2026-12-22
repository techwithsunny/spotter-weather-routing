"""One shared HTTP client for every upstream API."""

import logging
import math
import ssl
import time
import zlib
from collections.abc import Callable
from typing import Any

import httpcore
import httpx

from .errors import PlannerError
from .limits import time_left

log = logging.getLogger(__name__)
READ_SECONDS, CONNECT_SECONDS = 15.0, 5.0
MAX_BYTES = 10_000_000  # a coast-to-coast answer is about 2.5 MB


def _within(timeout: float | None) -> float:
    """The wait for one network step, cut to the time the request has left."""
    left = time_left()
    if left <= 0:
        raise httpcore.ReadTimeout("Out of time")
    return min(math.inf if timeout is None else timeout, left)


class _TimedStream(httpcore.NetworkStream):
    """Ends every step when the request's own time is up. A plain timeout covers one read, so a
    trickle of headers would restart it for ever."""

    def __init__(self, stream: httpcore.NetworkStream) -> None:
        self._stream = stream

    def read(self, max_bytes: int, timeout: float | None = None) -> bytes:
        return self._stream.read(max_bytes, _within(timeout))

    def write(self, buffer: bytes, timeout: float | None = None) -> None:
        self._stream.write(buffer, _within(timeout))

    def close(self) -> None:
        self._stream.close()

    def start_tls(
        self,
        ssl_context: ssl.SSLContext,
        server_hostname: str | None = None,
        timeout: float | None = None,
    ) -> httpcore.NetworkStream:
        stream = self._stream.start_tls(ssl_context, server_hostname, _within(timeout))
        return _TimedStream(stream)

    def get_extra_info(self, info: str) -> Any:
        return self._stream.get_extra_info(info)


class _TimedBackend(httpcore.SyncBackend):
    def connect_tcp(
        self, host: str, port: int, timeout: float | None = None, *args: Any, **kwargs: Any
    ) -> httpcore.NetworkStream:
        return _TimedStream(super().connect_tcp(host, port, _within(timeout), *args, **kwargs))


def _transport() -> httpx.HTTPTransport:
    transport = httpx.HTTPTransport()
    # httpx has no public way to choose the network layer. A test fails if this stops working.
    transport._pool._network_backend = _TimedBackend()  # type: ignore[attr-defined]
    return transport


client = httpx.Client(
    headers={"User-Agent": "weather-aware-truck-routing-demo", "Accept-Encoding": "gzip"},
    timeout=httpx.Timeout(READ_SECONDS, connect=CONNECT_SECONDS),
    transport=_transport(),
)


def _send(method: str, url: str, **kwargs: Any) -> httpx.Response:
    """One request, given up on when its time runs out or the answer is too big."""
    with client.stream(method, url, **kwargs) as response:
        if not response.is_success:  # its body is never read
            return httpx.Response(response.status_code, headers=response.headers.raw)
        zipped = response.headers.get("Content-Encoding", "").strip().lower() == "gzip"
        unzip = zlib.decompressobj(zlib.MAX_WBITS | 16) if zipped else None
        body = bytearray()
        # Unpacked here, because httpx would unpack a whole chunk before its size can be checked.
        for chunk in response.iter_raw():
            if unzip:
                try:
                    chunk = unzip.decompress(chunk, MAX_BYTES + 1 - len(body))
                except zlib.error as error:
                    raise httpx.DecodingError(str(error)) from error
            body += chunk
            if time_left() < 0 or len(body) > MAX_BYTES:
                raise httpx.ReadTimeout("The answer is too slow or too big")
        # The body is unpacked by now. Raw, because a header can hold more than ASCII.
        headers = [(k, v) for k, v in response.headers.raw if k.lower() != b"content-encoding"]
        return httpx.Response(response.status_code, headers=headers, content=bytes(body))


def fetch_json(
    name: str, method: str, url: str, before: Callable[[], None] = lambda: None, **kwargs: Any
) -> Any:
    """Call an upstream API, retry one transient failure, and turn the rest into PlannerError.

    `before` runs ahead of every attempt, so that a retry is counted too. Logs carry the service
    name and status, never the URL, which can hold an API key.
    """
    for attempt in range(2):
        if time_left() < 1:
            break
        before()
        try:
            response = _send(method, url, **kwargs)
        except httpx.HTTPError as error:
            log.warning("%s: %s (attempt %d)", name, type(error).__name__, attempt + 1)
        else:
            if response.is_success:
                try:
                    return response.json()
                except ValueError as error:
                    log.warning("%s: body isn't JSON", name)
                    raise PlannerError("upstream", f"{name} sent an unreadable answer.") from error
            log.warning("%s: HTTP %d (attempt %d)", name, response.status_code, attempt + 1)
            if response.status_code == 429:
                raise PlannerError(
                    "rate_limited",
                    f"{name}'s free limit is used up for the moment.",
                    status=503,
                    retry_after=_seconds_until_reset(response),
                )
            if response.status_code < 500 and response.status_code != 408:  # 408 is a timeout
                raise PlannerError("upstream_rejected", f"{name} couldn't answer this request.")
        if attempt == 0:
            time.sleep(min(1.0, max(0.0, time_left() - 1)))
    raise PlannerError("upstream", f"{name} isn't responding. Try again in a minute.", status=503)


def _seconds_until_reset(response: httpx.Response) -> int:
    for header, now in (("Retry-After", 0.0), ("X-RateLimit-Reset", time.time())):
        try:
            return min(max(int(float(response.headers[header]) - now) + 1, 1), 3600)
        except (KeyError, ValueError, OverflowError):  # float() also reads "nan" and "inf"
            continue
    return 60
