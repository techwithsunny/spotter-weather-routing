from planner.geo import miles_between
from planner.heatmap import MAX_POINTS, corridor_grid
from tests.helpers import straight_route


def bowed(miles, bow):
    """A route that swings north by `bow` degrees and comes back."""
    count = int(miles) + 1
    points = [(40 + bow * (1 - abs(2 * n / (count - 1) - 1)), -100 + n / 53) for n in range(count)]
    return straight_route(miles, points=points)


def test_grid_stays_in_budget_and_covers_every_route():
    for miles in (30, 400, 2800):
        routes = [bowed(miles, bow) for bow in (0, miles / 400, -miles / 400)]
        grid = corridor_grid(routes)
        assert 20 < len(grid.cells) <= MAX_POINTS
        spacing = grid.step_lat * 69.1
        places = [grid.place(cell) for cell in grid.cells]
        for route in routes:
            for part in range(11):
                spot = route.at_mile(route.distance_mi * part / 10)[0]
                assert min(miles_between(spot, place) for place in places) < spacing


def test_no_hole_where_two_corridors_nearly_touch():
    grid = corridor_grid([bowed(400, 0.55), bowed(400, -0.55)])
    cells = set(grid.cells)
    # Walk in from outside the grid. Any empty cell this can't reach is a hole.
    outside, queue = set(), [(-1, -1)]
    while queue:
        r, c = queue.pop()
        on_board = -1 <= r <= grid.rows and -1 <= c <= grid.columns
        if on_board and (r, c) not in cells and (r, c) not in outside:
            outside.add((r, c))
            queue += [(r + 1, c), (r - 1, c), (r, c + 1), (r, c - 1)]
    every = {(r, c) for r in range(grid.rows) for c in range(grid.columns)}
    assert every - cells <= outside
