package ucitem

import (
	"context"
	"errors"
	"fmt"
	"net/http"
	"net/url"
	"sort"
	"strings"
	"time"
)

func id(v string) (string, error) {
	if v == "" {
		return "", errors.New("ucitem: id must be a non-empty string")
	}
	return url.PathEscape(v), nil
}

// only refuses unknown parameters, so a typo is an error rather than a silent no-op.
func only(p Params, allowed ...string) (Params, error) {
	ok := map[string]bool{}
	for _, a := range allowed {
		ok[a] = true
	}
	var unknown []string
	for k := range p {
		if !ok[k] {
			unknown = append(unknown, k)
		}
	}
	if len(unknown) > 0 {
		sort.Strings(unknown)
		return nil, fmt.Errorf("ucitem: unknown parameter: %s", strings.Join(unknown, ", "))
	}
	return p, nil
}

func listQuery(p Params, extra ...string) (url.Values, error) {
	p, err := only(p, append([]string{"limit", "starting_after", "ending_before"}, extra...)...)
	if err != nil {
		return nil, err
	}
	q := url.Values{}
	for k, v := range p {
		if v == nil {
			continue
		}
		switch k {
		case "created_gte":
			k = "created[gte]"
		case "created_lte":
			k = "created[lte]"
		}
		q.Set(k, fmt.Sprint(v))
	}
	return q, nil
}

type resource struct{ c *Client }

func (r resource) get(ctx context.Context, base, ident string) (*Object, error) {
	p, err := id(ident)
	if err != nil {
		return nil, err
	}
	return r.c.request(ctx, http.MethodGet, base+"/"+p, nil, nil, nil)
}

func (r resource) post(ctx context.Context, path string, p Params, allowed []string, o *RequestOptions) (*Object, error) {
	body, err := only(p, allowed...)
	if err != nil {
		return nil, err
	}
	return r.c.request(ctx, http.MethodPost, path, nil, body, o)
}

func (r resource) action(ctx context.Context, base, ident, verb string, o *RequestOptions) (*Object, error) {
	p, err := id(ident)
	if err != nil {
		return nil, err
	}
	return r.c.request(ctx, http.MethodPost, base+"/"+p+"/"+verb, nil, Params{}, o)
}

func (r resource) list(ctx context.Context, path string, p Params, extra ...string) (*Object, error) {
	q, err := listQuery(p, extra...)
	if err != nil {
		return nil, err
	}
	return r.c.request(ctx, http.MethodGet, path, q, nil, nil)
}

// Customers: create returns the existing customer with the same external_ref (200).
type Customers resource

// Create: external_ref (required), email, phone.
func (r *Customers) Create(ctx context.Context, p Params, o *RequestOptions) (*Object, error) {
	return resource(*r).post(ctx, "/v1/customers", p, []string{"external_ref", "email", "phone"}, o)
}

func (r *Customers) Retrieve(ctx context.Context, id string) (*Object, error) {
	return resource(*r).get(ctx, "/v1/customers", id)
}

// List: limit, starting_after, ending_before, external_ref.
func (r *Customers) List(ctx context.Context, p Params) (*Object, error) {
	return resource(*r).list(ctx, "/v1/customers", p, "external_ref")
}

// Orders: "payment": Params{"return_url": …} also creates the first PaymentIntent.
type Orders resource

// Create: description, line_items, customer, customer_external_ref, metadata, expires_in, payment.
func (r *Orders) Create(ctx context.Context, p Params, o *RequestOptions) (*Object, error) {
	return resource(*r).post(ctx, "/v1/orders", p, []string{"description", "line_items", "customer",
		"customer_external_ref", "metadata", "expires_in", "payment"}, o)
}

func (r *Orders) Retrieve(ctx context.Context, id string) (*Object, error) {
	return resource(*r).get(ctx, "/v1/orders", id)
}

// List: limit, starting_after, ending_before, status, customer, created_gte, created_lte
// (RFC 3339 UTC, e.g. 2026-10-15T00:00:00Z).
func (r *Orders) List(ctx context.Context, p Params) (*Object, error) {
	return resource(*r).list(ctx, "/v1/orders", p, "status", "customer", "created_gte", "created_lte")
}

func (r *Orders) Cancel(ctx context.Context, id string, o *RequestOptions) (*Object, error) {
	return resource(*r).action(ctx, "/v1/orders", id, "cancel", o)
}

// PaymentIntents: create answers 201 requires_payment, or 202 creating — then WaitUntilReady.
type PaymentIntents resource

// Create: order, return_url.
func (r *PaymentIntents) Create(ctx context.Context, p Params, o *RequestOptions) (*Object, error) {
	return resource(*r).post(ctx, "/v1/payment_intents", p, []string{"order", "return_url"}, o)
}

