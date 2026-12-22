import pytest
from django.core.cache import cache

from planner import http


@pytest.fixture(autouse=True)
def no_network(monkeypatch):
    """Tests never touch the network. A test that needs an answer installs its own."""
    cache.clear()

    def refuse(method, url, **kwargs):
        raise AssertionError(f"Unexpected network call to {url}")

    monkeypatch.setattr(http.client, "request", refuse)
    monkeypatch.setattr(http.time, "sleep", lambda seconds: None)
