FROM python:3.13-slim
COPY --from=ghcr.io/astral-sh/uv:0.9 /uv /bin/uv
WORKDIR /app
COPY pyproject.toml uv.lock ./
RUN uv sync --locked --no-dev
COPY config ./config
COPY planner ./planner
USER nobody
EXPOSE 8000
# One process, because the cache and the rate limits live in memory. Threads handle the waiting.
CMD [".venv/bin/gunicorn", "config.wsgi", "--bind=0.0.0.0:8000", "--workers=1", "--threads=16", "--timeout=60"]
