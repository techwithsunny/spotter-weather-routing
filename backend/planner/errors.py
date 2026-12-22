class PlannerError(Exception):
    """A failure the user can act on. `message` is shown as is."""

    def __init__(
        self, code: str, message: str, status: int = 502, retry_after: int | None = None
    ) -> None:
        super().__init__(message)
        self.code = code
        self.message = message
        self.status = status
        self.retry_after = retry_after
