"""Exceptions raised by the SDK.

Every API error carries the fields of the error body (``type``, ``code``, ``param``,
``message``) plus the HTTP status and ``request_id``. Exceptions never contain the API key,
request headers or the request body.
"""

from __future__ import annotations

from typing import Any


class UCItemError(Exception):
    """Base class of every SDK exception."""

    def __init__(
        self,
        message: str,
        *,
        http_status: int | None = None,
        type: str | None = None,
        code: str | None = None,
        param: str | None = None,
        request_id: str | None = None,
        idempotency_key: str | None = None,
    ) -> None:
        super().__init__(message)
        self.message = message
        self.http_status = http_status
        self.type = type
        self.code = code
        self.param = param
        self.request_id = request_id
        self.idempotency_key = idempotency_key

    def __str__(self) -> str:
        head = f"{self.code}: " if self.code else ""
        tail = f" (request_id={self.request_id})" if self.request_id else ""
        return f"{head}{self.message}{tail}"

    def __repr__(self) -> str:
        return (
            f"{type(self).__name__}(http_status={self.http_status!r}, type={self.type!r}, "
            f"code={self.code!r}, param={self.param!r}, request_id={self.request_id!r})"
        )


class APIError(UCItemError):
    """The API answered with an error (any status), or with something that isn't JSON."""


class InvalidRequestError(APIError):
    """400 / 404 / 422 ``invalid_request_error``."""


class NotFoundError(InvalidRequestError):
    """404 ``resource_missing``: unknown id, or an object of another project or mode."""


class AuthenticationError(APIError):
    """401: the key is missing, wrong or revoked."""


class PermissionDeniedError(APIError):
    """403: the project is frozen or terminated, live mode is disabled, or risk-blocked."""


class StateError(APIError):
    """409 ``state_error``: the object is not in a state that allows this."""


class IdempotencyError(StateError):
    """409 ``idempotency_key_reused`` (same key, different request) or
    ``idempotency_request_in_progress`` (the first request with this key is still running)."""


class RateLimitError(APIError):
    """429: slow down; ``retry_after`` is the server's hint in seconds."""

    def __init__(self, message: str, *, retry_after: float | None = None, **kw: Any) -> None:
        super().__init__(message, **kw)
        self.retry_after = retry_after


class APIConnectionError(UCItemError):
    """The request never got an HTTP answer (DNS, TLS, connection reset, ...)."""


class APITimeoutError(APIConnectionError):
    """The request timed out."""


class SignatureVerificationError(UCItemError):
    """A webhook failed verification. ``reason`` is one of ``malformed_header``,
    ``no_valid_signature``, ``timestamp_outside_tolerance``."""

    def __init__(self, reason: str, message: str) -> None:
        super().__init__(message, code=reason)
        self.reason = reason


_BY_TYPE: dict[str, type[APIError]] = {
    "invalid_request_error": InvalidRequestError,
    "authentication_error": AuthenticationError,
    "permission_error": PermissionDeniedError,
    "state_error": StateError,
    "rate_limit_error": RateLimitError,
    "api_error": APIError,
}


def from_response(
    status: int,
    body: Any,
    *,
    request_id: str | None,
    idempotency_key: str | None,
    retry_after: float | None,
) -> APIError:
    """Build the exception for an error response (never raises itself)."""
    err = body.get("error") if isinstance(body, dict) else None
    if not isinstance(err, dict):
        return APIError(
            f"Unexpected response from the API (HTTP {status}).",
            http_status=status,
            type="api_error",
            request_id=request_id,
            idempotency_key=idempotency_key,
        )
    etype = str(err.get("type") or "api_error")
    code = err.get("code")
    cls: type[APIError] = _BY_TYPE.get(etype, APIError)
    if status == 404 and cls is InvalidRequestError:
        cls = NotFoundError
    if cls is StateError and str(code or "").startswith("idempotency_"):
        cls = IdempotencyError
    kw: dict[str, Any] = {
        "http_status": status,
        "type": etype,
        "code": None if code is None else str(code),
        "param": None if err.get("param") is None else str(err.get("param")),
        "request_id": str(err.get("request_id") or request_id or "") or None,
        "idempotency_key": idempotency_key,
    }
    message = str(err.get("message") or f"HTTP {status}")
    if cls is RateLimitError:
        return RateLimitError(message, retry_after=retry_after, **kw)
    return cls(message, **kw)
