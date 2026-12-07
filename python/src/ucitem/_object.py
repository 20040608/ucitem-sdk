"""API objects: plain dicts with attribute access, plus the metadata of the response."""

from __future__ import annotations

from dataclasses import dataclass
from typing import Any


@dataclass(frozen=True)
class ResponseMeta:
    """What the SDK knows about the HTTP exchange that produced an object."""

    http_status: int
    request_id: str | None
    idempotency_key: str | None
    idempotent_replayed: bool
    attempts: int


class UCItemObject(dict):  # type: ignore[type-arg]
    """``order["status"]`` and ``order.status`` both work; nested objects are wrapped too."""

    last_response: ResponseMeta | None = None

    def __getattr__(self, name: str) -> Any:
        if name.startswith("__"):
            raise AttributeError(name)
        try:
            return self[name]
        except KeyError:
            raise AttributeError(name) from None


def wrap(value: Any) -> Any:
    if isinstance(value, dict):
        return UCItemObject({k: wrap(v) for k, v in value.items()})
    if isinstance(value, list):
        return [wrap(v) for v in value]
    return value
