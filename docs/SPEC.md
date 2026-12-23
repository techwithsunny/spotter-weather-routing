# Spec

The brief is the source of truth. This file records how each line of it is met, and every choice
the brief leaves open.

## Risk (`planner/risk.py`, pure)

Tiers: low 0, moderate 1, high 2, severe 3, no_travel 4. `unknown` is separate and is never low.

The brief's ranges leave gaps (wind 34.5 mph) and shared edges (rain 0.25). They close like this:

| | Low | Moderate | High | Severe | No travel |
|---|---|---|---|---|---|
| Wind, mph | <25 | 25 to <35 | 35 to <45 | 45 to <55 | >=55 |
| Rain, in/hr | <0.10 | 0.10 to <0.25 | 0.25 to <0.50 | 0.50 to 1.00 | >1.00 |
| Snow, in/hr | <0.5 | 0.5 to <1.0 | 1.0 to <2.0 | 2.0 to 3.0 | >3.0 |

A shared edge goes to the worse tier. The top of severe stays severe, because the brief writes
no travel as ">1.00" and ">3.0".

- Load rules: wind 45 to <55 with load >30,000 lb is no travel. Wind 35 to <45 with load
  >40,000 lb is severe. Exactly 30,000 or 40,000 doesn't trigger them. They use the load the user
  typed, not the gross weight.
- A checkpoint takes its worst condition, and says why in words.
- Sustained 10 m wind drives the rules, because the brief says "wind" and gives gusts no rule.
  Gusts are shown next to it.
- Readings are rounded to the precision Open-Meteo reports (0.1 mph, 0.001 in) before they're
  judged, so the number on screen is the number the rule saw.
- If any of the three readings is missing, the checkpoint is unknown, unless a reading that is
  present is already no travel.

## ETAs

- The departure is the origin's local time. Everything is stored in UTC and shown in the local
  time of the place it describes.
- Times come from the router's own segment times, not an average speed.
- Optional "add required rest": US hours-of-service rules, simplified to a 30 minute break after
  8 h of driving and 10 h off after 11 h. Off by default, and the UI says ETAs are drive time only.

- Clock changes: a local time that doesn't exist (2:30 on the spring change) moves forward an hour,
  and one that happens twice means the first.

## Checkpoints

- Every 10, 25 or 50 miles, plus the origin and the destination. A last gap shorter than a quarter
  of the interval is merged, so the end of the route doesn't get two checkpoints side by side.
- Each checkpoint stands for the road halfway to each neighbour. Miles per tier add up to the route.

## Weather (Open-Meteo)

- Rain, showers and snowfall are totals for the hour *before* the timestamp, so an ETA of 14:20
  reads the 15:00 row. Rain is rain + showers. Wind is instant, so it's interpolated.
- Requests ask for mph and inch and check the units that come back.
- Open-Meteo counts each location as one call: 600 a minute, 10,000 a day. Checkpoints that three
  routes share are fetched once. When a trip needs more than 300 points, they snap to a coarser
  grid (0.1 degrees first, about the size of a forecast model cell) until they fit.
- Forecasts end 16 days out. Departure is limited to 10 days ahead, which leaves room for the
  48 hour heatmap, the 24 hour departure comparison and a long trip. Anything past the end is unknown.

## Routes

Asked for in this order. The first with three routes is used. If a truck router has fewer, the next
truck router is asked and the longer list wins. A car router is only used when no truck router answers:

1. TomTom, when `TOMTOM_API_KEY` is set (truck mode, gross weight, departure time, traffic).
2. Valhalla on FOSSGIS's public server, no key. Real truck profile with gross weight, 65 mph cap.
   Limit: 1,500 km between the ends.
3. OSRM's public server for longer trips, no key. It's a car profile, so times are capped to
   65 mph and the UI says truck restrictions weren't checked.

Three routes: ask for alternatives, drop near-duplicates (85% or more of the road shared), then
route through a point to the side of the direct line. The fastest route is always kept. Another one is
kept if it's a different road, takes no more than 1.6x the fastest time, and doesn't double back. If there still aren't three, say so. Every line on
the map is a route a routing engine returned.

