"""A grid of forecasts in the corridor around the routes, for hours 0 to 48."""

import math
from dataclasses import dataclass

from .checkpoints import ForecastAt
from .geo import MILES_PER_DEGREE, LatLon, Route
from .risk import severity
from .weather import HOUR

HOURS = 49  # 0 to 48 inclusive
MAX_POINTS = 180


@dataclass(frozen=True, slots=True)
class Grid:
    """A regular lat/lon lattice. `cells` are the (row, column) pairs inside the corridor."""

    south: float
    west: float
    step_lat: float
    step_lon: float
    rows: int
    columns: int
    cells: list[tuple[int, int]]

    def place(self, cell: tuple[int, int]) -> LatLon:
        return (
            round(self.south + cell[0] * self.step_lat, 4),
            round(self.west + cell[1] * self.step_lon, 4),
        )


def corridor_grid(routes: list[Route], max_points: int = MAX_POINTS) -> Grid:
    """The finest lattice whose points within the corridor fit the budget."""
    longest = max(route.distance_mi for route in routes)
    reach = min(max(longest * 0.07, 12.0), 70.0)  # miles either side of a route
    path = [route.at_mile(route.distance_mi * n / 150)[0] for route in routes for n in range(151)]
    spacing = reach / 3
    while True:
        grid = _lattice(path, reach, spacing)
        if len(grid.cells) <= max_points:
            return grid
        spacing *= 1.12


def _lattice(path: list[LatLon], reach: float, spacing: float) -> Grid:
    middle = (min(p[0] for p in path) + max(p[0] for p in path)) / 2
    miles_per_lon = MILES_PER_DEGREE * math.cos(math.radians(middle))
    # A wide spacing needs a wide reach, or the corridor would fall between lattice points.
    reach = max(reach, spacing)
    step_lat, step_lon = spacing / MILES_PER_DEGREE, spacing / miles_per_lon
    south = min(p[0] for p in path) - reach / MILES_PER_DEGREE
    west = min(p[1] for p in path) - reach / miles_per_lon
    rows = math.ceil((max(p[0] for p in path) + reach / MILES_PER_DEGREE - south) / step_lat) + 1
    columns = math.ceil((max(p[1] for p in path) + reach / miles_per_lon - west) / step_lon) + 1

    span = math.ceil(reach / spacing)
    cells = set()
    for lat, lon in path:
        row, column = (lat - south) / step_lat, (lon - west) / step_lon
        for r in range(round(row) - span, round(row) + span + 1):
            for c in range(round(column) - span, round(column) + span + 1):
                inside = 0 <= r < rows and 0 <= c < columns
                if inside and math.hypot(r - row, c - column) * spacing <= reach:
                    cells.add((r, c))
    # Close small gaps between neighbouring routes, which would show as holes in the heatmap.
    empty = {(r, c) for r in range(rows) for c in range(columns)} - cells
    while filled := {
        (r, c)
        for r, c in empty
        if sum((r + y, c + x) in cells for y in (-1, 0, 1) for x in (-1, 0, 1)) >= 5
    }:
        cells |= filled
        empty -= filled
    return Grid(south, west, step_lat, step_lon, rows, columns, sorted(cells))


def frames(grid: Grid, forecast: ForecastAt, depart: float, load_lb: float) -> dict[str, list]:
    """For each layer, 49 hourly lists of values in the order of `grid.cells`."""
    places = [grid.place(cell) for cell in grid.cells]
    layers: dict[str, list] = {"risk": [], "wind": [], "rain": [], "snow": []}
    for hour in range(HOURS):
        found = [forecast(place, depart + hour * HOUR) for place in places]
        layers["risk"].append([_score(severity(c, load_lb)) for c in found])
        layers["wind"].append([c.wind_mph for c in found])
        layers["rain"].append([c.rain_in_hr for c in found])
        layers["snow"].append([c.snow_in_hr for c in found])
    return layers


def _score(value: float | None) -> float | None:
    return None if value is None else round(value, 2)
