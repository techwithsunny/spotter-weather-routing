# Architecture

Two halves in one repo: a stateless Django API and a React app. There's no database, login or
saved state, so any request can be answered by any server.

## One trip, start to finish

1. The browser calls `/api/plan` with the trip.
2. `routing/` asks the first provider that can serve the trip for alternatives. It drops
   near-duplicates and, if fewer than three are left, asks for routes through a point to one side.
3. `checkpoints.py` places a stop every N miles and reads its ETA from the router's own times.
4. `weather.py` collects the places from all three routes, removes duplicates, and fetches them in
   one or two batched requests.
5. `risk.py` gives each checkpoint a level and a reason. `recommend.py` ranks the routes.
6. The browser draws the routes, then calls `/api/heatmap` with the same trip. The API already has
   the routes cached, so that call only needs the grid's weather.
7. From then on the slider works without the network.

## Code map

`backend/planner/`

| File | Job | I/O |
|---|---|---|
| `risk.py` | Thresholds, load rules, reasons. The only place they exist. | no |
| `checkpoints.py` | Stops, ETAs, rest breaks | no |
| `recommend.py` | Ranking and its explanation | no |
| `geo.py` | Distances, line decoding, simplifying a line without losing its timing | no |
| `heatmap.py` | The grid around the routes, and its 49 hourly frames | no |
| `weather.py` | Open-Meteo requests, units, cache | yes |
| `routing/` | One file per provider, plus the search for distinct routes | yes |
| `geocoding.py` | Place search, with a backup, and time zones | yes |
| `http.py` | The one function that calls other services: timeout, retry, error mapping | yes |
| `simulation.py` | The labelled demo storm | no |
| `service.py` | Joins the steps above | |
| `limits.py` | Slots, time limits, the weather, TomTom and place search budgets, one lookup for identical requests | no |
| `throttles.py`, `permissions.py` | Requests per visitor, and refusing other websites | no |
| `serializers.py`, `views.py` | Input checks and error format | |

`frontend/src/`

| File | Job |
|---|---|
| `App.tsx` | Trip state, and the two layouts: a panel beside the map, or a phone's sheet over it |
| `api.ts` | Typed calls to the API |
| `tripUrl.ts` | The trip as a link, and back. Checks every part, because anyone can write a link |
| `hourStore.ts` | The slider's hour, outside React state |
| `map/heatRenderer.ts` | Draws one moment of the heatmap on a canvas |
| `map/RouteMap.tsx`, `map/layers.ts` | MapLibre setup, lines, checkpoints, truck |
| `map/geometry.ts` | Where the truck is at an hour, and which stop it's passing |
| `components/Sheet.tsx`, `sheetMotion.ts` | The phone's draggable panel, and its spring |
| `components/Results.tsx` | The three tabs, in a phone's version and a wide one |
| `components/DriveProfile.tsx` | The weather along the road, as a chart you slide along |
| `components/` | The form, the answer, route cards, table and timeline |

## Rules that hold

- A risk level is only ever decided in `risk.py`.
- The pure files never import the ones that do I/O.
- A route on the map always came from a routing engine.
- Missing weather is "unknown". It's never treated as low.
- API keys stay on the server.

## Adding a routing provider

Write a module in `routing/` with a `fetch` function that returns `Route` objects, and add it to the
provider list in `routing/__init__.py`. Nothing else changes.
