import ipaddress

from rest_framework.request import Request
from rest_framework.throttling import AnonRateThrottle


class VisitorThrottle(AnonRateThrottle):
    def get_ident(self, request: Request) -> str:
        """The visitor's address. An IPv6 home gets a whole /64, so that counts as one."""
        ident = super().get_ident(request)
        try:
            address = ipaddress.ip_address(ident)
        except ValueError:
            return ident
        if isinstance(address, ipaddress.IPv4Address):
            return ident
        if address.ipv4_mapped:
            return str(address.ipv4_mapped)
        return str(ipaddress.ip_network((address, 64), strict=False))


class TripThrottle(VisitorThrottle):
    """Tighter than the default: one long trip can cost 450 of the 600 weather lookups a minute."""

    scope = "trip"
