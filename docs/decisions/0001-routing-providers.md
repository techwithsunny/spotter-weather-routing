# 1. Three routing providers, tried in order

**Context.** The brief needs three truck routes. TomTom has a good truck profile but needs a key. A
reviewer should be able to clone the repo and run it without signing up for anything.

**Decision.** Use TomTom when a key is set. Otherwise use Valhalla's public server, which has a real
truck profile and needs no key, but stops at 1,500 km. Longer trips go to OSRM's public server.

**Cost.** OSRM uses a car profile, so its times are slowed to a 65 mph cap and the app says truck
limits weren't checked. The public servers make no promises about uptime. For real use, one paid
provider would replace all three.

**Fewer than three routes.** TomTom turns down a side point that isn't near a road, so a trip beside a
lake can come back with two routes. The next truck router is then asked, and its answer is used if it
has more. Two truck routes are never swapped for three car routes.
