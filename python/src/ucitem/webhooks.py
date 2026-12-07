"""Webhook signature verification (UCITEM-Signature; Part 2 §4.6).

    UCITEM-Signature: t=<unix seconds>,v1=<hex HMAC-SHA256(secret, "{t}.{raw_body}")>[,v1=...]

Verify the **raw request bytes** first, parse JSON only afterwards::

    event = ucitem.Webhook.construct_event(request.body, request.headers["UCITEM-Signature"],
                                           endpoint_secret)

A signature is accepted if any ``v1`` matches (two are sent while a secret rotates) and the
timestamp is within ``tolerance`` seconds (default 300) of now. Checks run in this order and
the first failure is the ``reason``: ``malformed_header`` → ``no_valid_signature`` →
``timestamp_outside_tolerance``. Every candidate is compared in constant time.

Dedupe on the event ``id`` as well: a valid signature proves who sent it, not that it's new.
"""

from __future__ import annotations

import hashlib
import hmac
import json
import math
import re
import time
from typing import Any, Final

from ._object import UCItemObject, wrap
from .errors import SignatureVerificationError

HEADER: Final = "UCITEM-Signature"
DEFAULT_TOLERANCE: Final = 300
_HEX64: Final = re.compile(r"[0-9a-f]{64}")
_DIGITS: Final = re.compile(r"[0-9]{1,15}")

Payload = bytes | bytearray | memoryview | str


def _raw(payload: Payload) -> bytes:
    if isinstance(payload, str):
        return payload.encode("utf-8")
    if isinstance(payload, (bytes, bytearray, memoryview)):
        return bytes(payload)
    raise TypeError("payload must be the raw request body (bytes or str)")


def _parse(header: str) -> tuple[int, list[str]]:
    if not isinstance(header, str) or not header or len(header) > 4096:
        raise SignatureVerificationError("malformed_header", "Missing or oversized header.")
    t: int | None = None
    sigs: list[str] = []
    for part in header.split(","):
        key, sep, value = part.strip().partition("=")
        if not sep or not key:
            raise SignatureVerificationError("malformed_header", "Header item without '='.")
        if key == "t":
            if t is not None or not _DIGITS.fullmatch(value):
                raise SignatureVerificationError("malformed_header", "Bad or repeated t=.")
            t = int(value)
        elif key == "v1":
            if not _HEX64.fullmatch(value):
                raise SignatureVerificationError("malformed_header", "v1= is not 64 hex.")
            sigs.append(value)
        # other schemes (a future v2=) are ignored
    if t is None or not sigs:
        raise SignatureVerificationError("malformed_header", "Header needs t= and v1=.")
    return t, sigs


def compute_signature(payload: Payload, secret: str, timestamp: int) -> str:
    """Hex HMAC-SHA256 of ``"{timestamp}.{raw_body}"`` (for tests of your own handler)."""
    msg = f"{int(timestamp)}.".encode() + _raw(payload)
    return hmac.new(secret.encode("utf-8"), msg, hashlib.sha256).hexdigest()


def verify_header(
    payload: Payload,
    header: str,
    secret: str,
    *,
    tolerance: int = DEFAULT_TOLERANCE,
    now: int | None = None,
) -> None:
    """Raise ``SignatureVerificationError`` unless the header is valid for ``payload``."""
    if not secret:
        raise ValueError("the endpoint signing secret is required")
    if isinstance(tolerance, bool) or not isinstance(tolerance, (int, float)):
        raise ValueError("tolerance must be finite and >= 0")
    if not math.isfinite(tolerance) or tolerance < 0:
        raise ValueError("tolerance must be finite and >= 0")
    body = _raw(payload)
    t, sigs = _parse(header)
    expected = compute_signature(body, secret, t)
    ok = False
    for candidate in sigs:  # no early exit: every candidate is compared
        ok |= hmac.compare_digest(expected, candidate)
    if not ok:
        raise SignatureVerificationError("no_valid_signature", "No v1 signature matches.")
    current = int(time.time()) if now is None else int(now)
    if abs(current - t) > tolerance:
        raise SignatureVerificationError(
            "timestamp_outside_tolerance", f"Timestamp is more than {tolerance} s from now."
        )


def construct_event(
    payload: Payload,
    header: str,
    secret: str,
    *,
    tolerance: int = DEFAULT_TOLERANCE,
    now: int | None = None,
) -> UCItemObject:
    """Verify, then parse. Returns the event (``event.type``, ``event.data.object``)."""
    body = _raw(payload)
    verify_header(body, header, secret, tolerance=tolerance, now=now)
    try:
        parsed: Any = json.loads(body.decode("utf-8"))
    except (UnicodeDecodeError, json.JSONDecodeError):
        raise SignatureVerificationError("malformed_payload", "Body is not JSON.") from None
    if not isinstance(parsed, dict) or parsed.get("object") != "event":
        raise SignatureVerificationError("malformed_payload", "Body is not an event.")
    out = wrap(parsed)
    assert isinstance(out, UCItemObject)
    return out


class Webhook:
    """Namespace mirroring the Node SDK: ``Webhook.construct_event(...)``."""

    HEADER = HEADER
    DEFAULT_TOLERANCE = DEFAULT_TOLERANCE
    construct_event = staticmethod(construct_event)
    verify_header = staticmethod(verify_header)
    compute_signature = staticmethod(compute_signature)
