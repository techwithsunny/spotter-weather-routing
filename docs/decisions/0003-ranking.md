# 3. Rank by the brief's order, with a tolerance on average risk

**Context.** The brief says to balance risk and time, then lists an order: severe miles, high miles,
average risk, time. Followed exactly, time almost never counts. In one test, New York to Los Angeles
was sent on a route 8 hours longer because its average risk was 0.0 instead of 0.2 out of 4.

**Decision.** Keep the order for no-travel, severe and high miles. Treat average risk within 0.25 as
level, and let time decide there.

**Cost.** 0.25 is a judgement, not a measured value. It's one constant, `LEVEL_RISK` in
`recommend.py`. A single severe mile can still outrank hours of driving, as the brief asks.