func (r *PaymentIntents) Retrieve(ctx context.Context, id string) (*Object, error) {
	return resource(*r).get(ctx, "/v1/payment_intents", id)
}

// List: limit, starting_after, ending_before, order, status.
func (r *PaymentIntents) List(ctx context.Context, p Params) (*Object, error) {
	return resource(*r).list(ctx, "/v1/payment_intents", p, "order", "status")
}

func (r *PaymentIntents) Cancel(ctx context.Context, id string, o *RequestOptions) (*Object, error) {
	return resource(*r).action(ctx, "/v1/payment_intents", id, "cancel", o)
}

// Receipt is the buyer's receipt as PDF bytes (ErrState receipt_not_ready until issued).
func (r *PaymentIntents) Receipt(ctx context.Context, ident string) ([]byte, error) {
	p, err := id(ident)
	if err != nil {
		return nil, err
	}
	return r.c.requestBytes(ctx, "/v1/payment_intents/"+p+"/receipt")
}

// WaitUntilReady polls a creating PaymentIntent until it has a checkout (or ends).
func (r *PaymentIntents) WaitUntilReady(ctx context.Context, id string, timeout, interval time.Duration) (*Object, error) {
	if timeout <= 0 {
		timeout = 30 * time.Second
	}
	if interval <= 0 {
		interval = time.Second
	}
	deadline := time.Now().Add(timeout)
	for {
		pi, err := r.Retrieve(ctx, id)
		if err != nil {
			return nil, err
		}
		if pi.String("status") != "creating" || !time.Now().Before(deadline) {
			return pi, nil
		}
		if err := sleep(ctx, interval); err != nil {
			return nil, err
		}
	}
}

// Refunds: amount defaults to everything still refundable.
type Refunds resource

// Create: payment_intent, amount, reason, note.
func (r *Refunds) Create(ctx context.Context, p Params, o *RequestOptions) (*Object, error) {
	return resource(*r).post(ctx, "/v1/refunds", p, []string{"payment_intent", "amount", "reason", "note"}, o)
}

func (r *Refunds) Retrieve(ctx context.Context, id string) (*Object, error) {
	return resource(*r).get(ctx, "/v1/refunds", id)
}

// List: limit, starting_after, ending_before, payment_intent.
func (r *Refunds) List(ctx context.Context, p Params) (*Object, error) {
	return resource(*r).list(ctx, "/v1/refunds", p, "payment_intent")
}

// Receipt is the refund receipt as PDF bytes.
func (r *Refunds) Receipt(ctx context.Context, ident string) ([]byte, error) {
	p, err := id(ident)
	if err != nil {
		return nil, err
	}
	return r.c.requestBytes(ctx, "/v1/refunds/"+p+"/receipt")
}

// Events of the project.
type Events resource

func (r *Events) Retrieve(ctx context.Context, id string) (*Object, error) {
	return resource(*r).get(ctx, "/v1/events", id)
}

// List: limit, starting_after, ending_before, type, created_gte, created_lte.
func (r *Events) List(ctx context.Context, p Params) (*Object, error) {
	return resource(*r).list(ctx, "/v1/events", p, "type", "created_gte", "created_lte")
}

// WebhookEndpoints: create carries secret (ucitem_whs_…) once — store it then.
type WebhookEndpoints resource

// Create: url, enabled_events, description.
func (r *WebhookEndpoints) Create(ctx context.Context, p Params, o *RequestOptions) (*Object, error) {
	return resource(*r).post(ctx, "/v1/webhook_endpoints", p, []string{"url", "enabled_events", "description"}, o)
}

func (r *WebhookEndpoints) Retrieve(ctx context.Context, id string) (*Object, error) {
	return resource(*r).get(ctx, "/v1/webhook_endpoints", id)
}

// List: limit, starting_after, ending_before.
func (r *WebhookEndpoints) List(ctx context.Context, p Params) (*Object, error) {
	return resource(*r).list(ctx, "/v1/webhook_endpoints", p)
}

// Delete disables the endpoint (nothing is deleted).
func (r *WebhookEndpoints) Delete(ctx context.Context, ident string) (*Object, error) {
	p, err := id(ident)
	if err != nil {
		return nil, err
	}
	return r.c.request(ctx, http.MethodDelete, "/v1/webhook_endpoints/"+p, nil, nil, nil)
}

// RotateSecret: new secret in the response; the old one stays valid for 24 h.
func (r *WebhookEndpoints) RotateSecret(ctx context.Context, id string, o *RequestOptions) (*Object, error) {
	return resource(*r).action(ctx, "/v1/webhook_endpoints", id, "rotate_secret", o)
}
