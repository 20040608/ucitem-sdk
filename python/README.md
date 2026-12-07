# ucitem — Python SDK

Thin client for the UCITEM API v1. Python ≥ 3.10, one dependency (`httpx`).

```bash
pip install ucitem
```

```python
import ucitem

client = ucitem.UCItem("ucitem_test_...")  # or AsyncUCItem for asyncio
order = client.orders.create(
    description="Pro, 1 month",
    line_items=[{"description": "Pro, 1 month", "quantity": 1, "unit_amount": 5_000_000}],
    customer_external_ref="tg_123456",
    payment={"return_url": "https://t.me/my_bot"},
)
pi = order.latest_payment_intent
if pi.status == "creating":  # 202: provider still answering
    pi = client.payment_intents.wait_until_ready(pi.id)
print(pi.checkout_url)
```

Webhooks — verify the raw body, then parse:

```python
event = ucitem.Webhook.construct_event(raw_body, headers["UCITEM-Signature"], "ucitem_whs_...")
if event.type == "payment_intent.succeeded":
    ...  # dedupe on event.id, then grant access
```

* Every POST sends an `Idempotency-Key`: yours (`idempotency_key=`) or a random one made once
  per call. Retries (connection errors, timeouts, 429, 409 in-progress, 5xx) reuse that key.
* Errors: `InvalidRequestError` (`NotFoundError`), `AuthenticationError`,
  `PermissionDeniedError`, `StateError` (`IdempotencyError`), `RateLimitError`, `APIError`,
  `APIConnectionError` (`APITimeoutError`). Each has `http_status`, `type`, `code`, `param`,
  `request_id`.
* Each returned object has `.last_response` (`http_status`, `request_id`, `idempotency_key`,
  `idempotent_replayed`, `attempts`).
* TLS verification is always on; timeouts are finite (30 s default); the key never appears
  in `repr`, exceptions or logs.

Full guide: `docs/developers/python.md`.
