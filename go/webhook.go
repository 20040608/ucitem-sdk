package ucitem

import (
	"crypto/hmac"
	"crypto/sha256"
	"encoding/hex"
	"errors"
	"regexp"
	"strconv"
	"strings"
	"time"
)

// SignatureHeader is the webhook signature header:
//
//	UCITEM-Signature: t=<unix seconds>,v1=<hex HMAC-SHA256(secret, "{t}.{raw_body}")>[,v1=...]
const SignatureHeader = "UCITEM-Signature"

// DefaultTolerance is how far (seconds) a signature timestamp may be from now.
const DefaultTolerance = 300

var (
	hex64  = regexp.MustCompile(`^[0-9a-f]{64}$`)
	digits = regexp.MustCompile(`^[0-9]{1,15}$`)
)

// WebhookOptions: Tolerance in seconds (default 300); Now for tests (unix seconds).
type WebhookOptions struct {
	Tolerance *int
	Now       *int64
}

func sigErr(reason, msg string) *Error {
	return &Error{Kind: ErrSignature, Message: msg, Code: reason, Reason: reason}
}

// ComputeSignature is the hex HMAC-SHA256 of "{timestamp}.{raw_body}" (for your own tests).
func ComputeSignature(payload []byte, secret string, timestamp int64) string {
	m := hmac.New(sha256.New, []byte(secret))
	m.Write([]byte(strconv.FormatInt(timestamp, 10) + "."))
	m.Write(payload)
	return hex.EncodeToString(m.Sum(nil))
}

// VerifyHeader returns an ErrSignature error unless the header is valid for the raw payload.
// Any v1 may match (two are sent while a secret rotates). Checks run in this order and the
// first failure is the Reason: malformed_header, no_valid_signature,
// timestamp_outside_tolerance.
func VerifyHeader(payload []byte, header, secret string, opts *WebhookOptions) error {
	if secret == "" {
		return errors.New("ucitem: the endpoint signing secret is required")
	}
	tolerance := DefaultTolerance
	if opts != nil && opts.Tolerance != nil {
		tolerance = *opts.Tolerance
	}
	if tolerance < 0 {
		return errors.New("ucitem: tolerance must be >= 0")
	}
	if header == "" || len(header) > 4096 {
		return sigErr("malformed_header", "Missing or oversized header.")
	}
	var t int64 = -1
	var sigs []string
	for _, part := range strings.Split(header, ",") {
		k, v, found := strings.Cut(strings.TrimSpace(part), "=")
		if !found || k == "" {
			return sigErr("malformed_header", "Header item without '='.")
		}
		switch k {
		case "t":
			if t != -1 || !digits.MatchString(v) {
				return sigErr("malformed_header", "Bad or repeated t=.")
			}
			t, _ = strconv.ParseInt(v, 10, 64)
		case "v1":
			if !hex64.MatchString(v) {
				return sigErr("malformed_header", "v1= is not 64 hex.")
			}
			sigs = append(sigs, v)
		}
	}
	if t == -1 || len(sigs) == 0 {
		return sigErr("malformed_header", "Header needs t= and v1=.")
	}
	expected := []byte(ComputeSignature(payload, secret, t))
	ok := false
	for _, s := range sigs { // no early exit: every candidate is compared in constant time
		if hmac.Equal(expected, []byte(s)) {
			ok = true
		}
	}
	if !ok {
		return sigErr("no_valid_signature", "No v1 signature matches.")
	}
	now := time.Now().Unix()
	if opts != nil && opts.Now != nil {
		now = *opts.Now
	}
	d := now - t
	if d < 0 {
		d = -d
	}
	if d > int64(tolerance) {
		return sigErr("timestamp_outside_tolerance", "Timestamp is more than "+strconv.Itoa(tolerance)+" s from now.")
	}
	return nil
}

// ConstructEvent verifies the raw body, then parses it:
//
//	raw, _ := io.ReadAll(r.Body)
//	event, err := ucitem.ConstructEvent(raw, r.Header.Get(ucitem.SignatureHeader), secret, nil)
//
// Dedupe on event.ID() as well: a valid signature proves who sent it, not that it is new.
func ConstructEvent(payload []byte, header, secret string, opts *WebhookOptions) (*Object, error) {
	if err := VerifyHeader(payload, header, secret, opts); err != nil {
		return nil, err
	}
	var m map[string]any
	if err := decodeJSON(payload, &m); err != nil || m == nil {
		return nil, sigErr("malformed_payload", "Body is not JSON.")
	}
	if m["object"] != "event" {
		return nil, sigErr("malformed_payload", "Body is not an event.")
	}
	return newObject(m), nil
}
