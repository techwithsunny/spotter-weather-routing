FROM python:3.13-slim@sha256:608ead88b4be5e5f73e861b3fc7cc07076c9565a907051140a252e4d7be36534
COPY --from=ghcr.io/astral-sh/uv:0.9@sha256:538e0b39736e7feae937a65983e49d2ab75e1559d35041f9878b7b7e51de91e4 /uv /bin/uv
WORKDIR /app
COPY pyproject.toml uv.lock ./
RUN uv sync --locked --no-dev
COPY config ./config
COPY planner ./planner
USER nobody
EXPOSE 8000
# One process, because the cache and the rate limits live in memory. Threads handle the waiting.
CMD [".venv/bin/gunicorn", "config.wsgi", "--bind=0.0.0.0:8000", "--workers=1", "--threads=16", "--timeout=60", "--no-control-socket"]
