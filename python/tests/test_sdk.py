"""Unit tests of the Python SDK with a mock transport (no server, no Django)."""

from __future__ import annotations

import asyncio
import json
import logging
import pickle
from collections.abc import Callable
from pathlib import Path
from typing import Any

import httpx
import pytest

import ucitem
from ucitem import _core

KEY = "sk_test_unit_0123456789abcdef"
# The shared vectors: contract-tests/ at the top of this repository or of the public SDK one.
VECTORS = json.loads(
    next(
        p / "contract-tests" / "webhook-vectors.json"
        for p in Path(__file__).resolve().parents
        if (p / "contract-tests" / "webhook-vectors.json").is_file()
    ).read_text()
)


def order_body(**kw: Any) -> dict[str, Any]:
    return {"object": "order", "id": "ord_1", "status": "open", "latest_payment_intent": None, **kw}


class Recorder:
    def __init__(self, *responses: Callable[[httpx.Request], httpx.Response]) -> None:
        self.responses = list(responses)
        self.requests: list[httpx.Request] = []

    def __call__(self, request: httpx.Request) -> httpx.Response:
        self.requests.append(request)
        step = self.responses.pop(0) if len(self.responses) > 1 else self.responses[0]
        return step(request)


def ok(body: dict[str, Any], status: int = 200, **headers: str) -> Any:
    return lambda req: httpx.Response(status, json=body, headers={"Request-Id": "req_1", **headers})


def err(status: int, etype: str, code: str, **headers: str) -> Any:
    body = {
        "error": {"type": etype, "code": code, "message": "m", "param": "p", "request_id": "req_e"}
    }
    return lambda req: httpx.Response(status, json=body, headers=headers)


def boom(exc: type[Exception], message: str = "down") -> Any:
    def raise_(req: httpx.Request) -> httpx.Response:
        raise exc(message, request=req)  # type: ignore[call-arg]

    return raise_


def client(rec: Recorder, **kw: Any) -> ucitem.UCItem:
    http = httpx.Client(transport=httpx.MockTransport(rec))
    return ucitem.UCItem(KEY, retry_base_delay=0, http_client=http, **kw)


def aclient(rec: Recorder, **kw: Any) -> ucitem.AsyncUCItem:
    http = httpx.AsyncClient(transport=httpx.MockTransport(rec))
    return ucitem.AsyncUCItem(KEY, retry_base_delay=0, http_client=http, **kw)


LINES = [{"description": "Pro", "quantity": 1, "unit_amount": 5_000_000}]


# ------------------------------------------------------------------ idempotency and retries


def test_generated_key_is_reused_on_every_retry() -> None:
    rec = Recorder(
        boom(httpx.ConnectError),
        err(503, "api_error", "provider_unavailable"),
        ok(order_body(), 201),
    )
    o = client(rec).orders.create(description="Pro", line_items=LINES)
    keys = [r.headers["Idempotency-Key"] for r in rec.requests]
    assert len(keys) == 3 and len(set(keys)) == 1 and keys[0].startswith("ucitem-py-")
    assert len({r.content for r in rec.requests}) == 1  # byte-identical retries
    assert o.last_response.attempts == 3 and o.last_response.idempotency_key == keys[0]


def test_caller_key_is_used_exactly() -> None:
    rec = Recorder(err(500, "api_error", "internal_error"), ok(order_body(), 201))
    client(rec).orders.create(description="Pro", line_items=LINES, idempotency_key="my key/1")
    assert [r.headers["Idempotency-Key"] for r in rec.requests] == ["my key/1", "my key/1"]


def test_each_call_gets_a_fresh_key() -> None:
    rec = Recorder(ok(order_body(), 201))
    c = client(rec)
    c.orders.create(description="Pro", line_items=LINES)
    c.orders.create(description="Pro", line_items=LINES)
    assert rec.requests[0].headers["Idempotency-Key"] != rec.requests[1].headers["Idempotency-Key"]


@pytest.mark.parametrize(
    ("status", "etype", "code"),
    [
        (400, "invalid_request_error", "parameter_invalid"),
        (401, "authentication_error", "api_key_invalid"),
        (403, "permission_error", "risk_blocked"),
        (404, "invalid_request_error", "resource_missing"),
        (409, "state_error", "idempotency_key_reused"),
        (409, "state_error", "invalid_state_transition"),
        (422, "invalid_request_error", "amount_too_large"),
    ],
)
def test_other_4xx_are_never_retried(status: int, etype: str, code: str) -> None:
    rec = Recorder(err(status, etype, code))
    with pytest.raises(ucitem.APIError) as exc:
        client(rec).orders.create(description="Pro", line_items=LINES)
    assert len(rec.requests) == 1
    e = exc.value
    assert (e.http_status, e.type, e.code, e.param, e.request_id) == (
        status,
        etype,
        code,
        "p",
        "req_e",
    )


