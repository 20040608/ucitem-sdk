package ucitem

import (
	"bytes"
	"encoding/json"
	"strconv"
)

// Params are request arguments named as in the API: ucitem.Params{"description": "Pro"}.
// Nil values are left out of the request.
type Params map[string]any

// ResponseMeta is what the SDK knows about the HTTP exchange that produced an object.
type ResponseMeta struct {
	HTTPStatus         int
	RequestID          string
	IdempotencyKey     string
	IdempotentReplayed bool
	Attempts           int
}

// Object is an API object exactly as the API sent it. Read fields with the helpers
// (order.String("status"), order.Object("latest_payment_intent")), or decode it into your
// own struct with order.Decode(&v). json.Marshal(obj) gives back the API's JSON.
type Object struct {
	Data         map[string]any
	LastResponse *ResponseMeta
}

func decodeJSON(raw []byte, v any) error {
	d := json.NewDecoder(bytes.NewReader(raw))
	d.UseNumber() // amounts stay exact int64
	return d.Decode(v)
}

func newObject(m map[string]any) *Object { return &Object{Data: m} }

// Get returns a raw value (string, json.Number, bool, nil, map[string]any or []any).
func (o *Object) Get(key string) any {
	if o == nil {
		return nil
	}
	return o.Data[key]
}

// String returns a string field, "" when it is missing or null.
func (o *Object) String(key string) string {
	s, _ := o.Get(key).(string)
	return s
}

// Int returns an integer field (amounts are in tiyin), 0 when it is missing or null.
func (o *Object) Int(key string) int64 {
	switch v := o.Get(key).(type) {
	case json.Number:
		n, _ := v.Int64()
		return n
	case string:
		n, _ := strconv.ParseInt(v, 10, 64)
		return n
	}
	return 0
}

// Bool returns a boolean field.
func (o *Object) Bool(key string) bool {
	b, _ := o.Get(key).(bool)
	return b
}

// Object returns a nested object, nil when it is missing or null.
func (o *Object) Object(key string) *Object {
	if m, ok := o.Get(key).(map[string]any); ok {
		return newObject(m)
	}
	return nil
}

// List returns a list of objects (for example page.List("data")).
func (o *Object) List(key string) []*Object {
	arr, _ := o.Get(key).([]any)
	out := make([]*Object, 0, len(arr))
	for _, v := range arr {
		if m, ok := v.(map[string]any); ok {
			out = append(out, newObject(m))
		}
	}
	return out
}

// ID is a shortcut for String("id").
func (o *Object) ID() string { return o.String("id") }

// Decode copies the object into your own struct (json tags).
func (o *Object) Decode(v any) error {
	raw, err := json.Marshal(o.Data)
	if err != nil {
		return err
	}
	return decodeJSON(raw, v)
}

// MarshalJSON gives back the API's JSON.
func (o *Object) MarshalJSON() ([]byte, error) { return json.Marshal(o.Data) }
