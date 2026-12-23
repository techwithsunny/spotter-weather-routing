# Error handling

Every API error has the same shape:

```json
{"error": {"code": "rate_limited", "message": "What happened, in plain words", "retry_after": 25}}
```

`fields` is added for bad input, so the form can show the message next to the field.

| Code | Status | When | What the visitor sees |
|---|---|---|---|
| `invalid` | 400 | A parameter is missing or out of range | The message beside the field |
| `request` | 400, 403, 404 or 405 | The request can't be read, comes from another website, or isn't a `GET` | Nothing. The page never sends one |
| `busy` | 503 | Every slot for working out trips or searching places is taken, or place search reached its limit for the minute | It waits and retries by itself |
| `no_route` | 422 | No provider found a route | The message and "Try again" |
| `throttled` | 429 | The visitor passed this app's own request limit | It waits and retries by itself when the wait is about a minute or less |
| `rate_limited` | 503 or 429 | A provider's limit is used up, or (429) this visitor's share of it | The same |
| `upstream` | 502 or 503 | A provider is down, slow, or sent something unreadable or impossible | The message and "Try again" |
| `upstream_rejected` | 502 | A provider refused the request | The message and "Try again" |
| `internal` | 500 | A bug in this app | A fixed message. The details go to the log. |

## Rules

- `http.py` makes every outside call. It waits 15 seconds at most, retries once on a network
  error or a 5xx answer, and gives up when the time is over: 40 seconds for a trip, 8 for a place search. It doesn't retry a 429.
- Routing leaves the last 15 of those seconds for the forecast.
- If one routing provider fails, the next one is tried. The error is only shown when all have failed.
- If Photon fails, place search asks Open-Meteo instead, and leaves Photon alone for 5 minutes, or for
  as long as a 429 asks. Photon gets the first 4 of the 8 seconds, so a hang still leaves time for the
  backup. The error is only shown when both have failed. A `busy` refusal isn't passed to the backup.
- Weather has no second provider, so its failure is shown. The app never makes up weather to fill a
  gap. The simulated storm only runs when the visitor turns it on.
- Hours past the end of the forecast are "unknown" and count as severe when ranking.
- If the heatmap fails, the routes, checkpoints and recommendation still work, and the map says why
  the weather isn't there.
