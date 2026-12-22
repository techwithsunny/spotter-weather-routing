# spotter-weather-routing

Take-home for Spotter (Remote Full-Stack Engineer, React + Django): a web app that helps a truck
driver pick the safest of three routes from weather, load weight and travel time.

Graded: 40% routes, weather, risk and recommendation logic. 40% UI, map and heatmap smoothness.
15% code quality. 5% docs and a 5-10 minute Loom. The brief ends with "Prioritize correctness and
clarity over extra features", so every addition has to earn its place. Sunny has to defend this
code in an interview: keep each part small enough to explain.

The brief is a PDF Sunny holds. Don't commit it.

## Read first

- `docs/SPEC.md`: every decision and its reason. Change it when a decision changes.
- `README.md`: what the graders read. Back every claim with a test or a run.
- `ARCHITECTURE.md`, `SECURITY.md`, `ERROR-HANDLING.md`, `DATABASE.md`, `PHASES.md`

## Stack

- `backend/`: Python 3.13, Django 6 + DRF, uv. No database.
- `frontend/`: React 19, TypeScript, Vite, Material UI, MapLibre GL.
- Hosting: one Vercel project with two services (`vercel.json`).

Ask Sunny before adding any other dependency.

## Commands

- `make setup`, `make dev` (API on 8000, web on 5173)
- `make check`: lint, types, tests and build for both halves. Run before every commit.

## Rules for this project

- The risk rules live only in `backend/planner/risk.py`. The frontend never re-derives a tier.
- Tests never touch the network.
- Missing weather is "unknown", never "low". A route is never invented.
- Free upstream APIs are shared: keep requests batched, cached and capped.
