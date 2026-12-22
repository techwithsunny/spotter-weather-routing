# Roadmap

Order and reasons, not dates. Each item names what would trigger it. [PHASES.md](../PHASES.md) tracks
the first release.

## Now

The first release: three routes, checkpoints, the risk rules, a recommendation, the heatmap and a
hosted copy.

| Item | Why | Done when |
|---|---|---|
| Try TomTom with a real key | That code has only been tested on a sample answer | A live trip plans through TomTom, and a recorded answer becomes a test fixture |
| Watch the hosted app under its real limits | Vercel's servers may share outgoing addresses with other users of the free services | Long trips plan reliably, or the paid Open-Meteo host is switched on |

## Next

These remove limits listed in the README. The first two matter before real traffic.

| Item | Why | Trigger |
|---|---|---|
| Shared cache and rate limit store, such as Redis | Both live in each server's memory, so more servers mean more upstream calls and a looser limit per visitor | More than one server regularly running, or upstream limits reached in normal use |
| One paid truck router for every distance | Trips over 1,500 km use a car profile, so bridge heights and weight limits aren't checked | Anyone planning real long trips. It could replace the three providers |
| Road closures | A closed road can still be recommended, because the free routers don't take live closures into account here | Real use in winter. Needs a data source, state 511 feeds or a paid one |
| Official weather alerts | A blizzard warning carries judgement that hourly numbers don't | Same as closures. National Weather Service alerts are a candidate source |
| Browser tests in CI | Clicking through the app is a manual check today | The second person who changes the frontend |

## Later

| Item | Why | Trigger |
|---|---|---|
| Wind direction | A crosswind tips a trailer more than a headwind of the same speed | Agreed crosswind thresholds from a carrier or safety source |
| Gust rules | Gusts are shown but don't change the level | The same source gives gust limits |
| Trailer type and height | An empty box trailer catches more wind than a loaded flatbed, while today's rules only rise with weight | Agreed thresholds for each type |
| Saved trips and alerts when the forecast changes | A plan goes stale as the forecast updates | Users who plan days ahead. Needs accounts and a database, see [DATABASE.md](../DATABASE.md) |
| Hours from driver logs | The rest switch assumes a fresh driver | A carrier with an electronic logging device to connect. Needs sign-in and stricter privacy |
| Canada and Alaska | Places are limited to the lower 48 states | A user who drives there. The forecast source covers them, the thresholds need checking |

## Not planned

Turn-by-turn navigation, load matching and fuel or toll costs. Other tools do these, and none of them
makes the weather answer better.

## What would change this order

- A wrong recommendation on a real trip goes ahead of everything here.
- If users ignore the recommendation, find out why before adding features.
