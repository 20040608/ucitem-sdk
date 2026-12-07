# Ucitem — .NET SDK

Client for the UCITEM API v1. `netstandard2.0` (.NET 6/8+, .NET Framework 4.6.2+),
**no dependencies**, async with `CancellationToken`. Thread-safe: create one client and
reuse it.

```bash
dotnet add package Ucitem
```

```csharp
var client = new UCItem(Environment.GetEnvironmentVariable("UCITEM_API_KEY")!);
var order = await client.Orders.CreateAsync(new
{
    description = "Pro, 1 month",
    line_items = new[] { new { description = "Pro, 1 month", quantity = 1, unit_amount = 5_000_000 } },
    payment = new { return_url = "https://t.me/my_bot" },
});
Console.WriteLine(order.GetObject("latest_payment_intent")!.GetString("checkout_url"));

// webhook: verify the RAW body, then use the event
var ev = Webhook.ConstructEvent(rawBody, request.Headers[Webhook.Header], secret);
```

* Parameters: an anonymous object or an `IDictionary<string, object?>`.
* Every POST sends an `Idempotency-Key`: yours (`new RequestOptions { IdempotencyKey = "…" }`)
  or a random one made once per call; retries reuse it.
* Exceptions: `InvalidRequestException` (`NotFoundException`), `AuthenticationException`,
  `PermissionDeniedException`, `StateException` (`IdempotencyException`),
  `RateLimitException`, `ApiException`, `ApiConnectionException` (`ApiTimeoutException`),
  `SignatureVerificationException`; each has `HttpStatus`, `Type`, `Code`, `Param`,
  `RequestId`.
* `UCItemObject` keeps the API's JSON: `GetString`, `GetLong`, `GetBool`, `GetObject`,
  `GetList`, `Id`, `ToDictionary`, `ToJson`; `LastResponse` has `RequestId`,
  `IdempotencyKey`, `Attempts`.
* No redirects are followed; the key never appears in `ToString()` or errors.

Guide: https://ucitem.com/uz/docs/dotnet/
