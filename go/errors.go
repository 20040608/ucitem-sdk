package ucitem

import (
	"errors"
	"fmt"
)

// Kind of an error; compare with errors.Is(err, ucitem.ErrNotFound).
type Kind struct{ name string }

func (k *Kind) Error() string { return k.name }

var (
	ErrAPI              = &Kind{"api_error"}              // any other API error (5xx, unexpected)
	ErrInvalidRequest   = &Kind{"invalid_request"}        // 400 / 404 / 422
	ErrNotFound         = &Kind{"not_found"}              // 404 resource_missing (also ErrInvalidRequest)
	ErrAuthentication   = &Kind{"authentication"}         // 401: key missing, wrong or revoked
	ErrPermissionDenied = &Kind{"permission_denied"}      // 403: frozen, live off, risk-blocked
	ErrState            = &Kind{"state"}                  // 409 state_error
	ErrIdempotency      = &Kind{"idempotency"}            // 409 idempotency_* (also ErrState)
	ErrRateLimit        = &Kind{"rate_limit"}             // 429; see Error.RetryAfter
	ErrConnection       = &Kind{"connection"}             // no answer (network, DNS, TLS)
	ErrTimeout          = &Kind{"timeout"}                // timed out (also ErrConnection)
	ErrSignature        = &Kind{"signature_verification"} // webhook signature did not verify
)

var parents = map[*Kind]*Kind{
	ErrNotFound: ErrInvalidRequest, ErrIdempotency: ErrState, ErrTimeout: ErrConnection,
}

// Error is every error the SDK returns. It never contains the API key, headers or body.
type Error struct {
	Kind           *Kind
	Message        string
	HTTPStatus     int    // 0 for connection errors
	Type           string // invalid_request_error, state_error, …
	Code           string // resource_missing, parameter_invalid, …
	Param          string
	RequestID      string
	IdempotencyKey string
	RetryAfter     float64 // seconds, for ErrRateLimit; 0 when the server gave none
	Reason         string  // for ErrSignature: malformed_header, no_valid_signature, …
}

func (e *Error) Error() string {
	head := ""
	if e.Code != "" {
		head = e.Code + ": "
	}
	tail := ""
	if e.RequestID != "" {
		tail = fmt.Sprintf(" (request_id=%s)", e.RequestID)
	}
	return "ucitem: " + head + e.Message + tail
}

// Is lets errors.Is(err, ucitem.ErrNotFound) and errors.Is(err, ucitem.ErrInvalidRequest) work.
func (e *Error) Is(target error) bool {
	k, ok := target.(*Kind)
	if !ok {
		return false
	}
	for cur := e.Kind; cur != nil; cur = parents[cur] {
		if cur == k {
			return true
		}
	}
	return false
}

// AsError returns the *ucitem.Error inside err, if any.
func AsError(err error) (*Error, bool) {
	var e *Error
	ok := errors.As(err, &e)
	return e, ok
}

func errorFromResponse(status int, body map[string]any, requestID, key string, retryAfter float64) *Error {
	errBody, _ := body["error"].(map[string]any)
	if errBody == nil {
		return &Error{Kind: ErrAPI, Message: fmt.Sprintf("Unexpected response from the API (HTTP %d).", status),
			HTTPStatus: status, Type: "api_error", RequestID: requestID, IdempotencyKey: key}
	}
	str := func(k string) string { s, _ := errBody[k].(string); return s }
	etype := str("type")
	if etype == "" {
		etype = "api_error"
	}
	code := str("code")
	kind := ErrAPI
	switch etype {
	case "invalid_request_error":
		kind = ErrInvalidRequest
		if status == 404 {
			kind = ErrNotFound
		}
	case "authentication_error":
		kind = ErrAuthentication
	case "permission_error":
		kind = ErrPermissionDenied
	case "state_error":
		kind = ErrState
		if len(code) >= 12 && code[:12] == "idempotency_" {
			kind = ErrIdempotency
		}
	case "rate_limit_error":
		kind = ErrRateLimit
	}
	rid := str("request_id")
	if rid == "" {
		rid = requestID
	}
	msg := str("message")
	if msg == "" {
		msg = fmt.Sprintf("HTTP %d", status)
	}
	e := &Error{Kind: kind, Message: msg, HTTPStatus: status, Type: etype, Code: code,
		Param: str("param"), RequestID: rid, IdempotencyKey: key}
	if kind == ErrRateLimit {
		e.RetryAfter = retryAfter
	}
	return e
}
