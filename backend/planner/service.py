"""Puts routing, weather, risk and ranking together for one trip."""

import time
from dataclasses import dataclass
from datetime import UTC, datetime
from zoneinfo import ZoneInfo

from .checkpoints import Checkpoint, ForecastAt, Stop, evaluate, place_stops, track
from .geo import LatLon, Route, miles_between
from .geocoding import timezone_at
from .heatmap import HOURS, corridor_grid, frames
from .recommend import RouteScore, rank, recommend, score
from .risk import RAIN_EDGES, SNOW_EDGES, WIND_EDGES, Tier
from .routing import VALHALLA_MAX_MILES, WANTED, RouteSet, find_routes
from .routing.roads import main_roads
from .simulation import SimulatedStorm
from .weather import HOUR, load_forecast

EMPTY_TRUCK_LB = 35_000  # tractor plus empty trailer
FEDERAL_GROSS_LIMIT_LB = 80_000
MAX_WEATHER_POINTS = 300
MAX_DAYS_AHEAD = 10
LATER_HOURS = range(0, 25, 3)
ROUTE_IDS = "ABC"


@dataclass(frozen=True, slots=True)
class Trip:
    origin: LatLon
    destination: LatLon
    depart: float  # unix seconds
    load_lb: float
    interval_mi: int
    rest: bool
    simulate: bool
    storm_from: float | None = None  # keeps the demo storm where it was for a later departure

    @property
    def gross_lb(self) -> float:
        return self.load_lb + EMPTY_TRUCK_LB


def _routes_for(trip: Trip) -> RouteSet:
    return find_routes(trip.origin, trip.destination, trip.gross_lb, trip.depart)


def _forecast_for(
    trip: Trip, routes: list[Route], places: list[LatLon], end: float, max_points: int
) -> ForecastAt:
    if trip.simulate:
        fastest = min(route.drive_s for route in routes)
        start = trip.storm_from or trip.depart
        return SimulatedStorm(trip.origin, trip.destination, start, fastest)
    return load_forecast(places, trip.depart, end, max_points)


def build_plan(trip: Trip) -> dict:
    found = _routes_for(trip)
    stops = {
        route_id: place_stops(route, trip.interval_mi, trip.rest)
        for route_id, route in zip(ROUTE_IDS, found.routes, strict=False)
    }
    longest = max(own[-1].elapsed_s for own in stops.values())
    forecast = _forecast_for(
        trip,
        found.routes,
        [stop.position for own in stops.values() for stop in own],
        trip.depart + LATER_HOURS[-1] * HOUR + longest,
        MAX_WEATHER_POINTS,
    )

    checkpoints, ranked = _score_departure(stops, trip.depart, trip.load_lb, forecast)
    advice = recommend(ranked)
    order = [s.route_id for s in ranked]
    roads = [route.roads for route in found.routes]
    return {
        "routes": [
            {
                "id": s.route_id,
                "rank": order.index(s.route_id) + 1,
                "roads": main_roads(roads[i], [other for j, other in enumerate(roads) if j != i]),
                "geometry": [[round(lon, 5), round(lat, 5)] for lat, lon in route.points],
                "miles": [round(mile, 2) for mile in route.miles],
                "drive_s": round(route.drive_s),
                "track": [
                    [round(seconds), round(mile, 1)]
                    for seconds, mile in track(route, stops[s.route_id], trip.rest)
                ],
                "checkpoints": [_checkpoint(c) for c in checkpoints[s.route_id]],
                **_summary(s),
            }
            for i, (route, s) in enumerate(
                zip(
                    found.routes,
                    sorted(ranked, key=lambda s: s.route_id),
                    strict=True,
                )
            )
        ],
        "recommendation": {
            "route_id": advice.route_id,
            "depart_ok": advice.depart_ok,
            "headline": advice.headline,
            "reason": advice.reason,
        },
        "departures": _later_departures(stops, trip, forecast),
        "gross_lb": trip.gross_lb,
        "origin_timezone": timezone_at(trip.origin),
        "simulated": trip.simulate,
        "routing_provider": found.provider,
        "notices": _notices(trip, found, getattr(forecast, "cell_size", 0.0)),
    }


def _score_departure(
    stops: dict[str, list[Stop]], depart: float, load_lb: float, forecast: ForecastAt
) -> tuple[dict[str, list[Checkpoint]], list[RouteScore]]:
    checkpoints = {
        route_id: evaluate(own, depart, load_lb, forecast) for route_id, own in stops.items()
    }
    scores = [
        score(route_id, found, stops[route_id][-1].elapsed_s)
        for route_id, found in checkpoints.items()
    ]
    return checkpoints, rank(scores)


