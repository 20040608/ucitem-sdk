"""API v1 resources. Shared by the sync and async clients: each method returns whatever the
client's request function returns (an object, or an awaitable of one)."""

from __future__ import annotations

from collections.abc import Callable, Mapping, Sequence
from typing import Any, Generic, TypeVar
from urllib.parse import quote

R = TypeVar("R")
Request = Callable[..., Any]


def _id(value: str) -> str:
    if not isinstance(value, str) or not value:
        raise ValueError("id must be a non-empty string")
    return quote(value, safe="")


class _Resource(Generic[R]):
    def __init__(self, request: Request) -> None:
        self._request = request

    def _call(self, method: str, path: str, **kw: Any) -> R:
        return self._request(method, path, **kw)  # type: ignore[no-any-return]


def _page(
    limit: int | None, starting_after: str | None, ending_before: str | None
) -> dict[str, Any]:
    return {"limit": limit, "starting_after": starting_after, "ending_before": ending_before}


class Customers(_Resource[R]):
    def create(
        self,
        *,
        external_ref: str,
        email: str | None = None,
        phone: str | None = None,
        idempotency_key: str | None = None,
    ) -> R:
        """Create, or return the existing customer with this ``external_ref`` (200)."""
        body = {"external_ref": external_ref, "email": email, "phone": phone}
        return self._call("POST", "/v1/customers", body=body, idempotency_key=idempotency_key)

    def retrieve(self, id: str) -> R:
        return self._call("GET", f"/v1/customers/{_id(id)}")

    def list(
        self,
        *,
        limit: int | None = None,
        starting_after: str | None = None,
        ending_before: str | None = None,
        external_ref: str | None = None,
    ) -> R:
        q = {**_page(limit, starting_after, ending_before), "external_ref": external_ref}
        return self._call("GET", "/v1/customers", query=q)


class Orders(_Resource[R]):
    def create(
        self,
        *,
        description: str,
        line_items: Sequence[Mapping[str, Any]],
        customer: str | None = None,
        customer_external_ref: str | None = None,
        metadata: Mapping[str, Any] | None = None,
        expires_in: int | None = None,
        payment: Mapping[str, Any] | None = None,
        idempotency_key: str | None = None,
    ) -> R:
        """``payment={"return_url": ...}`` also creates the first PaymentIntent."""
        body = {
            "description": description,
            "line_items": [dict(li) for li in line_items],
            "customer": customer,
            "customer_external_ref": customer_external_ref,
            "metadata": None if metadata is None else dict(metadata),
            "expires_in": expires_in,
            "payment": None if payment is None else dict(payment),
        }
        return self._call("POST", "/v1/orders", body=body, idempotency_key=idempotency_key)

    def retrieve(self, id: str) -> R:
        return self._call("GET", f"/v1/orders/{_id(id)}")

    def list(
        self,
        *,
        limit: int | None = None,
        starting_after: str | None = None,
        ending_before: str | None = None,
        status: str | None = None,
        customer: str | None = None,
        created_gte: str | None = None,
        created_lte: str | None = None,
    ) -> R:
        """``created_gte`` / ``created_lte``: RFC 3339 UTC, e.g. ``2026-10-15T00:00:00Z``."""
        q = {
            **_page(limit, starting_after, ending_before),
            "status": status,
            "customer": customer,
            "created[gte]": created_gte,
            "created[lte]": created_lte,
        }
        return self._call("GET", "/v1/orders", query=q)

    def cancel(self, id: str, *, idempotency_key: str | None = None) -> R:
        return self._call(
            "POST", f"/v1/orders/{_id(id)}/cancel", body={}, idempotency_key=idempotency_key
        )


class PaymentIntents(_Resource[R]):
    def create(self, *, order: str, return_url: str, idempotency_key: str | None = None) -> R:
        """201 ``requires_payment``, or 202 ``creating``: then poll ``retrieve`` (or use
        ``wait_until_ready``) until the status leaves ``creating``."""
        body = {"order": order, "return_url": return_url}
        return self._call("POST", "/v1/payment_intents", body=body, idempotency_key=idempotency_key)

    def retrieve(self, id: str) -> R:
        return self._call("GET", f"/v1/payment_intents/{_id(id)}")

    def list(
        self,
        *,
        limit: int | None = None,
        starting_after: str | None = None,
        ending_before: str | None = None,
        order: str | None = None,
        status: str | None = None,
    ) -> R:
        q = {**_page(limit, starting_after, ending_before), "order": order, "status": status}
        return self._call("GET", "/v1/payment_intents", query=q)

    def cancel(self, id: str, *, idempotency_key: str | None = None) -> R:
        return self._call(
            "POST",
            f"/v1/payment_intents/{_id(id)}/cancel",
            body={},
            idempotency_key=idempotency_key,
        )


class Refunds(_Resource[R]):
    def create(
        self,
        *,
        payment_intent: str,
        amount: int | None = None,
        reason: str | None = None,
        note: str | None = None,
        idempotency_key: str | None = None,
    ) -> R:
        """``amount`` defaults to everything still refundable."""
        body = {"payment_intent": payment_intent, "amount": amount, "reason": reason, "note": note}
        return self._call("POST", "/v1/refunds", body=body, idempotency_key=idempotency_key)

    def retrieve(self, id: str) -> R:
        return self._call("GET", f"/v1/refunds/{_id(id)}")

    def list(
        self,
        *,
        limit: int | None = None,
        starting_after: str | None = None,
        ending_before: str | None = None,
        payment_intent: str | None = None,
    ) -> R:
        q = {**_page(limit, starting_after, ending_before), "payment_intent": payment_intent}
        return self._call("GET", "/v1/refunds", query=q)


class Events(_Resource[R]):
    def retrieve(self, id: str) -> R:
        return self._call("GET", f"/v1/events/{_id(id)}")

    def list(
        self,
        *,
        limit: int | None = None,
        starting_after: str | None = None,
        ending_before: str | None = None,
        type: str | None = None,
        created_gte: str | None = None,
        created_lte: str | None = None,
    ) -> R:
        q = {
            **_page(limit, starting_after, ending_before),
            "type": type,
            "created[gte]": created_gte,
            "created[lte]": created_lte,
        }
        return self._call("GET", "/v1/events", query=q)


class WebhookEndpoints(_Resource[R]):
    def create(
        self,
        *,
        url: str,
        enabled_events: Sequence[str],
        description: str | None = None,
        idempotency_key: str | None = None,
    ) -> R:
        """The response carries ``secret`` (``ucitem_whs_…``) once: store it now."""
        body = {"url": url, "enabled_events": list(enabled_events), "description": description}
        return self._call(
            "POST", "/v1/webhook_endpoints", body=body, idempotency_key=idempotency_key
        )

    def retrieve(self, id: str) -> R:
        return self._call("GET", f"/v1/webhook_endpoints/{_id(id)}")

    def list(
        self,
        *,
        limit: int | None = None,
        starting_after: str | None = None,
        ending_before: str | None = None,
    ) -> R:
        return self._call(
            "GET", "/v1/webhook_endpoints", query=_page(limit, starting_after, ending_before)
        )

    def delete(self, id: str) -> R:
        """Disables the endpoint (nothing is deleted)."""
        return self._call("DELETE", f"/v1/webhook_endpoints/{_id(id)}")

    def rotate_secret(self, id: str, *, idempotency_key: str | None = None) -> R:
        """New secret in the response; the old one stays valid for 24 h."""
        return self._call(
            "POST",
            f"/v1/webhook_endpoints/{_id(id)}/rotate_secret",
            body={},
            idempotency_key=idempotency_key,
        )
