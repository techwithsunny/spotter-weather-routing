"""Settings come from environment variables. There is no database, session or login."""

import os
import secrets
from pathlib import Path

BASE_DIR = Path(__file__).resolve().parent.parent


def _list(name: str, default: str) -> list[str]:
    return [item.strip() for item in os.environ.get(name, default).split(",") if item.strip()]


DEBUG = os.environ.get("DJANGO_DEBUG") == "1"
# Nothing is signed (no sessions, no CSRF tokens), so a key made at startup is enough.
SECRET_KEY = os.environ.get("DJANGO_SECRET_KEY") or secrets.token_urlsafe(50)
ALLOWED_HOSTS = _list("DJANGO_ALLOWED_HOSTS", "localhost,127.0.0.1,.vercel.app")

TOMTOM_API_KEY = os.environ.get("TOMTOM_API_KEY", "")
OPEN_METEO_API_KEY = os.environ.get("OPEN_METEO_API_KEY", "")

INSTALLED_APPS = ["rest_framework", "planner"]
MIDDLEWARE = [
    "django.middleware.security.SecurityMiddleware",
    "django.middleware.clickjacking.XFrameOptionsMiddleware",
    "django.middleware.csp.ContentSecurityPolicyMiddleware",
    "django.middleware.gzip.GZipMiddleware",
    "django.middleware.common.CommonMiddleware",
]
# The API only sends JSON, so a browser that opens it as a page may load nothing.
SECURE_CSP = {"default-src": ["'none'"], "frame-ancestors": ["'none'"]}
ROOT_URLCONF = "config.urls"
WSGI_APPLICATION = "config.wsgi.application"
APPEND_SLASH = False
USE_TZ = True
TIME_ZONE = "UTC"
DATABASES: dict = {}

CACHES = {
    "default": {
        "BACKEND": "django.core.cache.backends.locmem.LocMemCache",
        "OPTIONS": {"MAX_ENTRIES": 6000},
    },
    # On their own, so that a run of place searches can't push out the forecasts.
    "places": {
        "BACKEND": "django.core.cache.backends.locmem.LocMemCache",
        "LOCATION": "places",
        "OPTIONS": {"MAX_ENTRIES": 2000},
    },
    # On their own because each entry is about 170 KB, where a forecast is 5 KB.
    "routes": {
        "BACKEND": "django.core.cache.backends.locmem.LocMemCache",
        "LOCATION": "routes",
        "OPTIONS": {"MAX_ENTRIES": 300},
    },
}

REST_FRAMEWORK = {
    "DEFAULT_RENDERER_CLASSES": ["rest_framework.renderers.JSONRenderer"],
    "DEFAULT_PARSER_CLASSES": ["rest_framework.parsers.JSONParser"],
    "DEFAULT_AUTHENTICATION_CLASSES": [],
    "DEFAULT_PERMISSION_CLASSES": ["planner.permissions.NotFromAnotherSite"],
    "UNAUTHENTICATED_USER": None,
    "EXCEPTION_HANDLER": "planner.views.exception_handler",
    # One visitor shouldn't use up the free upstream limits everyone shares.
    # 0 reads the visitor from REMOTE_ADDR and ignores X-Forwarded-For. On Vercel a visitor can
    # replace that header by sending "X_Forwarded_For". Docker sets 1, as its nginx fills it in.
    "NUM_PROXIES": int(os.environ.get("NUM_PROXIES") or 0),
    "DEFAULT_THROTTLE_CLASSES": ["planner.throttles.VisitorThrottle"],
    "DEFAULT_THROTTLE_RATES": {"anon": "120/min", "trip": "24/min"},
}

LOGGING = {
    "version": 1,
    "disable_existing_loggers": False,
    "handlers": {"console": {"class": "logging.StreamHandler"}},
    "root": {"handlers": ["console"], "level": "INFO"},
    # httpx logs full URLs at INFO, and TomTom's key travels in the URL.
    "loggers": {"httpx": {"level": "WARNING"}, "httpcore": {"level": "WARNING"}},
}
