.PHONY: setup dev api web check check-api check-web

setup:
	cd backend && uv sync --locked
	cd frontend && npm ci

# Both servers. Ctrl+C stops them.
dev:
	$(MAKE) -j2 api web

api:
	cd backend && DJANGO_DEBUG=1 uv run python manage.py runserver 8000

web:
	cd frontend && npm run dev

check:
	$(MAKE) -j2 check-api check-web

check-api:
	cd backend && uv run ruff check . && uv run ruff format --check . && uv run mypy && uv run pytest -q

check-web:
	cd frontend && npm run lint && npm test && npm run build
