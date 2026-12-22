import threading

from planner.checkpoints import Checkpoint, Stop
from planner.geo import Route
from planner.risk import Assessment, Conditions


def straight_route(miles, mph=60.0, points=None, roads=()):
    """A route along a parallel with one point per mile."""
    marks = [min(float(m), miles) for m in range(int(miles) + 1)]
    if marks[-1] < miles:
        marks.append(miles)
    points = points or [(40.0, -100.0 + mark / 53.0) for mark in marks]
    return Route(points, marks, [mark / mph * 3600 for mark in marks], list(roads))


def checkpoint(tier, miles):
    stop = Stop(0, 0, miles, (40.0, -100.0), 0)
    return Checkpoint(stop, 0, Conditions(0, 0, 0), Assessment(tier, ""))


def wait_until(ready):
    """Wait for another thread. Fails after 5 seconds, so that a fault can't hang the tests."""
    for _ in range(5000):
        if ready():
            return
        threading.Event().wait(0.001)
    raise AssertionError("waited 5 seconds")
