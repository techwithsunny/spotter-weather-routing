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
| Rate limiting | Yes, per visitor, plus daily budgets for TomTom and the free weather service. Calls to the free routers are only spaced out, and place search has no overall cap. A paid Open-Meteo key, which the live app doesn't use, has no budget here. |
| Database, passwords, session cookies | None exist. See [DATABASE.md](DATABASE.md) for why. |
| Git history | Scanned, no keys. GitHub blocks pushes that contain a known kind of key. |

The risks in more detail:

| Risk | Control |
|---|---|
| **Cross-site scripting** | React escapes all text. A Content-Security-Policy lets only the app's own scripts run, with no inline scripts and no `eval`. Pictures and connections are limited to the app itself and the map tile host. |
| **Cross-site request forgery** | The API only accepts `GET` and changes nothing, and there's no login to misuse. Opening a trip link does plan that trip, and it counts against the limits of whoever opened it. What another site could do is spend the shared limits through its visitors' browsers, so calls marked `Sec-Fetch-Site: cross-site` get a 403. No CORS headers are sent, so other sites can't read answers either. |
| **Session theft** | There are no sessions, cookies or tokens, and nothing is kept in browser storage. |
| **Clickjacking** | `frame-ancestors 'none'` and `X-Frame-Options: DENY`. |
| **Too many requests** | 24 trip requests a minute per visitor, 120 for everything else. An IPv6 home network counts as one visitor. |
| **A few slow requests tying up the server** | At most 8 trips are worked out at once in a server process, 3 per visitor. Each stops calling out after 40 seconds. Health checks and place search keep working when the slots are full. |
| **One visitor using up the weather quota** | Lookups are counted by place, the way Open-Meteo counts them, and stop just under its free limits. One visitor can use 3,000 an hour of the 4,900, and 6,000 a day of the 9,800. |
| **Someone using up the TomTom key's allowance** | A server process makes at most 640 TomTom calls in 24 hours, and at most 200 for one visitor. The plan allows 20,000 a month. After that, routes come from the free routers. With several server processes the total can pass 20,000. TomTom then refuses, and the free routers take over the same way. |
| **The same trip asked many times at once** | Routes are worked out once and shared by every request waiting for them. |
| **Leaked keys** | Keys are only read from the API's environment. `.env` is ignored by git, a pre-push hook scans for secrets, and request logging is off in `httpx` because TomTom's key travels in the URL. |
| **Leaked details in errors** | `DEBUG` is off. Unexpected errors return a fixed message, and upstream error text is never passed on. |
| **Requests to addresses the visitor chooses** | Every upstream host is fixed in code, and redirects aren't followed. Visitors only supply coordinates inside a box around the lower 48 states and a short search string. |
| **Bad input** | `serializers.py` checks every parameter's type and range before any work starts. |
| **Tampered trip links** | A link that can't be read opens the empty form. The server checks the rest exactly as it checks typed input, and the form shows what's wrong. |
| **Tampered build steps** | The GitHub Actions are pinned to exact commits and can only read the repository. Both lock files are committed. |

The page's headers are set in `vercel.json` and, for Docker, in `frontend/nginx.conf`. The API's are
set in `backend/config/settings.py`.

## What isn't

- **No app can promise it can't be knocked over.** A flood from many addresses has to be stopped
  before it reaches the app. On Vercel that is the platform's own protection.
- Counts live in each server's memory. Several servers allow several times the rate, and a restart
  forgets the counts. A shared store such as Redis would fix that.
- Scripts can leave out the `Sec-Fetch-Site` header. It only stops other websites, so the rate
  limits have to stop the rest.
- Visitors are told apart by address, taken from `X-Forwarded-For`. That's only safe behind a proxy
  that sets the header itself, as Vercel and the included nginx do. Don't expose port 8000 directly.
- In the Docker setup, working out several coast-to-coast trips at once keeps one processor busy, so
  even a health check can take seconds. More server processes would need the shared store above.
- A trip link holds the places and the time, so anyone who has it can read them. The place names in it
  are shown as plain text and aren't checked against the coordinates.
- An office sharing one address shares one visitor's limits.
- The host keeps its own request logs, which can include the trip in the address. The app doesn't store
  them, and the included nginx doesn't log API calls.

## How it was tested

Three separate attack passes: web security, overload and quota abuse, and trying to break the page in
a browser. An independent audit of the code, the git history and the live site followed. It found
nothing critical or high. Its one medium finding was that a visitor could use up the TomTom allowance,
which led to the budget above. Each fix has a test where one was practical, and the attacks from the
first three passes were run again afterwards.
Dependency audits (`npm audit`, `pip-audit`) found nothing known, and a scan of the git history found
no keys.
