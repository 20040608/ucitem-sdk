"""Transport-independent parts of the client: configuration, request planning, the retry
policy and response decoding. ``UCItem`` (sync) and ``AsyncUCItem`` share all of it.

Idempotency and retries (Part 1 NFR-DX-04):

* every POST carries an ``Idempotency-Key``: the caller's, used exactly as given, or a new
  random one (``ucitem-py-<uuid4>``) generated **once per call**;
* a retry re-sends the identical request with the **same** key, so a POST the server already
  committed is replayed, never applied twice;
* only safe requests are retried: GET and DELETE, and POSTs (always keyed). Retries happen on
  connection errors, timeouts, 429, 409 ``idempotency_request_in_progress`` and 500/502/503/
  504, with exponential backoff and jitter (``Retry-After`` honoured, capped);
* no other 4xx is retried.
"""

from __future__ import annotations

import json
import logging
import math
import os
import platform
import random
import uuid
from collections.abc import Mapping
from dataclasses import dataclass, field
from typing import Any, Final
from urllib.parse import urlencode, urlsplit

from . import errors
from ._object import ResponseMeta, UCItemObject, wrap
from ._version import __version__

log = logging.getLogger("ucitem")

DEFAULT_BASE_URL: Final = "https://api.ucitem.com"
DEFAULT_TIMEOUT: Final = 30.0
DEFAULT_MAX_RETRIES: Final = 2
MAX_RETRY_DELAY: Final = 8.0
MAX_RETRY_AFTER: Final = 60.0
RETRY_STATUSES: Final = frozenset({500, 502, 503, 504})
LOCAL_HOSTS: Final = frozenset({"localhost", "127.0.0.1", "::1", "[::1]"})


def default_base_url(explicit: str | None) -> str:
    """``base_url=`` if given, else ``$UCITEM_API_BASE`` (a local server), else production."""
    return explicit or os.environ.get("UCITEM_API_BASE") or DEFAULT_BASE_URL


# Keys issued before 2026-12-05 start sk_test_/sk_live_ and still work.
KEY_PREFIXES: Final = ("ucitem_test_", "ucitem_live_", "sk_test_", "sk_live_")
LIVE_PREFIXES: Final = ("ucitem_live_", "sk_live_")


def _check_key(api_key: str) -> str:
    if not isinstance(api_key, str) or not api_key.startswith(KEY_PREFIXES):
        raise ValueError("api_key must be a secret key starting with ucitem_test_ or ucitem_live_")
    return api_key


def _check_base_url(base_url: str) -> str:
    parts = urlsplit(base_url)
    host = (parts.hostname or "").lower()
    if parts.scheme == "https" and host:
        return base_url.rstrip("/")
    if parts.scheme == "http" and host in LOCAL_HOSTS:  # local development server only
        return base_url.rstrip("/")
    raise ValueError("base_url must be https:// (plain http only for localhost)")


def _check_timeout(timeout: float) -> float:
    if isinstance(timeout, bool) or not isinstance(timeout, (int, float)):
        raise ValueError("timeout must be a number of seconds")
    if not (0 < float(timeout) < math.inf):
        raise ValueError("timeout must be finite and > 0")
    return float(timeout)


def user_agent(transport: str) -> str:
    return (
        f"ucitem-python/{__version__} (python {platform.python_version()}; "
        f"{platform.system().lower() or 'unknown'}) {transport}"
    )


@dataclass(frozen=True)
class Config:
    api_key: str = field(repr=False)
    base_url: str
    timeout: float
    max_retries: int
    retry_base_delay: float  # seconds; 0 in tests

    @property
    def livemode(self) -> bool:
        return self.api_key.startswith(LIVE_PREFIXES)

    @staticmethod
    def build(
        api_key: str,
        *,
        base_url: str = DEFAULT_BASE_URL,
        timeout: float = DEFAULT_TIMEOUT,
        max_retries: int = DEFAULT_MAX_RETRIES,
        retry_base_delay: float = 0.5,
    ) -> Config:
        if isinstance(max_retries, bool) or not isinstance(max_retries, int):
            raise ValueError("max_retries must be an int")
        if not 0 <= max_retries <= 10:
            raise ValueError("max_retries must be between 0 and 10")
        if retry_base_delay < 0 or not math.isfinite(retry_base_delay):
            raise ValueError("retry_base_delay must be >= 0")
        return Config(
            _check_key(api_key),
            _check_base_url(base_url),
            _check_timeout(timeout),
            max_retries,
            float(retry_base_delay),
        )


@dataclass(frozen=True)
class Planned:
    """One logical API call; every attempt sends exactly this."""

    method: str
    url: str
    path: str
    headers: Mapping[str, str] = field(repr=False)
    content: bytes | None = field(repr=False)
    idempotency_key: str | None


def _drop_none(params: Mapping[str, Any] | None) -> dict[str, Any]:
    return {k: v for k, v in (params or {}).items() if v is not None}


