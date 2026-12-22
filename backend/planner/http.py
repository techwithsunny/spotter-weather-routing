"""One shared HTTP client for every upstream API."""

import logging
import time
from typing import Any

import httpx

from .errors import PlannerError

log = logging.getLogger(__name__)
client = httpx.Client(
    timeout=httpx.Timeout(25.0, connect=6.0),
    headers={"User-Agent": "weather-aware-truck-routing-demo"},
)


def fetch_json(name: str, method: str, url: str, **kwargs: Any) -> Any:
    """Call an upstream API, retry one transient failure, and turn the rest into PlannerError.

    Logs carry the service name and status, never the URL, which can hold an API key.
    """
    for attempt in range(2):
        try:
            response = client.request(method, url, **kwargs)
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
