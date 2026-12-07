// Package ucitem is the Go SDK for the UCITEM payments API v1.
//
//	client, err := ucitem.New(os.Getenv("UCITEM_API_KEY"), nil)
//	order, err := client.Orders.Create(ctx, ucitem.Params{
//		"description": "Pro, 1 month",
//		"line_items":  []ucitem.Params{{"description": "Pro, 1 month", "quantity": 1, "unit_amount": 5_000_000}},
//		"payment":     ucitem.Params{"return_url": "https://t.me/my_bot"},
//	}, nil)
//
// Idempotency and retries: every POST carries an Idempotency-Key (yours, exactly as given, or
// a random one made once per call); a retry re-sends the identical request with the same key,
// so a POST the server already committed is replayed, never applied twice. Retries happen on
// connection errors, timeouts, 429, 409 idempotency_request_in_progress and 500/502/503/504,
// with exponential backoff and jitter (Retry-After honoured, capped). No other 4xx is retried.
package ucitem

import (
	"bytes"
	"context"
	"crypto/rand"
	"encoding/hex"
	"encoding/json"
	"errors"
	"fmt"
	"io"
	"math"
	mrand "math/rand"
	"net"
	"net/http"
	"net/url"
	"os"
	"runtime"
	"strconv"
	"strings"
	"time"
)

// DefaultBaseURL is the production API.
const DefaultBaseURL = "https://api.ucitem.com"

const (
	maxRetryDelay = 8 * time.Second
	maxRetryAfter = 60 * time.Second
)

// Options of a client; the zero value means the defaults.
type Options struct {
	BaseURL        string         // $UCITEM_API_BASE or https://api.ucitem.com; http:// only for localhost
	Timeout        time.Duration  // per attempt, default 30 s
	MaxRetries     *int           // 0–10, default 2 (ucitem.Int(0) turns retries off)
	RetryBaseDelay *time.Duration // first wait, default 0.5 s (doubles, jittered, at most 8 s)
	HTTPClient     *http.Client   // your own (proxy, transport); its Timeout is not used
}

// RequestOptions of one call.
type RequestOptions struct {
	IdempotencyKey string // POST only; 1–255 characters, sent exactly as given
}

// Int is a helper for Options.MaxRetries.
func Int(v int) *int { return &v }

// Duration is a helper for Options.RetryBaseDelay.
func Duration(v time.Duration) *time.Duration { return &v }

// Client is safe for concurrent use.
type Client struct {
	Customers        *Customers
	Orders           *Orders
	PaymentIntents   *PaymentIntents
	Refunds          *Refunds
	Events           *Events
	WebhookEndpoints *WebhookEndpoints

	apiKey     string
	baseURL    string
	timeout    time.Duration
	maxRetries int
	retryBase  time.Duration
	http       *http.Client
	userAgent  string
}

// New makes a client. The key must be a secret key (ucitem_test_… or ucitem_live_…;
// keys issued before 2026-12-05 start sk_test_/sk_live_ and still work).
func New(apiKey string, opts *Options) (*Client, error) {
	if opts == nil {
		opts = &Options{}
	}
	if !hasAnyPrefix(apiKey, "ucitem_test_", "ucitem_live_", "sk_test_", "sk_live_") {
		return nil, errors.New("ucitem: api key must be a secret key starting with ucitem_test_ or ucitem_live_")
	}
	base := opts.BaseURL
	if base == "" {
		base = os.Getenv("UCITEM_API_BASE")
	}
	if base == "" {
		base = DefaultBaseURL
	}
	u, err := url.Parse(base)
	host := ""
	if err == nil {
		host = strings.ToLower(u.Hostname())
	}
	local := host == "localhost" || host == "127.0.0.1" || host == "::1"
	if err != nil || host == "" || !(u.Scheme == "https" || (u.Scheme == "http" && local)) {
		return nil, errors.New("ucitem: base URL must be https:// (plain http only for localhost)")
	}
	timeout := opts.Timeout
	if timeout == 0 {
		timeout = 30 * time.Second
	}
	if timeout < 0 {
		return nil, errors.New("ucitem: timeout must be > 0")
	}
	retries := 2
	if opts.MaxRetries != nil {
		retries = *opts.MaxRetries
	}
	if retries < 0 || retries > 10 {
		return nil, errors.New("ucitem: max retries must be between 0 and 10")
	}
	delay := 500 * time.Millisecond
	if opts.RetryBaseDelay != nil {
		delay = *opts.RetryBaseDelay
	}
	if delay < 0 {
		return nil, errors.New("ucitem: retry base delay must be >= 0")
	}
	hc := opts.HTTPClient
	if hc == nil {
		hc = &http.Client{}
	}
	// redirects are never followed: the key must only go to the API
	hcCopy := *hc
	hcCopy.CheckRedirect = func(*http.Request, []*http.Request) error { return http.ErrUseLastResponse }
	c := &Client{
		apiKey: apiKey, baseURL: strings.TrimRight(base, "/"), timeout: timeout,
		maxRetries: retries, retryBase: delay, http: &hcCopy,
		userAgent: fmt.Sprintf("ucitem-go/%s (%s; %s)", Version, runtime.Version(), runtime.GOOS),
	}
	c.Customers = &Customers{c}
	c.Orders = &Orders{c}
	c.PaymentIntents = &PaymentIntents{c}
	c.Refunds = &Refunds{c}
	c.Events = &Events{c}
	c.WebhookEndpoints = &WebhookEndpoints{c}
	return c, nil
}