def plan(
    cfg: Config,
    ua: str,
    method: str,
    path: str,
    *,
    query: Mapping[str, Any] | None = None,
    body: Mapping[str, Any] | None = None,
    idempotency_key: str | None = None,
    accept: str = "application/json",
) -> Planned:
    method = method.upper()
    headers = {
        "Authorization": f"Bearer {cfg.api_key}",
        "Accept": accept,
        "User-Agent": ua,
    }
    url = cfg.base_url + path
    q = _drop_none(query)
    if q:
        url += "?" + urlencode(
            {k: str(v).lower() if isinstance(v, bool) else v for k, v in q.items()}
        )
    content: bytes | None = None
    key: str | None = None
    if method == "POST":
        if idempotency_key is not None:
            if not isinstance(idempotency_key, str) or not 1 <= len(idempotency_key) <= 255:
                raise ValueError("idempotency_key must be 1-255 characters")
            key = idempotency_key  # the caller's key, exactly as given
        else:
            key = f"ucitem-py-{uuid.uuid4()}"  # one per call, reused by every retry
        headers["Idempotency-Key"] = key
        headers["Content-Type"] = "application/json"
        content = json.dumps(_drop_none(body), separators=(",", ":")).encode("utf-8")
    elif idempotency_key is not None:
        raise ValueError("idempotency_key applies to POST requests only")
    return Planned(method, url, path, headers, content, key)


def retry_delay(cfg: Config, attempt: int, retry_after: float | None) -> float:
    """Seconds to wait before retry number ``attempt`` (1-based)."""
    if retry_after is not None:
        return min(max(retry_after, 0.0), MAX_RETRY_AFTER)
    base = min(cfg.retry_base_delay * (2.0 ** (attempt - 1)), MAX_RETRY_DELAY)
    return base * (0.75 + random.random() / 4)  # noqa: S311 - jitter, not crypto


def _retry_after(headers: Mapping[str, str]) -> float | None:
    raw = headers.get("retry-after")
    if raw is None:
        return None
    try:
        value = float(raw)
    except ValueError:
        return None
    return value if math.isfinite(value) else None


def should_retry_status(status: int, body: Any) -> bool:
    if status in RETRY_STATUSES or status == 429:
        return True
    if status == 409 and isinstance(body, dict):
        err = body.get("error")
        return isinstance(err, dict) and err.get("code") == "idempotency_request_in_progress"
    return False


def decode(content: bytes) -> Any:
    try:
        return json.loads(content.decode("utf-8")) if content else None
    except (UnicodeDecodeError, json.JSONDecodeError):
        return None


@dataclass(frozen=True)
class Outcome:
    """The decoded result of one attempt."""

    status: int
    body: Any
    headers: Mapping[str, str]

    @property
    def request_id(self) -> str | None:
        return self.headers.get("request-id")

    @property
    def retry_after(self) -> float | None:
        return _retry_after(self.headers)


def finish(p: Planned, out: Outcome, attempts: int) -> UCItemObject:
    """Success → object with ``last_response``; error → raise the mapped exception."""
    log.debug(
        "ucitem %s %s -> %s (request_id=%s, attempts=%s)",
        p.method,
        p.path,
        out.status,
        out.request_id,
        attempts,
    )
    if 200 <= out.status < 300 and isinstance(out.body, dict):
        obj = wrap(out.body)
        obj.last_response = ResponseMeta(
            http_status=out.status,
            request_id=out.request_id,
            idempotency_key=p.idempotency_key,
            idempotent_replayed=out.headers.get("idempotent-replayed") == "true",
            attempts=attempts,
        )
        return obj  # type: ignore[no-any-return]
    raise errors.from_response(
        out.status,
        out.body,
        request_id=out.request_id,
        idempotency_key=p.idempotency_key,
        retry_after=out.retry_after,
    )


def finish_bytes(p: Planned, out: Outcome, content: bytes, attempts: int) -> bytes:
    """A binary success (the receipt PDF) → its bytes; error → the mapped exception."""
    log.debug("ucitem %s %s -> %s (request_id=%s)", p.method, p.path, out.status, out.request_id)
    if 200 <= out.status < 300:
        return content
    raise errors.from_response(
        out.status,
        out.body,
        request_id=out.request_id,
        idempotency_key=p.idempotency_key,
        retry_after=out.retry_after,
    )


def _cause(exc: BaseException) -> str:
    """The underlying network cause (e.g. ``[Errno 111] Connection refused``), bounded."""
    inner: BaseException = exc
    for _ in range(10):  # bounded: exception chains can be long
        nxt = inner.__cause__ or inner.__context__
        if nxt is None:
            break
        inner = nxt
    return (str(inner) or type(inner).__name__)[:200]


def connection_error(p: Planned, exc: Exception, *, timeout: bool) -> errors.APIConnectionError:
    cls = errors.APITimeoutError if timeout else errors.APIConnectionError
    what = "timed out" if timeout else f"failed ({type(exc).__name__}: {_cause(exc)})"
    return cls(f"Request to {p.method} {p.path} {what}.", idempotency_key=p.idempotency_key)
