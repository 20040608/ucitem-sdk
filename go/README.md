# ucitem-go — Go SDK

Client for the UCITEM API v1. Go ≥ 1.21, **standard library only**. Every call takes a
`context.Context`.

```bash
go get ucitem.com/ucitem-go
```

```go
client, err := ucitem.New(os.Getenv("UCITEM_API_KEY"), nil)
order, err := client.Orders.Create(ctx, ucitem.Params{
	"description": "Pro, 1 month",
	"line_items":  []ucitem.Params{{"description": "Pro, 1 month", "quantity": 1, "unit_amount": 5_000_000}},
	"payment":     ucitem.Params{"return_url": "https://t.me/my_bot"},
}, nil)
fmt.Println(order.Object("latest_payment_intent").String("checkout_url"))

// webhook: verify the RAW body, then use the event
event, err := ucitem.ConstructEvent(body, r.Header.Get(ucitem.SignatureHeader), secret, nil)
```

* Every POST sends an `Idempotency-Key`: yours (`&ucitem.RequestOptions{IdempotencyKey: …}`)
  or a random one made once per call; retries reuse it.
* Errors are `*ucitem.Error`; branch with `errors.Is(err, ucitem.ErrNotFound)` (also
  `ErrInvalidRequest`, `ErrAuthentication`, `ErrPermissionDenied`, `ErrState`,
  `ErrIdempotency`, `ErrRateLimit`, `ErrAPI`, `ErrConnection`, `ErrTimeout`, `ErrSignature`)
  and read `HTTPStatus`, `Type`, `Code`, `Param`, `RequestID` via `ucitem.AsError(err)`.
* `*ucitem.Object` keeps the API's JSON: `String`, `Int`, `Bool`, `Object`, `List`, `ID`, or
  `Decode(&yourStruct)`; `LastResponse` has `RequestID`, `IdempotencyKey`, `Attempts`.
* No redirects are followed; the key never appears in `%v`, `%#v` or errors.

Guide: https://ucitem.com/uz/docs/go/
