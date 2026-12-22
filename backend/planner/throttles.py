import ipaddress
import re
import threading

from rest_framework.request import Request
from rest_framework.throttling import AnonRateThrottle

_guard = threading.Lock()


class VisitorThrottle(AnonRateThrottle):
    def allow_request(self, request: Request, view: object) -> bool:
        # The history is read and then written back, so requests at the same time would be missed.
        with _guard:
            return super().allow_request(request, view)

    def get_ident(self, request: Request) -> str:
        """The visitor's address. An IPv6 home gets a whole /64, so that counts as one."""
        # Some proxies add the visitor's port, which changes with every connection.
        ident = super().get_ident(request) or ""
        ident = re.sub(r"^\[?([\d.]+|[^\]]+(?=\]))\]?:\d+$", r"\1", ident)
        try:
            address = ipaddress.ip_address(ident)
        except ValueError:
            return "unknown"  # one shared visitor, or made-up text would count as a new one
        if isinstance(address, ipaddress.IPv4Address):
            return ident
        if address.ipv4_mapped:
            return str(address.ipv4_mapped)
        return str(ipaddress.ip_network((address, 64), strict=False))


class TripThrottle(VisitorThrottle):
    """Tighter than the default: one long trip can cost 450 of the 600 weather lookups a minute."""

    scope = "trip"