def _later_departures(stops: dict[str, list[Stop]], trip: Trip, forecast: ForecastAt) -> list[dict]:
    """The best route if the truck leaves now, 3 hours later, and so on up to 24."""
    zone = ZoneInfo(timezone_at(trip.origin))
    options = []
    for hours in LATER_HOURS:
        depart = trip.depart + hours * HOUR
        if hours and depart > time.time() + MAX_DAYS_AHEAD * 24 * HOUR:
            break
        _, ranked = _score_departure(stops, depart, trip.load_lb, forecast)
        options.append(
            {
                "hours_later": hours,
                "depart": _local(depart, zone),
                "route_id": ranked[0].route_id,
                "depart_ok": recommend(ranked).depart_ok,
                **_summary(ranked[0]),
            }
        )
    return options


def build_heatmap(trip: Trip) -> dict:
    routes = _routes_for(trip).routes
    grid = corridor_grid(routes)
    places = [grid.place(cell) for cell in grid.cells]
    end = trip.depart + HOURS * HOUR
    forecast = _forecast_for(trip, routes, places, end, len(places))
    return {
        "grid": {
            "south": grid.south,
            "west": grid.west,
            "step_lat": grid.step_lat,
            "step_lon": grid.step_lon,
            "rows": grid.rows,
            "columns": grid.columns,
            "cells": grid.cells,
        },
        "start": datetime.fromtimestamp(trip.depart, UTC).isoformat(),
        "scales": {"wind": WIND_EDGES, "rain": RAIN_EDGES, "snow": SNOW_EDGES},
        "layers": frames(grid, forecast, trip.depart, trip.load_lb),
        "simulated": trip.simulate,
    }


def _summary(s: RouteScore) -> dict:
    return {
        "distance_mi": round(sum(s.miles.values()) + s.unknown_mi, 1),
        "elapsed_s": round(s.elapsed_s),
        "average_risk": round(s.average_risk, 2),
        "miles_by_risk": {tier.name.lower(): round(s.miles[tier], 1) for tier in Tier}
        | {"unknown": round(s.unknown_mi, 1)},
    }


def _checkpoint(checkpoint: Checkpoint) -> dict:
    stop, conditions, found = checkpoint.stop, checkpoint.conditions, checkpoint.assessment
    zone = timezone_at(stop.position)
    return {
        "mile": round(stop.mile, 1),
        "from_mi": round(stop.from_mi, 2),
        "to_mi": round(stop.to_mi, 2),
        "lat": round(stop.position[0], 5),
        "lon": round(stop.position[1], 5),
        "eta": _local(checkpoint.eta, ZoneInfo(zone)),
        "timezone": zone,
        "wind_mph": conditions.wind_mph,
        "gust_mph": conditions.gust_mph,
        "rain_in_hr": conditions.rain_in_hr,
        "snow_in_hr": conditions.snow_in_hr,
        "risk": found.tier.name.lower() if found.tier is not None else "unknown",
        "reason": found.reason,
        "load_rule": found.load_rule,
    }


def _local(unix: float, zone: ZoneInfo) -> str:
    return datetime.fromtimestamp(round(unix), zone).isoformat()


def _notices(trip: Trip, found: RouteSet, cell_size: float) -> list[str]:
    notices = []
    if (count := len(found.routes)) < WANTED:
        many = "Only one distinct route was" if count == 1 else "Only two distinct routes were"
        notices.append(f"{many} found for this trip.")
    if not found.truck_rules:
        too_long = miles_between(trip.origin, trip.destination) > VALHALLA_MAX_MILES
        why = "is too long for" if too_long else "couldn't be served by"
        notices.append(
            f"This trip {why} the free truck router. Routes come from a car profile with speeds "
            "capped at 65 mph, so check bridge and weight limits yourself."
        )
    if trip.gross_lb > FEDERAL_GROSS_LIMIT_LB:
        notices.append(
            f"With a {EMPTY_TRUCK_LB:,} lb truck, the gross weight is {trip.gross_lb:,.0f} lb. "
            "The federal limit is 80,000 lb without a permit."
        )
    if cell_size >= 0.1:
        notices.append(
            f"This trip has many checkpoints, so weather is read on a {cell_size:g} degree grid "
            "instead of at each exact spot."
        )
    return notices
