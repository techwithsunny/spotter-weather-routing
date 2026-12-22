"""Turns query strings into a Trip, or a clear error."""

from datetime import UTC, datetime, timedelta
from typing import Any, ClassVar
from zoneinfo import ZoneInfo

from rest_framework import serializers

from .geo import LatLon, miles_between
from .geocoding import timezone_at
from .service import MAX_DAYS_AHEAD, Trip


class LatLonField(serializers.Field):
    default_error_messages: ClassVar = {
        "format": "Pick a place from the list.",
        "outside": "Pick a place in the lower 48 states.",
    }

    def to_internal_value(self, data: Any) -> LatLon:
        try:
            lat, lon = (float(part) for part in str(data).split(","))
        except ValueError:
            self.fail("format")
        # Written so that nan fails too.
        if not (24.4 <= lat <= 49.4 and -125 <= lon <= -66.9):
            self.fail("outside")
        return round(lat, 5), round(lon, 5)

    def to_representation(self, value: LatLon) -> str:
        return f"{value[0]},{value[1]}"


class TripSerializer(serializers.Serializer):
    origin = LatLonField()
    destination = LatLonField()
    # The origin's local time. An offset settles the hour that happens twice when clocks go back.
    depart = serializers.CharField(max_length=32)
    load_lb = serializers.FloatField(min_value=0, max_value=60_000)
    interval_mi = serializers.ChoiceField(choices=[10, 25, 50], default=25)
    rest = serializers.BooleanField(default=False)
    simulate = serializers.BooleanField(default=False)
    storm_from = serializers.DateTimeField(required=False)

    def validate_depart(self, value: str) -> datetime:
        try:
            return datetime.fromisoformat(value)
        except ValueError as error:
            raise serializers.ValidationError("Enter a departure date and time.") from error

    def validate(self, attrs: dict) -> dict:
        if miles_between(attrs["origin"], attrs["destination"]) < 1:
            raise serializers.ValidationError(
                {"destination": "Origin and destination are the same place."}
            )
        depart = attrs["depart"]
        if depart.tzinfo is None:
            depart = depart.replace(tzinfo=ZoneInfo(timezone_at(attrs["origin"])))
        now = datetime.now(UTC)
        try:
            depart = depart.astimezone(UTC)
        except OverflowError as error:  # the year 1 or 9999
            raise serializers.ValidationError({"depart": "Enter a departure date."}) from error
        if depart < now - timedelta(hours=1):
            raise serializers.ValidationError({"depart": "That departure time has passed."})
        if depart > now + timedelta(days=MAX_DAYS_AHEAD):
            raise serializers.ValidationError(
                {"depart": f"Forecasts allow a departure up to {MAX_DAYS_AHEAD} days ahead."}
            )
        attrs["depart"] = depart.timestamp()
        if "storm_from" in attrs:
            attrs["storm_from"] = attrs["storm_from"].timestamp()
            if abs(attrs["storm_from"] - attrs["depart"]) > 2 * MAX_DAYS_AHEAD * 86400:
                raise serializers.ValidationError({"storm_from": "Pick a time near the departure."})
        return attrs

    def to_trip(self) -> Trip:
        return Trip(**self.validated_data)