def test_in_progress_and_429_are_retried_with_retry_after(monkeypatch: Any) -> None:
    slept: list[float] = []
    monkeypatch.setattr(ucitem._client.time, "sleep", slept.append)
    rec = Recorder(
        err(409, "state_error", "idempotency_request_in_progress"),
        err(429, "rate_limit_error", "rate_limited", **{"Retry-After": "7"}),
        ok(order_body(), 201, **{"Idempotent-Replayed": "true"}),
    )
    o = client(rec).orders.create(description="Pro", line_items=LINES)
    assert len(rec.requests) == 3 and slept[1] == 7.0
    assert o.last_response.idempotent_replayed is True


def test_retries_stop_at_max_retries() -> None:
    rec = Recorder(err(503, "api_error", "provider_unavailable"))
    with pytest.raises(ucitem.APIError) as exc:
        client(rec, max_retries=1).payment_intents.create(order="ord_1", return_url="https://x")
    assert len(rec.requests) == 2 and exc.value.code == "provider_unavailable"
    rec0 = Recorder(err(503, "api_error", "provider_unavailable"))
    with pytest.raises(ucitem.APIError):
        client(rec0, max_retries=0).orders.retrieve("ord_1")
    assert len(rec0.requests) == 1


def test_get_and_delete_are_retried_and_carry_no_key() -> None:
    rec = Recorder(boom(httpx.ReadTimeout), ok({"object": "webhook_endpoint", "id": "we_1"}))
    c = client(rec)
    c.webhook_endpoints.delete("we_1")
    assert len(rec.requests) == 2 and "Idempotency-Key" not in rec.requests[0].headers
    with pytest.raises(ValueError):
        c.orders._call("GET", "/v1/orders", idempotency_key="x")


def test_connection_errors_and_timeouts_map_after_retries() -> None:
    with pytest.raises(ucitem.APITimeoutError) as t:
        client(Recorder(boom(httpx.ReadTimeout))).orders.list()
    with pytest.raises(ucitem.APIConnectionError) as c:
        client(Recorder(boom(httpx.ConnectError))).orders.list()
    assert "down" not in str(t.value) and "GET /v1/orders" in str(c.value)
    assert c.value.__cause__ is None and c.value.__suppress_context__


def test_connection_error_names_the_network_cause() -> None:
    """CI diagnostics (W8 GitHub run): the message carries the underlying cause, bounded."""
    with pytest.raises(ucitem.APIConnectionError) as c:
        client(Recorder(boom(httpx.ConnectError, "[Errno 111] Connection refused"))).orders.list()
    assert "ConnectError: [Errno 111] Connection refused" in str(c.value)


def test_non_json_error_is_api_error() -> None:
    rec = Recorder(lambda req: httpx.Response(502, text="<html>bad gateway</html>"))
    with pytest.raises(ucitem.APIError) as exc:
        client(rec, max_retries=0).orders.list()
    assert exc.value.http_status == 502 and exc.value.code is None


def test_error_classes() -> None:
    cases = {
        (404, "invalid_request_error", "resource_missing"): ucitem.NotFoundError,
        (409, "state_error", "idempotency_key_reused"): ucitem.IdempotencyError,
        (409, "state_error", "order_not_open"): ucitem.StateError,
        (401, "authentication_error", "api_key_revoked"): ucitem.AuthenticationError,
        (403, "permission_error", "live_disabled"): ucitem.PermissionDeniedError,
        (422, "invalid_request_error", "amount_too_large"): ucitem.InvalidRequestError,
    }
    for (status, etype, code), cls in cases.items():
        with pytest.raises(cls):
            client(Recorder(err(status, etype, code))).orders.list()
    with pytest.raises(ucitem.RateLimitError) as rl:
        client(
            Recorder(err(429, "rate_limit_error", "rate_limited", **{"Retry-After": "3"})),
            max_retries=0,
        ).orders.list()
    assert rl.value.retry_after == 3.0


# ------------------------------------------------------------------ requests


def test_request_shape_user_agent_and_query() -> None:
    rec = Recorder(ok({"object": "list", "data": [order_body()], "has_more": False}))
    page = client(rec).orders.list(limit=5, status="open", customer=None)
    r = rec.requests[0]
    assert r.url.path == "/v1/orders" and dict(r.url.params) == {"limit": "5", "status": "open"}
    assert r.headers["Authorization"] == f"Bearer {KEY}"
    assert r.headers["User-Agent"].startswith(f"ucitem-python/{ucitem.__version__} (python ")
    assert page.data[0].status == "open" and page.has_more is False


