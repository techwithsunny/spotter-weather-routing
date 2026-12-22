from rest_framework.permissions import BasePermission
from rest_framework.request import Request


class NotFromAnotherSite(BasePermission):
    """Stops other websites from spending the shared limits through their visitors' browsers.

    Over HTTPS or on localhost, browsers always send this header and pages can't change it. Scripts
    can leave it out, so the rate limits still have to do the rest.
    """

    message = "This API only answers its own page."

    def has_permission(self, request: Request, view: object) -> bool:
        return request.headers.get("Sec-Fetch-Site") != "cross-site"
