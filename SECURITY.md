# Security

The app has no accounts, no database and no cookies, so there are no passwords to hash, no tables to
secure and no sessions to steal. What needs protecting is the API keys, the free services everyone
shares, and the visitor's browser.

## What is covered

The usual checklist, and where each item stands:

| Item | Status |
|---|---|
| API keys hidden | Yes. Only the API reads them, and they never reach the page, the answers or the logs. |
| HTTPS enforced | Yes, by Vercel: plain HTTP is redirected, and `Strict-Transport-Security` is sent. The Docker setup is plain HTTP for local use, so put HTTPS in front of it before hosting it. |
| Server-side validation | Yes, for every parameter. The form's own checks are only a convenience. |
| Cross-site scripting | Covered, below. |
| Security headers | Yes, on the page and on the API. |
| Rate limiting | Yes, per visitor, plus daily budgets for TomTom and the free weather service. Place search has a cap for everyone together. Calls to the free routers are only spaced out. A paid Open-Meteo key, which the live app doesn't use, has no budget here. |
| Database, passwords, session cookies | None exist. See [DATABASE.md](DATABASE.md) for why. |
| Git history | Scanned, no keys. GitHub blocks pushes that contain a known kind of key. |

The risks in more detail:

| Risk | Control |
|---|---|
| **Cross-site scripting** | React escapes all text. A Content-Security-Policy lets only the app's own scripts run, with no inline scripts and no `eval`. Pictures and connections are limited to the app itself and the map tile host. |
| **Cross-site request forgery** | The API only accepts `GET` and changes nothing, and there's no login to misuse. Opening a trip link does plan that trip, and it counts against the limits of whoever opened it. What another site could do is spend the shared limits through its visitors' browsers, so calls marked `Sec-Fetch-Site: cross-site` get a 403. No CORS headers are sent, so other sites can't read answers either. |
| **Session theft** | There are no sessions, cookies or tokens, and nothing is kept in browser storage. |
| **Clickjacking** | `frame-ancestors 'none'` and `X-Frame-Options: DENY`. |
| **Too many requests** | 24 trip requests a minute per visitor, 120 for everything else. An IPv6 home network counts as one visitor. On the live site a Vercel firewall rule also stops an address at 30 trip requests a minute, before they reach the app. Checked on 23 December 2026: of 60 sent at once, 30 got through and 30 got a 429. |
| **A few slow requests tying up the server** | At most 8 trips are worked out at once in a server process, 3 per visitor, and each stops calling out after 40 seconds. Place search has 6 slots of its own, 3 per visitor, with 8 seconds each. That leaves two threads for health checks. The time covers a reply that arrives a few bytes at a time. |
| **One visitor using up the weather quota** | Lookups are counted by place, the way Open-Meteo counts them, and stop just under its free limits. One visitor can use 480 a minute of the 580, 3,000 an hour of the 4,900, and 6,000 a day of the 9,800. |
| **Place search used to overload a free service** | A server process sends Photon at most 300 calls a minute for everyone together, retries included. When Photon fails, it isn't asked for 5 minutes, or for as long as a 429 asks. Open-Meteo answers instead, and each of those calls counts as one place in the weather limits above, including the visitor's share. Photon's answers are kept for a day and the backup's for 5 minutes. The same search asked twice at once by one visitor is sent once. |
| **Someone using up the TomTom key's allowance** | A server process makes at most 640 TomTom calls in 24 hours, and at most 200 for one visitor. The plan allows 20,000 a month. After that, routes come from the free routers. With several server processes the total can pass 20,000. TomTom then refuses, and the free routers take over the same way. Routes found after one visitor's share ran out are stored apart, so they don't become everyone's answer. |
| **The same trip asked many times at once** | Routes are worked out once and shared by every request waiting for them. |
| **A provider that sends something harmful or broken** | An answer may be 10 MB at most, counted after unpacking. Its shape and numbers are checked before use: a route needs believable distances, times and coordinates, and a forecast needs every hour in order. Anything else is a clear error and isn't kept. |
| **Leaked keys** | Keys are only read from the API's environment. `.env` is ignored by git, a pre-push hook scans for secrets, and request logging is off in `httpx` because TomTom's key travels in the URL. |
| **Leaked details in errors** | `DEBUG` is off. Unexpected errors return a fixed message, and upstream error text is never passed on. |
| **Requests to addresses the visitor chooses** | Every upstream host is fixed in code, and redirects aren't followed. Visitors only supply coordinates inside a box around the lower 48 states and a short search string. |
| **Bad input** | `serializers.py` checks every parameter's type and range before any work starts. |
| **Tampered trip links** | A link that can't be read opens the empty form, and so does one with an impossible date. The server checks the rest exactly as it checks typed input, and the form shows what's wrong. |
| **Tampered build steps** | The GitHub Actions are pinned to exact commits and can only read the repository. Both lock files are committed, and the Docker images are pinned to exact versions. |
| **A break-in through the Docker setup** | Both containers drop every system right they don't need, and can't gain new ones. |

The page's headers are set in `vercel.json` and, for Docker, in `frontend/nginx.conf`. The API's are
set in `backend/config/settings.py`.

## What isn't

- **No app can promise it can't be knocked over.** The firewall rule stops one address. A flood from
  many addresses is left to Vercel's own protection.
- The app's own counts live in each server's memory. Several servers allow several times the rate, and
  a restart forgets the counts. The firewall rule covers that for trips on the live site, but not for
  place search, the daily budgets or a copy hosted elsewhere. A shared store such as Redis would.
- The firewall rule is set in the Vercel project, not in this repository, so a new project needs it
  added again.
- Scripts can leave out the `Sec-Fetch-Site` header. It only stops other websites, so the rate
  limits have to stop the rest.
- Visitors are told apart by the address in `REMOTE_ADDR`. `X-Forwarded-For` is ignored, because on
  Vercel a visitor can replace it by sending `X_Forwarded_For`. Docker turns it on with
  `NUM_PROXIES=1`, as its nginx sets the header itself, so don't expose port 8000 directly.
- In the Docker setup, working out several coast-to-coast trips at once keeps one processor busy, so
  even a health check can take seconds. More server processes would need the shared store above.
- A trip link holds the places and the time, so anyone who has it can read them. The place names in it
  are shown as plain text and aren't checked against the coordinates.
- The time limits don't cover looking up a provider's address or trying several of them, so a bad
  network can add a few seconds.
- One visitor asking for new long trips without a break can take 480 of the 580 weather lookups a
  minute, so others may have to wait and try again. The hourly share ends that after a few minutes.
- A trip that has started is finished even if the visitor leaves. The answer is cached.
- An office sharing one address shares one visitor's limits.
- The host keeps its own request logs, which can include the trip in the address. The app doesn't store
  them, and the included nginx only logs the time, the status and how long each request took. A serious
  fault there, such as a full disk, can still log an address.

## How it was tested

Three separate attack passes: web security, overload and quota abuse, and trying to break the page in
a browser. An independent audit of the code, the git history and the live site followed. It found
nothing critical or high. Its one medium finding was that a visitor could use up the TomTom allowance,
which led to the budget above.

A second audit went through 41 parts of the code and ran small local tests. It found nothing critical,
high or medium. Its four low findings were slow place searches taking every server thread, a slow
reply outlasting its deadline, one visitor's used-up TomTom share choosing the router for others, and
an old year in a link crashing the page. All four are fixed.

Each fix has a test where one was practical, and the attacks from the
first three passes were run again afterwards.
Dependency audits (`npm audit`, `pip-audit`) found nothing known, and a scan of the git history found
no keys.
