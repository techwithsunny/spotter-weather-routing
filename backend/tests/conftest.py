import pytest
from django.core.cache import caches

from planner import http, limits


@pytest.fixture(autouse=True)
def no_network(monkeypatch):
    """Tests never touch the network. A test that needs an answer installs its own."""
    for name in caches:
        caches[name].clear()
    limits.reset()

    def refuse(method, url, **kwargs):
        raise AssertionError(f"Unexpected network call to {url}")

    monkeypatch.setattr(http, "_send", refuse)
    monkeypatch.setattr(http.time, "sleep", lambda seconds: None)