// Livemode is true for a live key (ucitem_live_…, or an earlier sk_live_…).
func (c *Client) Livemode() bool { return hasAnyPrefix(c.apiKey, "ucitem_live_", "sk_live_") }

func hasAnyPrefix(s string, prefixes ...string) bool {
	for _, p := range prefixes {
		if strings.HasPrefix(s, p) {
			return true
		}
	}
	return false
}

// String never shows the key.
func (c *Client) String() string {
	mode := "test"
	if c.Livemode() {
		mode = "live"
	}
	return fmt.Sprintf("ucitem.Client{mode=%s base_url=%s}", mode, c.baseURL)
}

// GoString never shows the key (%#v).
func (c *Client) GoString() string { return c.String() }

func uuid4() string {
	b := make([]byte, 16)
	_, _ = rand.Read(b)
	b[6] = (b[6] & 0x0f) | 0x40
	b[8] = (b[8] & 0x3f) | 0x80
	h := hex.EncodeToString(b)
	return h[0:8] + "-" + h[8:12] + "-" + h[12:16] + "-" + h[16:20] + "-" + h[20:]
}

func dropNil(p Params) Params {
	out := Params{}
	for k, v := range p {
		if v != nil {
			out[k] = v
		}
	}
	return out
}

type answer struct {
	status  int
	header  http.Header
	body    []byte
	key     string
	attempt int
}

func (c *Client) send(ctx context.Context, method, path string, query url.Values, body Params, opts *RequestOptions, accept string) (*answer, error) {
	if ctx == nil {
		ctx = context.Background()
	}
	full := c.baseURL + path
	if len(query) > 0 {
		full += "?" + query.Encode()
	}
	key := ""
	var content []byte
	if method == http.MethodPost {
		if opts != nil && opts.IdempotencyKey != "" {
			if len(opts.IdempotencyKey) > 255 {
				return nil, errors.New("ucitem: idempotency key must be 1-255 characters")
			}
			key = opts.IdempotencyKey
		} else {
			key = "ucitem-go-" + uuid4()
		}
		var err error
		if content, err = json.Marshal(dropNil(body)); err != nil {
			return nil, fmt.Errorf("ucitem: request body: %w", err)
		}
	} else if opts != nil && opts.IdempotencyKey != "" {
		return nil, errors.New("ucitem: idempotency key applies to POST requests only")
	}
	for attempt := 1; ; attempt++ {
		status, header, raw, err := c.once(ctx, method, full, key, content, accept)
		if err != nil {
			if ctx.Err() != nil {
				return nil, ctx.Err()
			}
			var ne net.Error
			timeout := errors.As(err, &ne) && ne.Timeout()
			if attempt <= c.maxRetries {
				if werr := sleep(ctx, c.delay(attempt, -1)); werr != nil {
					return nil, werr
				}
				continue
			}
			kind, what := ErrConnection, "failed"
			if timeout {
				kind, what = ErrTimeout, "timed out"
			}
			msg := fmt.Sprintf("Request to %s %s %s.", method, path, what)
			if !timeout {
				cause := err.Error()
				if i := strings.LastIndex(cause, ": "); i >= 0 {
					cause = cause[i+2:]
				}
				if len(cause) > 200 {
					cause = cause[:200]
				}
				msg = fmt.Sprintf("Request to %s %s failed (%s).", method, path, cause)
			}
			return nil, &Error{Kind: kind, Message: msg, IdempotencyKey: key}
		}
		if attempt <= c.maxRetries && shouldRetry(status, raw) {
			if werr := sleep(ctx, c.delay(attempt, retryAfter(header))); werr != nil {
				return nil, werr
			}
			continue
		}
		return &answer{status, header, raw, key, attempt}, nil
	}
}

