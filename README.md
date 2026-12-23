# Haulcast: weather-aware truck routing

Enter a trip and a load. Haulcast finds three truck routes, works out when the truck reaches each
checkpoint, reads the forecast for that place at that time, and recommends a route.

**Live app: https://haulcast-six.vercel.app**

![Haulcast on a computer and at phone size, showing the simulated storm](docs/images/haulcast.jpg)

To see every risk level at once, open the app and pick "Simulated storm, heavy load". That weather is
made up and labelled as such. Everything else uses live forecasts.

## What it does

- Up to three routes with travel time, distance, average risk and miles at each risk level.
- The answer first: which route to take and why, over a map that fills the screen. On a phone it's a
  panel you drag up or fold away, with everything important in reach of a thumb.
- Checkpoints every 10, 25 or 50 miles, each with its ETA in local time, wind, rain, snow, risk level
  and the reason for it.
- A recommendation that names the rule that decided it, or "Don't depart at this time" when every
  route has no-travel conditions.
- A heatmap around the routes for risk, wind, rain or snow, with a 0 to 48 hour slider and a play
  button. The truck moves along the selected route with the slider.
- "Leave later" scores the same routes for departures up to 24 hours later.
- A chart of the wind, rain or snow along the road. Slide along it and the truck, the clock and the
  readings follow.
- The trip lives in the page's address, so refresh, Back and a copied link all bring it back.

## Run it

