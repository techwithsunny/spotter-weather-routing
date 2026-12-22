"""One shared HTTP client for every upstream API."""

import logging
import time
from collections.abc import Callable
from typing import Any

import httpx

from .errors import PlannerError
from .limits import time_left

log = logging.getLogger(__name__)
READ_SECONDS, CONNECT_SECONDS = 15.0, 5.0
MAX_BYTES = 40_000_000  # a coast-to-coast answer is about 2.5 MB
client = httpx.Client(
    headers={"User-Agent": "weather-aware-truck-routing-demo"},
)


def _send(method: str, url: str, **kwargs: Any) -> httpx.Response:
    """One request, given up on when the trip's time runs out, even if data still trickles in."""
    left = time_left()
    timeout = httpx.Timeout(min(READ_SECONDS, left), connect=min(CONNECT_SECONDS, left))
    with client.stream(method, url, timeout=timeout, **kwargs) as response:
        body = bytearray()
        for chunk in response.iter_bytes():
            body += chunk
            if time_left() < 0 or len(body) > MAX_BYTES:
                raise httpx.ReadTimeout("The answer is too slow or too big")
        # The body is already unpacked. Raw, because a header can hold more than ASCII.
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
            if response.status_code < 500:
                raise PlannerError("upstream_rejected", f"{name} couldn't answer this request.")
        if attempt == 0:
            time.sleep(1)
    raise PlannerError("upstream", f"{name} isn't responding. Try again in a minute.", status=503)


def _seconds_until_reset(response: httpx.Response) -> int:
    for header, now in (("Retry-After", 0.0), ("X-RateLimit-Reset", time.time())):
        try:
            return min(max(int(float(response.headers[header]) - now) + 1, 1), 3600)
        except (KeyError, ValueError):
            continue
    return 60
