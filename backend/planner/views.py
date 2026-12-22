import logging
import math
from typing import Any

from rest_framework import exceptions
from rest_framework.decorators import api_view, throttle_classes
from rest_framework.request import Request
from rest_framework.response import Response
from rest_framework.throttling import AnonRateThrottle
from rest_framework.views import exception_handler as drf_exception_handler

from . import geocoding, service
from .errors import PlannerError
from .serializers import TripSerializer

log = logging.getLogger(__name__)


@api_view(["GET"])
def health(request: Request) -> Response:
    return Response({"status": "ok"})


@api_view(["GET"])
def geocode(request: Request) -> Response:
    query = request.query_params.get("q", "").strip()[:120]
    return Response({"places": geocoding.search(query) if len(query) >= 3 else []})


class TripThrottle(AnonRateThrottle):
    """Tighter than the default: one long trip can cost 480 of the 600 weather calls a minute."""

    scope = "trip"


@api_view(["GET"])
@throttle_classes([TripThrottle])
def plan(request: Request) -> Response:
    return Response(service.build_plan(_trip(request)))


@api_view(["GET"])
@throttle_classes([TripThrottle])
def heatmap(request: Request) -> Response:
    return Response(service.build_heatmap(_trip(request)))


def _trip(request: Request) -> service.Trip:
    serializer = TripSerializer(data=request.query_params)
    serializer.is_valid(raise_exception=True)
    return serializer.to_trip()


def exception_handler(error: Exception, context: dict[str, Any]) -> Response:
    """Every failure leaves as {"error": {"code", "message", ...}}."""
    if isinstance(error, PlannerError):
        body: dict[str, Any] = {"code": error.code, "message": error.message}
        if error.retry_after:
            body["retry_after"] = error.retry_after
        return Response({"error": body}, status=error.status)
    if isinstance(error, exceptions.ValidationError) and isinstance(error.detail, dict):
        fields = {name: str(messages[0]) for name, messages in error.detail.items()}
        message = next(iter(fields.values()))
        body = {"code": "invalid", "message": message, "fields": fields}
        return Response({"error": body}, status=400)
    if (response := drf_exception_handler(error, context)) is not None:
        body = {"code": "request", "message": str(error)}
        if isinstance(error, exceptions.Throttled):
            wait = math.ceil(error.wait or 60)
            message = f"That's a lot of trips at once. Try again in {wait} seconds."
            body = {"code": "throttled", "message": message, "retry_after": wait}
        response.data = {"error": body}
        return response
    log.exception("Unhandled error")
    message = "Something went wrong on our side. Try again."
    return Response({"error": {"code": "internal", "message": message}}, status=500)