def test_ids_are_path_escaped_and_bodies_drop_none() -> None:
    rec = Recorder(ok({"object": "refund", "id": "re_1"}, 201))
    c = client(rec)
    c.refunds.create(payment_intent="pi_1")
    assert json.loads(rec.requests[0].content) == {"payment_intent": "pi_1"}
    rec2 = Recorder(ok(order_body()))
    client(rec2).orders.retrieve("ord_1/../x?y")
    assert rec2.requests[0].url.raw_path == b"/v1/orders/ord_1%2F..%2Fx%3Fy"
    with pytest.raises(ValueError):
        c.orders.retrieve("")


def test_events_created_filters() -> None:
    rec = Recorder(ok({"object": "list", "data": [], "has_more": False}))
    client(rec).events.list(type="payment_intent.succeeded", created_gte="2026-10-01T00:00:00Z")
    assert rec.requests[0].url.params["created[gte]"] == "2026-10-01T00:00:00Z"


# ------------------------------------------------------------------ safety


def test_configuration_is_validated() -> None:
    for bad in ["", "pk_test_x", "whsec_x", None]:
        with pytest.raises(ValueError) as exc:
            ucitem.UCItem(bad)  # type: ignore[arg-type]
        assert "whsec_x" not in str(exc.value)
    for url in ["http://api.ucitem.com", "ftp://x", "https://"]:
        with pytest.raises(ValueError):
            ucitem.UCItem(KEY, base_url=url)
    ucitem.UCItem(KEY, base_url="http://localhost:8000").close()  # local dev only
    for key, live in [("ucitem_test_x", False), ("ucitem_live_x", True), ("sk_live_x", True)]:
        client = ucitem.UCItem(key)
        assert client.livemode is live
        client.close()
    with pytest.raises(ValueError, match="ucitem_test_"):
        ucitem.UCItem("whsec_x")
    for t in [0, -1, float("inf"), float("nan"), None, True]:
        with pytest.raises(ValueError):
            ucitem.UCItem(KEY, timeout=t)  # type: ignore[arg-type]
    with pytest.raises(ValueError):
        ucitem.UCItem(KEY, max_retries=11)


def test_the_key_never_leaks(caplog: Any) -> None:
    caplog.set_level(logging.DEBUG, logger="ucitem")
    c = client(Recorder(err(401, "authentication_error", "api_key_invalid")))
    with pytest.raises(ucitem.AuthenticationError) as exc:
        c.orders.list()
    texts = [
        repr(c),
        str(c._cfg),
        repr(exc.value),
        str(exc.value),
        caplog.text,
        repr(_core.plan(c._cfg, "ua", "POST", "/v1/x", body={})),
    ]
    assert all(KEY not in t for t in texts)
    with pytest.raises(TypeError):
        pickle.dumps(c)
    assert c.livemode is False and "mode=test" in repr(c)


def test_default_transport_verifies_tls_and_has_finite_timeouts() -> None:
    c = ucitem.UCItem(KEY)
    pool = c._http._transport._pool  # type: ignore[attr-defined]
    assert pool._ssl_context.verify_mode.name == "CERT_REQUIRED"
    t = c._http.timeout
    assert all(v is not None and v > 0 for v in (t.connect, t.read, t.write, t.pool))
    c.close()


# ------------------------------------------------------------------ async


def test_async_client_same_rules() -> None:
    rec = Recorder(boom(httpx.ConnectError), ok(order_body(), 201))

    async def go() -> Any:
        async with aclient(rec) as c:
            o = await c.orders.create(description="Pro", line_items=LINES)
            with pytest.raises(ucitem.NotFoundError):
                c2 = aclient(Recorder(err(404, "invalid_request_error", "resource_missing")))
                await c2.orders.retrieve("ord_x")
            return o

    o = asyncio.run(go())
    keys = {r.headers["Idempotency-Key"] for r in rec.requests}
    assert len(rec.requests) == 2 and len(keys) == 1 and o.id == "ord_1"
    assert "asyncio" in rec.requests[0].headers["User-Agent"]


def test_wait_until_ready_polls_creating() -> None:
    states = iter(["creating", "creating", "requires_payment"])
    rec = Recorder(
        lambda req: httpx.Response(200, json={"object": "payment_intent", "status": next(states)})
    )
    pi = client(rec).payment_intents.wait_until_ready("pi_1", interval=0)
    assert pi.status == "requires_payment" and len(rec.requests) == 3

    states2 = iter(["creating", "succeeded"])
    rec2 = Recorder(
        lambda req: httpx.Response(200, json={"object": "payment_intent", "status": next(states2)})
    )
    pi2 = asyncio.run(aclient(rec2).payment_intents.wait_until_ready("pi_1", interval=0))
    assert pi2.status == "succeeded"