You need [uv](https://docs.astral.sh/uv/) and Node 24. No API key is needed.

```sh
make setup
make dev     # http://localhost:5173
make check   # lint, types, tests and build for both halves
```

Or with Docker: `docker compose up --build`, then http://localhost:8080.

Optional keys go in the environment of the API. `backend/.env.example` lists the names.

| Name | What it changes |
|---|---|
| `TOMTOM_API_KEY` | Routes come from TomTom first (truck mode, live traffic). The hosted app uses it. Checked on live trips from 440 to 3,350 miles. Where it finds fewer than three different roads, as from Chicago to Milwaukee, Valhalla's truck routes are used. |
| `OPEN_METEO_API_KEY` | Uses Open-Meteo's paid host and its higher limits. |

## How it works

```
Browser (React, Material UI, MapLibre)
   |  /api/plan, then /api/heatmap
Django REST API
   |-- routing/        TomTom, Valhalla or OSRM -> three distinct routes
   |-- checkpoints.py  a stop every N miles, with its ETA
   |-- weather.py      Open-Meteo, batched requests, cached
   |-- risk.py         the rules table and the load rules
   |-- recommend.py    ranks the routes and says why
   `-- heatmap.py      48 hours of values on a grid around the routes
```

`risk.py`, `checkpoints.py` and `recommend.py` are plain functions with no I/O, so the rules can be
read and tested on their own. The frontend never works out a risk level itself.
[ARCHITECTURE.md](ARCHITECTURE.md) has the longer version, [docs/SPEC.md](docs/SPEC.md) has every
decision, and [docs/decisions](docs/decisions) covers the three biggest.

## Risk rules

| | Low | Moderate | High | Severe | No travel |
|---|---|---|---|---|---|
| Wind, mph | under 25 | 25 to 35 | 35 to 45 | 45 to 55 | 55 or more |
| Rain, in/hr | under 0.10 | 0.10 to 0.25 | 0.25 to 0.50 | 0.50 to 1.00 | over 1.00 |
| Snow, in/hr | under 0.5 | 0.5 to 1.0 | 1.0 to 2.0 | 2.0 to 3.0 | over 3.0 |

A reading on a shared edge gets the worse level. Two load rules sit on top:

- Severe wind (45 to 55 mph) with more than 30,000 lb is no travel.
- High wind (35 to 45 mph) with more than 40,000 lb is severe.

A checkpoint takes its worst condition. Routes are then ranked by fewest no-travel miles, fewest
severe miles, fewest high miles, lowest average risk, and shortest time. When average risk differs
by a quarter of a level or less, it counts as level and time decides.

## The heatmap

MapLibre's built-in heatmap layer shows how dense points are, not what they measure, so the values
are drawn on a small canvas over the map. All 48 hours arrive in one response. Moving the slider
only repaints that canvas and moves the truck, and React re-renders the timeline and nothing else.

Measured on the production build in Chrome on an Apple M5 Pro, 4 seconds each, on a 60 Hz screen. A
new frame is due every 16.7 ms:

| | Playing | Dragging the slider |
|---|---|---|
| Computer, 1440 x 900 | 60 fps, worst frame 16.8 ms | 60 fps, worst frame 16.8 ms |
| Computer, 2x pixels, CPU slowed 6x | 60 fps, worst frame 16.8 ms | 60 fps, worst frame 16.8 ms |
| Phone size, 3x pixels, CPU slowed 4x | 60 fps, worst frame 16.8 ms | 60 fps, worst frame 16.8 ms |

The phone's panel moves at 60 fps too. With the CPU slowed 4x it drops one longer frame (167 ms) when
it opens or closes. These are phone sizes on a computer, not a real phone.

Chrome's Energy Saver holds every page to 30 fps on a low battery, so plug in before judging this.

## Assumptions

- "Load weight" is the cargo. Routing uses the gross weight: load plus 35,000 lb for the tractor and
  empty trailer. The load rules use the number you typed.
- Sustained wind drives the rules. Gusts are shown beside it, because the brief gives them no rule.
- No-travel miles rank above severe miles, although the brief's list starts at severe.
- The brief ranks average risk before time, and also asks to balance the two. So a gap in average risk
  of 0.25 or less, on the 0 to 4 scale, lets time decide. Los Angeles to Seattle shows why: on one
  forecast the lowest-risk route saved 0.09 and took about 5 hours longer. Severe and high miles always
  come before time. Set `LEVEL_RISK` in `recommend.py` to 0 for the brief's exact order.
- The last checkpoint is the destination. When what's left is under a quarter of the spacing, it joins
  the stretch before, so that one can be up to a quarter longer.
- ETAs are driving time only. A switch adds a simplified version of the US rest rules: 30 minutes
  after 8 hours of driving and 10 hours off after 11.
- Departure is local time where the trip starts. Each checkpoint shows its own local time.

## Limits

- Places are limited to the lower 48 states, and departures to the next 10 days.
- When Photon can't be reached, place search uses Open-Meteo for a while. That finds towns but not
  street addresses, and it needs a comma before the state, as in "Chicago, IL".
- Without a TomTom key, trips over 1,500 km (930 miles) are too long for the free truck router. They
  use a car profile with speeds capped at 65 mph, and the app says so. Bridge heights and weight
  limits aren't checked on those.
- Some trips don't have three sensible routes. The app shows what it found and says how many.
- The routing and weather services are free public ones with shared limits. Long trips at 10 mile
  spacing read weather on a coarser grid to stay inside them, and several in a row can hit the
  per-minute limit. The app then waits and tries again.
- The cache and the app's limits per visitor live in each server's memory, so they aren't shared
  between servers. On the live site a Vercel rule also limits trip requests per address.
  [SECURITY.md](SECURITY.md) lists what is protected and what isn't.
- A forecast point can miss a local gust or a mountain pass. This is a planning aid, not a safety
  system.

## Tests

`make check` runs 281 backend tests and 58 frontend tests, along with linting, type checks and the
production build. Tests never use the internet. Provider tests run on recorded answers from Valhalla,
OSRM and Open-Meteo.

The page was also checked by hand and by script in Chrome, Firefox, Safari's engine and Safari on an
iPhone simulator.

## Credits

Routes: [Valhalla](https://github.com/valhalla/valhalla) hosted by FOSSGIS, and
[OSRM](https://project-osrm.org). Weather: [Open-Meteo](https://open-meteo.com) (CC BY 4.0). Place
search: [Photon](https://photon.komoot.io), with
[Open-Meteo's place search](https://open-meteo.com/en/docs/geocoding-api) as the backup, data from
[GeoNames](https://www.geonames.org) (CC BY 4.0). Map: [OpenFreeMap](https://openfreemap.org), data
from OpenStreetMap contributors.

## Documents

| | |
|---|---|
| [SPEC](docs/SPEC.md) | Each decision and the reason for it |
| [PRD](docs/PRD.md), [SRS](docs/SRS.md), [TRD](docs/TRD.md) | What it's for, what it must do and which test proves it, and how it's built |
| [ARCHITECTURE](ARCHITECTURE.md), [decision records](docs/decisions) | Where things are, and why the big choices were made |
| [SECURITY](SECURITY.md), [ERROR-HANDLING](ERROR-HANDLING.md) | Protections with their limits, and every error |
| [ROADMAP](docs/ROADMAP.md), [PHASES](PHASES.md), [DATABASE](DATABASE.md) | What comes next, what's done, and why there's no database |

Built with Claude Code.
