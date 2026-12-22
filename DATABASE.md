# Database

There isn't one. A plan is worked out from the request and live data, and nothing is saved.

What's cached, in each server's memory: routes, forecasts and place searches. Losing the cache only
costs time.

If trips had to be saved, the first table would hold the request (origin, destination, departure,
load, spacing) and the answer that was given, because the same request gives a different answer once
the forecast changes.