Gross weight is load + 35,000 lb for tractor and empty trailer.

## Recommendation (`planner/recommend.py`, pure)

Order: fewest no-travel miles, fewest severe, fewest high, lowest average risk, shortest time.
The brief starts at severe. No-travel miles come first because a road you mustn't drive can't be
the safest one.

- Average risk is the tier number weighted by miles (0 to 4).
- Average-risk gaps up to 0.25 count as level and the faster route wins. The brief asks for a
  balance, and 0.2 of a tier shouldn't cost eight hours (a real New York to Los Angeles result).
- Miles are compared as whole miles, so rounding noise can't outrank an hour of driving.
- Unknown miles count as severe when ranking. The UI still shows them as unknown.
- If every route has no-travel miles, the answer is "Don't depart at this time" and the least bad
  route is shown, marked as such.
- If most of the best route has no forecast, the answer is "Not enough forecast to choose".

## Heatmap

- A grid of forecast points in a corridor around all three routes, at most 180 points, for hours
  0 to 48. One request loads all of it. Moving the slider makes no network calls.
- MapLibre's heatmap layer draws point density, not values, so it isn't used. The frontend
  interpolates between grid points and hours on a small canvas laid over the map.
- Layers: risk, wind, rain, snow. The risk layer is a continuous score whose whole number is the
  tier, computed by the same `risk.py`, load rules included.
- A truck marker shows where the selected route has you at the slider's hour.

- A spot next to a missing reading is left clear, unless the known readings say no travel.
- The colours between grid points are interpolated. The checkpoints, not the heatmap, decide the
  recommendation.
- `plan` and `heatmap` are separate calls that share cached routes and forecasts. If the server
  restarts between them, the heatmap can come from a slightly newer forecast.

## Screen

- The map fills the screen and the page never scrolls. The answer, the routes and the clock float over
  it, so moving the slider always shows on the map.
- On a phone, a panel rests folded, half open or fully open. Half open has to make each tab's point
  without scrolling. The tabs, the clock and the panel sit at the bottom, where a thumb reaches.
- The panel follows the finger and keeps its speed when it's let go. Its position lives outside React,
  like the slider's hour. The spring is our own small file instead of a motion library.
- From 900 pixels wide, and on a phone held sideways, the panel sits beside the map instead.
- The map fits the routes into the part nothing covers. Once the user moves it, it stays put until
  they ask for all the routes again.
- One finger moves the map, because there's no page behind it to scroll.
- The chart's bars and the timeline take their colors from the checkpoints' levels. The chart's scale
  doesn't zoom in on calm weather, so a breeze never looks like a storm.
- A chosen checkpoint opens in a popup on a wide screen. A phone shows it in the panel, where it can't
  cover the map.
- "Simulated storm" stays on the screen for as long as the made-up weather does, also while editing.

## Two additions, and why

- **Leave later?** The same three routes scored for departures 3 to 24 hours later. It answers
  what "Don't depart at this time" leaves open. It needs no extra weather calls.
- **Simulated storm.** A labelled demo switch. Live weather may be calm on the day someone reviews
  this, and then most tiers and both load rules never show. It's never used as a silent fallback.
  Picking a later departure keeps the storm where it was, so leaving later can dodge it.

Not built: accounts, saved trips, chat, fuel or toll costs, dark mode.

## API

All reads, all `GET`, all under `/api`. Trip parameters are the same for `plan` and `heatmap`, so
neither needs server state. `depart` may carry an offset, which settles the hour that happens twice
when clocks go back. `storm_from` places the simulated storm for an earlier departure.

- `health`
- `geocode?q=` returns places with a label, position and time zone
- `plan?origin=lat,lon&destination=lat,lon&depart=2026-12-23T08:00&load_lb=&interval_mi=&rest=&simulate=`
- `heatmap?` (same)

Errors are `{"error": {"code", "message", "fields"?, "retry_after"?}}`.
