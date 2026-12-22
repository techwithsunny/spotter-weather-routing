# Product requirements

What Haulcast is for and how to tell whether it works for a user. [SPEC.md](SPEC.md) has the rules
and the reason for each decision. [SRS.md](SRS.md) turns this page into testable requirements.

## Problem

A navigation app gives a truck driver the fastest route. It doesn't say that the truck will reach a
windy stretch at 3 PM with a load that makes that wind dangerous. Checking this by hand means
guessing when the truck will be at each place, looking up the forecast there, comparing it with a
safety table, and doing it all again for every other route.

## Users

| User | Situation | Needs |
|---|---|---|
| Truck driver | Planning the next trip, often on a phone | One clear answer and the reason for it |
| Dispatcher | Planning for someone else, usually on a desktop | The routes side by side, and what changes if the truck leaves later |

These users come from the brief. No drivers or dispatchers have been interviewed.

## Goals

1. Recommend the safest sensible route, and say which rule decided it.
2. Judge the weather at the time the truck arrives, not at departure.
3. Say "Don't depart at this time" when no route is safe.
4. Show where and when the weather is bad, on a map that stays smooth.
5. Be open about what isn't known: missing forecasts, routes without truck checks, made-up demo weather.

## Not goals

- Turn-by-turn navigation or live tracking.
- Accounts, saved trips or fleets.
- Fuel, toll or cost planning.
- Proof of legal driving hours. The rest switch is a simplified estimate.
- Trips outside the lower 48 states.
- Replacing official warnings or a driver's judgement.

## User stories

**1. Pick a safe route.** As a driver, I want to compare routes by weather so I can choose one.
- Up to three different routes appear with time, distance, average risk and miles at each level.
- One is recommended, with the rule that decided it and the numbers behind it.
- If fewer than three sensible routes were found, the app says how many.

**2. Account for my load.** As a driver, I want my load weight counted, because it changes how
dangerous wind is.
- Severe wind with more than 30,000 lb is no travel. High wind with more than 40,000 lb is severe.
- A checkpoint raised by a load rule says so.

**3. Know what's ahead, and when.** As a driver, I want the weather at points along the way.
- Checkpoints every 10, 25 or 50 miles, each with an arrival time in that place's local time.
- Each shows wind, gusts, rain, snow, a risk level and the reason.

**4. Know when not to go.** As a dispatcher, I want to be told when every route is unsafe.
- The answer reads "Don't depart at this time", and the least bad route is marked as such.
- If most of the best route has no forecast, the answer is "Not enough forecast to choose".

**5. Find a better time.** As a dispatcher, I want to see whether waiting helps.
- The routes are scored for departures every 3 hours up to 24 hours later.
- Picking one plans the trip again for that departure.

**6. See the weather move.** As a driver, I want to watch the next 48 hours around my routes.
- A slider and a play button cover hours 0 to 48, for risk, wind, rain or snow.
- A truck marker shows where the selected route has me at that hour.

**7. Trust what I see.** As a user, I want to know when data is weak or invented.
- Missing weather reads "unknown" and never counts as low.
- The simulated storm is labelled on screen while it's in use.
- Routes from the car profile say that truck limits weren't checked.

## Success measures

None of these has been measured with users. The app has no analytics, so they'd need a study or an
opt-in measurement first.

| Question | Possible measure | State |
|---|---|---|
| Is the answer understood? | A driver can say which route and why within a minute | Not measured |
| Is it trusted? | Share of trips where the recommended route is the one driven | Not measured |
| Is the risk level right? | Checkpoint levels compared with weather station records | Not measured |
| Is the map smooth? | Frame rate while dragging and playing | Measured on one Mac, see the README |

## Scope decisions

| Decision | Why |
|---|---|
| No accounts or saved data | Nothing in the brief needs them, and there's less to protect |
| Works without an API key | Anyone can clone and run it |
| "Leave later?" is in | It answers what "Don't depart" leaves open, with no extra weather calls |
| Simulated storm is in | On a calm day, live weather never shows the higher levels |
| Rest breaks are optional and off | The brief asks for travel time, and rest changes every arrival time |
| Gusts are shown but don't set the level | The brief gives them no threshold |
| Dark mode is out | It adds no information about the trip |

## Risks

- The thresholds come from the brief. They haven't been checked against carrier policy.
- The free routing and weather services make no uptime promise. [ROADMAP.md](ROADMAP.md) says when to
  replace them.
