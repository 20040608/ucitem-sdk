"""``UCItem`` (sync) and ``AsyncUCItem`` (asyncio), both on httpx with TLS verification on."""

from __future__ import annotations

import asyncio
import time
from collections.abc import Awaitable, Callable, Mapping
from typing import Any

import httpx

from . import _core
from ._object import UCItemObject
from ._resources import (
    Customers,
    Events,
    Orders,
    PaymentIntents,
    Refunds,
    WebhookEndpoints,
    _id,
)

PENDING_STATUSES = frozenset({"creating"})


def _timeout(seconds: float) -> httpx.Timeout:
    return httpx.Timeout(seconds, connect=min(seconds, 10.0))


def _headers(r: httpx.Response) -> Mapping[str, str]:
    return {k.lower(): v for k, v in r.headers.items()}


class _Base:
    _cfg: _core.Config

    @property
    def livemode(self) -> bool:
        return self._cfg.livemode

    @property
    def base_url(self) -> str:
        return self._cfg.base_url

    def __repr__(self) -> str:  # never the key
        mode = "live" if self._cfg.livemode else "test"
        return f"<{type(self).__name__} mode={mode} base_url={self._cfg.base_url!r}>"

    def __reduce__(self) -> Any:
        raise TypeError("UCITEM clients hold a secret key and can't be pickled")


class SyncPaymentIntents(PaymentIntents[UCItemObject]):
    def __init__(self, request: Any, pdf: Callable[[str], bytes]) -> None:
        super().__init__(request)
        self._pdf = pdf

    def receipt(self, id: str) -> bytes:
        """The buyer's receipt as PDF bytes, in the project's language; hand it to the buyer
        right after the payment. ``StateError`` ``receipt_not_ready`` until it is issued."""
        return self._pdf(f"/v1/payment_intents/{_id(id)}/receipt")

    def wait_until_ready(
        self,
        id: str,
        *,
        timeout: float = 30.0,
        interval: float = 1.0,
    ) -> UCItemObject:
        """Poll a ``creating`` PaymentIntent until it has a checkout (or ends)."""
        deadline = time.monotonic() + timeout
        while True:
            pi = self.retrieve(id)
            if pi["status"] not in PENDING_STATUSES or time.monotonic() >= deadline:
                return pi
            time.sleep(interval)


class AsyncPaymentIntents(PaymentIntents[Awaitable[UCItemObject]]):
    def __init__(self, request: Any, pdf: Callable[[str], Awaitable[bytes]]) -> None:
        super().__init__(request)
        self._pdf = pdf

    async def receipt(self, id: str) -> bytes:
        return await self._pdf(f"/v1/payment_intents/{_id(id)}/receipt")

    async def wait_until_ready(
        self,
        id: str,
        *,
        timeout: float = 30.0,
        interval: float = 1.0,
    ) -> UCItemObject:
        deadline = time.monotonic() + timeout
        while True:
            pi = await self.retrieve(id)
            if pi["status"] not in PENDING_STATUSES or time.monotonic() >= deadline:
                return pi
            await asyncio.sleep(interval)


class SyncRefunds(Refunds[UCItemObject]):
    def __init__(self, request: Any, pdf: Callable[[str], bytes]) -> None:
        super().__init__(request)
        self._pdf = pdf

    def receipt(self, id: str) -> bytes:
        """The refund receipt as PDF bytes (``receipt_not_ready`` until it is issued)."""
        return self._pdf(f"/v1/refunds/{_id(id)}/receipt")


class AsyncRefunds(Refunds[Awaitable[UCItemObject]]):
    def __init__(self, request: Any, pdf: Callable[[str], Awaitable[bytes]]) -> None:
        super().__init__(request)
        self._pdf = pdf

    async def receipt(self, id: str) -> bytes:
        return await self._pdf(f"/v1/refunds/{_id(id)}/receipt")


