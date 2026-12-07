# ucitem/ucitem — PHP SDK

Client for the UCITEM API v1. PHP ≥ 8.1 with `ext-curl` and `ext-json`, **no other
dependencies**. Works with Composer or with a plain `require`.

```bash
composer require ucitem/ucitem
```

Without Composer: download the release archive, unzip it into `ucitem-php/` and `require 'ucitem-php/autoload.php';`.

```php
$client = new Ucitem\UCItem(getenv('UCITEM_API_KEY'));
$order = $client->orders->create([
    'description' => 'Pro, 1 month',
    'line_items' => [['description' => 'Pro, 1 month', 'quantity' => 1, 'unit_amount' => 5_000_000]],
    'payment' => ['return_url' => 'https://t.me/my_bot'],
]);
echo $order->latest_payment_intent->checkout_url;

// webhook: verify the RAW body, then use the event
$event = Ucitem\Webhook::constructEvent(file_get_contents('php://input'),
    $_SERVER['HTTP_UCITEM_SIGNATURE'] ?? '', getenv('UCITEM_WEBHOOK_SECRET'));
```

* Every POST sends an `Idempotency-Key`: yours (last argument) or a random one made once per
  call; retries (network errors, timeouts, 429, 409 in-progress, 5xx) reuse it.
* Exceptions (`Ucitem\Exception\…`): `InvalidRequestException` (`NotFoundException`),
  `AuthenticationException`, `PermissionDeniedException`, `StateException`
  (`IdempotencyException`), `RateLimitException`, `ApiException`, `ApiConnectionException`
  (`ApiTimeoutException`), `SignatureVerificationException`; each has `httpStatus`, `type`,
  `errorCode`, `param`, `requestId`.
* Objects read like arrays or properties (`$pi['status']`, `$pi->status`); `lastResponse`
  holds `requestId`, `idempotencyKey`, `idempotentReplayed`, `attempts`.
* TLS is verified, redirects are not followed, the key never appears in `var_dump` or errors.

Guide: https://ucitem.com/uz/docs/php/