def test_receipt_returns_the_pdf_bytes_and_maps_errors() -> None:
    pdf = b"%PDF-1.7 receipt"
    rec = Recorder(
        err(503, "api_error", "provider_unavailable"),
        lambda req: httpx.Response(200, content=pdf, headers={"Content-Type": "application/pdf"}),
    )
    assert client(rec).payment_intents.receipt("pi_1") == pdf
    assert [r.url.path for r in rec.requests] == ["/v1/payment_intents/pi_1/receipt"] * 2
    assert rec.requests[0].headers["Accept"] == "application/pdf"
    assert "Idempotency-Key" not in rec.requests[0].headers

    rec2 = Recorder(err(409, "state_error", "receipt_not_ready"))
    with pytest.raises(ucitem.StateError) as e:
        client(rec2).refunds.receipt("re_1")
    assert e.value.code == "receipt_not_ready" and len(rec2.requests) == 1
    assert rec2.requests[0].url.path == "/v1/refunds/re_1/receipt"

    rec3 = Recorder(lambda req: httpx.Response(200, content=pdf))
    assert asyncio.run(aclient(rec3).refunds.receipt("re_1")) == pdf
    assert asyncio.run(aclient(rec3).payment_intents.receipt("pi_1")) == pdf


# ------------------------------------------------------------------ webhooks (AC-06)


@pytest.mark.parametrize("tolerance", [float("nan"), float("inf"), -1, True, "300"])
def test_webhook_rejects_invalid_replay_tolerance(tolerance: Any) -> None:
    body = b"{}"
    header = "t=1,v1=" + ucitem.Webhook.compute_signature(body, "whsec_x", 1)
    with pytest.raises(ValueError, match="tolerance"):
        ucitem.Webhook.verify_header(body, header, "whsec_x", tolerance=tolerance)


@pytest.mark.parametrize("v", VECTORS["vectors"], ids=lambda v: v["name"])
def test_shared_webhook_vectors(v: dict[str, Any]) -> None:
    body = v.get("body", VECTORS["body"])
    secret = v.get("secret", VECTORS["secret"])
    try:
        event = ucitem.Webhook.construct_event(body.encode(), v["header"], secret, now=v["now"])
    except ucitem.SignatureVerificationError as exc:
        assert exc.reason == v["expect"]
    else:
        assert v["expect"] == "ok"
        assert event.type == "payment_intent.succeeded" and event.data.object.id.startswith("pi_")


def test_replay_ten_minutes_later_is_rejected_with_the_real_clock() -> None:
    import time

    t = int(time.time()) - 600
    header = f"t={t},v1={ucitem.Webhook.compute_signature(VECTORS['body'], 'whsec_x', t)}"
    with pytest.raises(ucitem.SignatureVerificationError) as exc:
        ucitem.Webhook.construct_event(VECTORS["body"], header, "whsec_x")
    assert exc.value.reason == "timestamp_outside_tolerance"
    fresh = int(time.time())
    header = f"t={fresh},v1={ucitem.Webhook.compute_signature(VECTORS['body'], 'whsec_x', fresh)}"
    assert ucitem.Webhook.construct_event(VECTORS["body"], header, "whsec_x").object == "event"


def test_webhook_payload_rules() -> None:
    t = VECTORS["vectors"][0]["now"]
    sig = ucitem.Webhook.compute_signature(b"[1]", "whsec_x", t)
    with pytest.raises(ucitem.SignatureVerificationError) as exc:
        ucitem.Webhook.construct_event(b"[1]", f"t={t},v1={sig}", "whsec_x", now=t)
    assert exc.value.reason == "malformed_payload"
    with pytest.raises(TypeError):
        ucitem.Webhook.construct_event({"a": 1}, "t=1,v1=" + "0" * 64, "whsec_x")  # type: ignore
    with pytest.raises(ValueError):
        ucitem.Webhook.verify_header(b"{}", "t=1,v1=" + "0" * 64, "")


def test_base_url_from_the_environment(monkeypatch: Any) -> None:
    monkeypatch.setenv("UCITEM_API_BASE", "http://localhost:8000/")
    c = ucitem.UCItem(KEY)
    assert c.base_url == "http://localhost:8000"
    assert (
        ucitem.UCItem(KEY, base_url="https://api.example.uz").base_url == "https://api.example.uz"
    )
    monkeypatch.setenv("UCITEM_API_BASE", "http://evil.example")
    with pytest.raises(ValueError):
        ucitem.UCItem(KEY)  # the same https rule applies
    monkeypatch.delenv("UCITEM_API_BASE")
    assert ucitem.UCItem(KEY).base_url == "https://api.ucitem.com"