class UCItem(_Base):
    """Synchronous client::

    client = ucitem.UCItem("ucitem_test_…")
    order = client.orders.create(description="Pro", line_items=[...],
                                 payment={"return_url": "https://t.me/my_bot"})
    """

    def __init__(
        self,
        api_key: str,
        *,
        base_url: str | None = None,
        timeout: float = _core.DEFAULT_TIMEOUT,
        max_retries: int = _core.DEFAULT_MAX_RETRIES,
        retry_base_delay: float = 0.5,
        http_client: httpx.Client | None = None,
    ) -> None:
        self._cfg = _core.Config.build(
            api_key,
            base_url=_core.default_base_url(base_url),
            timeout=timeout,
            max_retries=max_retries,
            retry_base_delay=retry_base_delay,
        )
        self._owns_http = http_client is None
        self._http = http_client or httpx.Client(
            timeout=_timeout(self._cfg.timeout), verify=True, follow_redirects=False
        )
        self._ua = _core.user_agent(f"httpx/{httpx.__version__}")
        self.customers: Customers[UCItemObject] = Customers(self._request)
        self.orders: Orders[UCItemObject] = Orders(self._request)
        self.payment_intents = SyncPaymentIntents(self._request, self._bytes)
        self.refunds = SyncRefunds(self._request, self._bytes)
        self.events: Events[UCItemObject] = Events(self._request)
        self.webhook_endpoints: WebhookEndpoints[UCItemObject] = WebhookEndpoints(self._request)

    def _request(self, method: str, path: str, **kw: Any) -> UCItemObject:
        return self._send(method, path, **kw)  # type: ignore[return-value]

    def _bytes(self, path: str) -> bytes:
        return self._send("GET", path, accept="application/pdf")  # type: ignore[return-value]

    def _send(self, method: str, path: str, **kw: Any) -> UCItemObject | bytes:
        p = _core.plan(self._cfg, self._ua, method, path, **kw)
        binary = p.headers["Accept"] != "application/json"
        attempt = 0
        while True:
            attempt += 1
            last = attempt > self._cfg.max_retries
            try:
                r = self._http.request(
                    p.method,
                    p.url,
                    headers=p.headers,
                    content=p.content,
                    timeout=_timeout(self._cfg.timeout),
                )
            except httpx.TimeoutException as exc:
                if last:
                    raise _core.connection_error(p, exc, timeout=True) from None
                time.sleep(_core.retry_delay(self._cfg, attempt, None))
                continue
            except httpx.TransportError as exc:
                if last:
                    raise _core.connection_error(p, exc, timeout=False) from None
                time.sleep(_core.retry_delay(self._cfg, attempt, None))
                continue
            out = _core.Outcome(r.status_code, _core.decode(r.content), _headers(r))
            if not last and _core.should_retry_status(out.status, out.body):
                time.sleep(_core.retry_delay(self._cfg, attempt, out.retry_after))
                continue
            if binary:
                return _core.finish_bytes(p, out, r.content, attempt)
            return _core.finish(p, out, attempt)

    def close(self) -> None:
        if self._owns_http:
            self._http.close()

    def __enter__(self) -> UCItem:
        return self

    def __exit__(self, *exc: object) -> None:
        self.close()


class AsyncUCItem(_Base):
    """asyncio client; same resources, every call is awaited::

    async with ucitem.AsyncUCItem("ucitem_test_…") as client:
        pi = await client.payment_intents.retrieve("pi_…")
    """

    def __init__(
        self,
        api_key: str,
        *,
        base_url: str | None = None,
        timeout: float = _core.DEFAULT_TIMEOUT,
        max_retries: int = _core.DEFAULT_MAX_RETRIES,
        retry_base_delay: float = 0.5,
        http_client: httpx.AsyncClient | None = None,
    ) -> None:
        self._cfg = _core.Config.build(
            api_key,
            base_url=_core.default_base_url(base_url),
            timeout=timeout,
            max_retries=max_retries,
            retry_base_delay=retry_base_delay,
        )
        self._owns_http = http_client is None
        self._http = http_client or httpx.AsyncClient(
            timeout=_timeout(self._cfg.timeout), verify=True, follow_redirects=False
        )
        self._ua = _core.user_agent(f"httpx/{httpx.__version__} asyncio")
        self.customers: Customers[Awaitable[UCItemObject]] = Customers(self._request)
        self.orders: Orders[Awaitable[UCItemObject]] = Orders(self._request)
        self.payment_intents = AsyncPaymentIntents(self._request, self._bytes)
        self.refunds = AsyncRefunds(self._request, self._bytes)
        self.events: Events[Awaitable[UCItemObject]] = Events(self._request)
        self.webhook_endpoints: WebhookEndpoints[Awaitable[UCItemObject]] = WebhookEndpoints(
            self._request
        )

    async def _request(self, method: str, path: str, **kw: Any) -> UCItemObject:
        return await self._send(method, path, **kw)  # type: ignore[return-value]

    async def _bytes(self, path: str) -> bytes:
        return await self._send("GET", path, accept="application/pdf")  # type: ignore[return-value]

    async def _send(self, method: str, path: str, **kw: Any) -> UCItemObject | bytes:
        p = _core.plan(self._cfg, self._ua, method, path, **kw)
        binary = p.headers["Accept"] != "application/json"
        attempt = 0
        while True:
            attempt += 1
            last = attempt > self._cfg.max_retries
            try:
                r = await self._http.request(
                    p.method,
                    p.url,
                    headers=p.headers,
                    content=p.content,
                    timeout=_timeout(self._cfg.timeout),
                )
            except httpx.TimeoutException as exc:
                if last:
                    raise _core.connection_error(p, exc, timeout=True) from None
                await asyncio.sleep(_core.retry_delay(self._cfg, attempt, None))
                continue
            except httpx.TransportError as exc:
                if last:
                    raise _core.connection_error(p, exc, timeout=False) from None
                await asyncio.sleep(_core.retry_delay(self._cfg, attempt, None))
                continue
            out = _core.Outcome(r.status_code, _core.decode(r.content), _headers(r))
            if not last and _core.should_retry_status(out.status, out.body):
                await asyncio.sleep(_core.retry_delay(self._cfg, attempt, out.retry_after))
                continue
            if binary:
                return _core.finish_bytes(p, out, r.content, attempt)
            return _core.finish(p, out, attempt)

    async def aclose(self) -> None:
        if self._owns_http:
            await self._http.aclose()

    async def __aenter__(self) -> AsyncUCItem:
        return self

    async def __aexit__(self, *exc: object) -> None:
        await self.aclose()
