# ucitem — Node.js / TypeScript SDK

Thin client for the UCITEM API v1. Node ≥ 18, **no runtime dependencies** (global `fetch`,
`node:crypto`). ESM and CommonJS builds, TypeScript types included.

```bash
npm install ucitem
```

```ts
import { UCItem, Webhook } from "ucitem";

const client = new UCItem("ucitem_test_...");
const order = await client.orders.create({
  description: "Pro, 1 month",
  line_items: [{ description: "Pro, 1 month", quantity: 1, unit_amount: 5_000_000 }],
  customer_external_ref: "tg_123456",
  payment: { return_url: "https://t.me/my_bot" },
});
let pi = order.latest_payment_intent!;
if (pi.status === "creating") pi = await client.paymentIntents.waitUntilReady(pi.id);
console.log(pi.checkout_url);

// webhook handler: verify the RAW body, then parse
const event = Webhook.constructEvent(rawBody, req.headers["ucitem-signature"], "ucitem_whs_...");
```

* Every POST sends an `Idempotency-Key`: yours (`{ idempotencyKey }`) or a random one made once
  per call; retries (network errors, timeouts, 429, 409 in-progress, 5xx) reuse it.
* Errors: `InvalidRequestError` (`NotFoundError`), `AuthenticationError`,
  `PermissionDeniedError`, `StateError` (`IdempotencyError`), `RateLimitError`, `APIError`,
  `APIConnectionError` (`APITimeoutError`), each with `httpStatus`, `type`, `code`, `param`,
  `requestId`.
* Returned objects have a non-enumerable `lastResponse` (`requestId`, `idempotencyKey`,
  `idempotentReplayed`, `attempts`).
* TLS is verified by Node; per-attempt timeout 30 s; the key is never in `inspect`, JSON or
  errors.

Full guide: `docs/developers/node.md`.
