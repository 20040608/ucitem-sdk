# ucitem — Java / Kotlin SDK

Client for the UCITEM API v1. Java ≥ 11 (`java.net.http`), **no dependencies**; works the
same from Kotlin. Thread-safe: create one client and reuse it.

Maven:

```xml
<dependency>
  <groupId>com.ucitem</groupId>
  <artifactId>ucitem</artifactId>
  <version>0.1.0</version>
</dependency>
```

Gradle (Kotlin DSL): `implementation("com.ucitem:ucitem:0.1.0")`.

```java
UCItem client = new UCItem(System.getenv("UCITEM_API_KEY"));
UCItemObject order = client.orders().create(Map.of(
        "description", "Pro, 1 month",
        "line_items", List.of(Map.of("description", "Pro, 1 month", "quantity", 1, "unit_amount", 5_000_000)),
        "payment", Map.of("return_url", "https://t.me/my_bot")));
System.out.println(order.getObject("latest_payment_intent").getString("checkout_url"));

// webhook: verify the RAW body, then use the event
UCItemObject event = Webhook.constructEvent(rawBody, signatureHeader, secret);
```

* Every POST sends an `Idempotency-Key`: yours (`RequestOptions.idempotencyKey("…")`) or a
  random one made once per call; retries reuse it.
* Unchecked exceptions: `InvalidRequestException` (`NotFoundException`),
  `AuthenticationException`, `PermissionDeniedException`, `StateException`
  (`IdempotencyException`), `RateLimitException`, `ApiException`, `ApiConnectionException`
  (`ApiTimeoutException`), `SignatureVerificationException`; each has `getHttpStatus()`,
  `getType()`, `getCode()`, `getParam()`, `getRequestId()`.
* `UCItemObject` keeps the API's JSON: `getString`, `getLong`, `getBoolean`, `getObject`,
  `getList`, `getId`, `toMap`, `toJson`; `getLastResponse()` has `requestId`,
  `idempotencyKey`, `attempts`.
* No redirects are followed; the key never appears in `toString()` or errors.

Guide: https://ucitem.com/uz/docs/java/
