# Technical requirements

How the software is built and run. [ARCHITECTURE.md](../ARCHITECTURE.md) has the code map,
[SPEC.md](SPEC.md) the rules, [SRS.md](SRS.md) the testable requirements.

## Stack

Backend versions are the ones locked in `backend/uv.lock`. Frontend versions are the ranges in
`frontend/package.json`, with exact ones in `package-lock.json`.

| Part | Uses |
|---|---|
| Backend | Python 3.13, Django 6.1.4, Django REST Framework 3.18.3, httpx 0.29.0, tzfpy 2.2.0, gunicorn 27.0.1 |
| Backend checks | pytest 9.2.0, pytest-django 4.14.0, ruff 0.17.8, mypy 2.5.0 |
| Frontend | React 19.3, Material UI 9.6, MapLibre GL 6.23, TanStack Query 5.108 |
| Frontend checks | TypeScript 7.1, Vite 8.4, Vitest 5.1, oxlint 1.98 |
| Storage | None. An in-memory cache in each server process |

## API

Read-only, `GET`, JSON, under `/api`.

| Path | Parameters | Returns |
|---|---|---|
| `health` | none | `status` |
| `geocode` | `q`, searched from 3 characters | `places`: up to 6, each with `label`, `lat`, `lon`, `timezone` |
| `plan` | trip, below | Routes, checkpoints and recommendation |
| `heatmap` | trip, below | Grid and hourly values |

| Trip parameter | Rule |
|---|---|
| `origin`, `destination` | `lat,lon` inside a box around the lower 48 states, at least a mile apart |
| `depart` | ISO local time at the origin, or with an offset. From an hour ago to 10 days ahead |
| `load_lb` | 0 to 60000 |
| `interval_mi` | 10, 25 or 50. Default 25 |
| `rest`, `simulate` | true or false. Default false |
| `storm_from` | Optional ISO time. Keeps the simulated storm where an earlier departure put it |

**`plan`** returns `routes`, `recommendation`, `departures`, `gross_lb`, `origin_timezone`,
`simulated`, `routing_provider` and `notices`.

- A route has `id`, `rank`, `roads`, `geometry` (`[lon, lat]`), `miles` (running distance at each
  point), `track` (`[seconds, mile]`, flat during rest), `checkpoints`, and a summary:
  `distance_mi`, `elapsed_s`, `average_risk`, `miles_by_risk`.
- A checkpoint has `mile`, `from_mi`, `to_mi`, `lat`, `lon`, `eta`, `timezone`, `wind_mph`,
  `gust_mph`, `rain_in_hr`, `snow_in_hr`, `risk`, `reason`, `load_rule`.
- `recommendation` has `route_id`, `depart_ok`, `headline`, `reason`.
- A departure has `hours_later`, `depart`, `route_id`, `depart_ok` and the same summary.

**`heatmap`** returns `grid` (`south`, `west`, `step_lat`, `step_lon`, `rows`, `columns`, `cells`),
`scales` (the tier edges for wind, rain and snow) and `layers` (`risk`, `wind`, `rain`, `snow`, each 49
hourly lists in the order of `cells`).

Errors share one shape. [ERROR-HANDLING.md](../ERROR-HANDLING.md) lists the codes.

## Upstream services

| Service | Used for | Key | Limit that matters | Cached |
|---|---|---|---|---|
| TomTom | Routes, first choice | Yes, optional | 20,000 route requests a month on the free plan. Each server process stops at 640 a day | 1 hour, by quarter hour of departure |
| Valhalla (FOSSGIS) | Truck routes | No | 1,500 km between the ends. Calls are spaced 1 second apart | 1 hour |
| OSRM (public demo) | Longer trips, car profile | No | Calls are spaced 1 second apart | 1 hour |
| Open-Meteo | Forecasts | Optional | Each location counts as a call: 600 a minute, 5,000 an hour, 10,000 a day | 30 minutes |
| Photon | Place search | No | It asks for fair use. Each server process stops at 300 calls a minute | 1 day, or 10 minutes when nothing was found |
| Open-Meteo place search | Backup for Photon: towns only, GeoNames data | No | Counted in the forecast limits above, one call each | 5 minutes, or not at all when nothing was found |
| OpenFreeMap | Map tiles, fetched by the browser | No | None stated here | By the browser |

A result with fewer than three routes is only cached for 2 minutes, in case a provider was busy. So is
one that stands in for a provider that failed or was cut short.
Calls to a provider are spaced within one server process, not across several.

## Performance

| Budget | Measured |
|---|---|
| Slider near 60 frames a second | 60 fps playing and dragging on a 60 Hz screen. With the CPU slowed 6x on a 120 Hz screen: 82 fps playing, 120 fps dragging |
| A frame never takes long enough to notice | Worst frame 16.8 ms, or 24.2 ms with the CPU slowed 6x |
| At most 300 weather points for checkpoints and 180 for the heatmap | Enforced in code |
| Heatmap in one response | About 125 to 156 KB before compression on the test trips |

Frame rates are from the production build at 1440 x 900 on an Apple M5 Pro. They were taken before the
heatmap's color step was last changed. Plan time depends on the upstream services: local runs took 0.2
to 6 seconds, and 10 seconds once on a cold New York to Los Angeles trip at 10 mile spacing. On the live site that
trip took 23.5 seconds cold, and 13.4 seconds for another departure.

The JavaScript is about 1.6 MB, or 465 KB gzipped. The map is a separate file of 273 KB gzipped, so
the form shows without waiting for it.

## Deployment

- **Vercel:** one project, two services in `vercel.json`. `/api/*` goes to Django, the rest to the
  built frontend.
- **Docker:** `docker compose up --build` runs gunicorn and nginx on port 8080. The API uses one
  process with 16 threads, because its cache and rate limits live in memory.
- **Checks:** `make check` runs lint, types, tests and build. `.github/workflows/check.yml` runs the same.

## Configuration

Every variable is optional, set in the API's environment, and listed in `backend/.env.example`.

| Name | Default |
|---|---|
| `TOMTOM_API_KEY` | Empty, so TomTom is skipped |
| `OPEN_METEO_API_KEY` | Empty, so the free host is used |
| `DJANGO_SECRET_KEY` | Random at startup. Nothing is signed with it |
| `DJANGO_ALLOWED_HOSTS` | `localhost`, `127.0.0.1` and `.vercel.app` |
| `DJANGO_DEBUG` | Off unless `1` |
| `NUM_PROXIES` | `0`, so `X-Forwarded-For` is ignored. Docker Compose sets `1` |

## Observability

Logs go to standard output. A failed upstream call logs the service name, the status or error type and
the attempt number, never the URL, which can hold a key. Unexpected errors log a stack trace.
`/api/health` shows the process is up. It doesn't check upstream services. There are no metrics,
tracing or alerts.

## Failure behaviour and security

- Each outside call has a 15 second timeout (5 to connect) and one retry for a network or 5xx error.
  A whole trip gets 40 seconds, and a place search 8.
- Routing falls through to the next provider, and place search from Photon to Open-Meteo. Weather has no second source, so its failure is shown.
- If the heatmap fails, the routes and the recommendation still work.
- Rate limits, headers and input checks are in [SECURITY.md](../SECURITY.md).
