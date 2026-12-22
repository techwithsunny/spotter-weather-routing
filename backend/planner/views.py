import logging
import math
from collections.abc import Callable
from typing import Any

from django.core.exceptions import SuspiciousOperation
from rest_framework import exceptions
from rest_framework.decorators import api_view, throttle_classes
from rest_framework.request import Request
from rest_framework.response import Response
from rest_framework.views import exception_handler as drf_exception_handler

from . import geocoding, service
from .errors import PlannerError
from .limits import trip_slot
from .serializers import TripSerializer
from .throttles import TripThrottle, VisitorThrottle

log = logging.getLogger(__name__)


@api_view(["GET"])
def health(request: Request) -> Response:
    return Response({"status": "ok"})


@api_view(["GET"])
def geocode(request: Request) -> Response:
    query = request.query_params.get("q", "").strip()[:120]
    who = VisitorThrottle().get_ident(request)
    return Response({"places": geocoding.search(query, who) if len(query) >= 3 else []})


@api_view(["GET"])
@throttle_classes([TripThrottle])
def plan(request: Request) -> Response:
    return _answer(request, service.build_plan)


@api_view(["GET"])
@throttle_classes([TripThrottle])
def heatmap(request: Request) -> Response:
    return _answer(request, service.build_heatmap)


def _answer(request: Request, build: Callable[[service.Trip], dict]) -> Response:
    serializer = TripSerializer(data=request.query_params)
    serializer.is_valid(raise_exception=True)
    with trip_slot(TripThrottle().get_ident(request)):
        return Response(build(serializer.to_trip()))


def exception_handler(error: Exception, context: dict[str, Any]) -> Response:
    """Every failure leaves as {"error": {"code", "message", ...}}."""
    if isinstance(error, PlannerError):
        body: dict[str, Any] = {"code": error.code, "message": error.message}
        if error.retry_after:
            body["retry_after"] = error.retry_after
        headers = {"Retry-After": str(error.retry_after)} if error.retry_after else None
        return Response({"error": body}, status=error.status, headers=headers)
    if isinstance(error, exceptions.ValidationError) and isinstance(error.detail, dict):
        fields = {name: str(messages[0]) for name, messages in error.detail.items()}
        message = next(iter(fields.values()))
        body = {"code": "invalid", "message": message, "fields": fields}
        return Response({"error": body}, status=400)
    if isinstance(error, SuspiciousOperation):  # such as thousands of query parameters
        body = {"code": "request", "message": "That request can't be read."}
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