func (c *Client) once(ctx context.Context, method, full, key string, content []byte, accept string) (int, http.Header, []byte, error) {
	ctx, cancel := context.WithTimeout(ctx, c.timeout)
	defer cancel()
	var rd io.Reader
	if content != nil {
		rd = bytes.NewReader(content)
	}
	req, err := http.NewRequestWithContext(ctx, method, full, rd)
	if err != nil {
		return 0, nil, nil, err
	}
	req.Header.Set("Authorization", "Bearer "+c.apiKey)
	req.Header.Set("Accept", accept)
	req.Header.Set("User-Agent", c.userAgent)
	if key != "" {
		req.Header.Set("Idempotency-Key", key)
		req.Header.Set("Content-Type", "application/json")
	}
	resp, err := c.http.Do(req)
	if err != nil {
		return 0, nil, nil, err
	}
	defer resp.Body.Close()
	raw, err := io.ReadAll(io.LimitReader(resp.Body, 50<<20))
	if err != nil {
		return 0, nil, nil, err
	}
	return resp.StatusCode, resp.Header, raw, nil
}

func sleep(ctx context.Context, d time.Duration) error {
	t := time.NewTimer(d)
	defer t.Stop()
	select {
	case <-ctx.Done():
		return ctx.Err()
	case <-t.C:
		return nil
	}
}

func (c *Client) delay(attempt int, after float64) time.Duration {
	if after >= 0 {
		d := time.Duration(after * float64(time.Second))
		if d > maxRetryAfter {
			d = maxRetryAfter
		}
		return d
	}
	base := time.Duration(float64(c.retryBase) * math.Pow(2, float64(attempt-1)))
	if base > maxRetryDelay {
		base = maxRetryDelay
	}
	return time.Duration(float64(base) * (0.75 + mrand.Float64()/4)) // jitter, not crypto
}

func retryAfter(h http.Header) float64 {
	v, err := strconv.ParseFloat(h.Get("Retry-After"), 64)
	if err != nil || math.IsInf(v, 0) || math.IsNaN(v) {
		return -1
	}
	return v
}

func shouldRetry(status int, raw []byte) bool {
	switch status {
	case 429, 500, 502, 503, 504:
		return true
	case 409:
		var b map[string]any
		if json.Unmarshal(raw, &b) == nil {
			if e, ok := b["error"].(map[string]any); ok {
				return e["code"] == "idempotency_request_in_progress"
			}
		}
	}
	return false
}

func (c *Client) request(ctx context.Context, method, path string, query url.Values, body Params, opts *RequestOptions) (*Object, error) {
	a, err := c.send(ctx, method, path, query, body, opts, "application/json")
	if err != nil {
		return nil, err
	}
	var decoded map[string]any
	_ = decodeJSON(a.body, &decoded)
	if a.status >= 200 && a.status < 300 && decoded != nil {
		obj := newObject(decoded)
		obj.LastResponse = &ResponseMeta{
			HTTPStatus: a.status, RequestID: a.header.Get("Request-Id"), IdempotencyKey: a.key,
			IdempotentReplayed: a.header.Get("Idempotent-Replayed") == "true", Attempts: a.attempt,
		}
		return obj, nil
	}
	return nil, errorFromResponse(a.status, decoded, a.header.Get("Request-Id"), a.key, retryAfter(a.header))
}

func (c *Client) requestBytes(ctx context.Context, path string) ([]byte, error) {
	a, err := c.send(ctx, http.MethodGet, path, nil, nil, nil, "application/pdf")
	if err != nil {
		return nil, err
	}
	if a.status >= 200 && a.status < 300 {
		return a.body, nil
	}
	var decoded map[string]any
	_ = decodeJSON(a.body, &decoded)
	return nil, errorFromResponse(a.status, decoded, a.header.Get("Request-Id"), a.key, retryAfter(a.header))
}
