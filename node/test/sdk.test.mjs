// Unit tests of the Node SDK with an injected fetch (no server). Run against the built dist.
import assert from "node:assert/strict";
import { existsSync, readFileSync } from "node:fs";
import { createRequire } from "node:module";
import { test } from "node:test";
import { inspect } from "node:util";

import * as ucitem from "../dist/esm/index.js";

const { UCItem, Webhook } = ucitem;
const KEY = "sk_test_unit_0123456789abcdef";
// The shared vectors: contract-tests/ at the top of this repository or of the public SDK one.
const VECTORS_AT = ["../../contract-tests/", "../../../contract-tests/"]
  .map((dir) => new URL(dir + "webhook-vectors.json", import.meta.url))
  .find((url) => existsSync(url));
const VECTORS = JSON.parse(readFileSync(VECTORS_AT, "utf8"));
const LINES = [{ description: "Pro", quantity: 1, unit_amount: 5_000_000 }];

function json(status, body, headers = {}) {
  return () => new Response(JSON.stringify(body), { status, headers: { "content-type": "application/json", "request-id": "req_1", ...headers } });
}
function err(status, type, code, headers = {}) {
  return json(status, { error: { type, code, message: "m", param: "p", request_id: "req_e" } }, headers);
}
function fail(name) {
  return () => {
    const e = new Error("down");
    e.name = name;
    throw e;
  };
}
function recorder(...steps) {
  const calls = [];
  const fetch = async (url, init) => {
    calls.push({ url: String(url), ...init });
    const step = steps.length > 1 ? steps.shift() : steps[0];
    return step();
  };
  return { calls, fetch };
}
const client = (rec, o = {}) => new UCItem(KEY, { fetch: rec.fetch, retryBaseDelay: 0, ...o });
const order = (extra = {}) => ({ object: "order", id: "ord_1", status: "open", latest_payment_intent: null, ...extra });

test("generated key is reused on every retry", async () => {
  const rec = recorder(fail("TypeError"), err(503, "api_error", "provider_unavailable"), json(201, order()));
  const o = await client(rec).orders.create({ description: "Pro", line_items: LINES });
  const keys = rec.calls.map((c) => c.headers["Idempotency-Key"]);
  assert.equal(keys.length, 3);
  assert.equal(new Set(keys).size, 1);
  assert.match(keys[0], /^ucitem-node-[0-9a-f-]{36}$/);
  assert.equal(new Set(rec.calls.map((c) => c.body)).size, 1);
  assert.equal(o.lastResponse.attempts, 3);
  assert.equal(o.lastResponse.idempotencyKey, keys[0]);
  assert.ok(!("lastResponse" in JSON.parse(JSON.stringify(o))));
});

test("caller key is used exactly; each call gets a fresh generated key", async () => {
  const rec = recorder(err(500, "api_error", "internal_error"), json(201, order()));
  await client(rec).orders.create({ description: "Pro", line_items: LINES }, { idempotencyKey: "my key/1" });
  assert.deepEqual(rec.calls.map((c) => c.headers["Idempotency-Key"]), ["my key/1", "my key/1"]);
  const rec2 = recorder(json(201, order()));
  const c = client(rec2);
  await c.orders.create({ description: "Pro", line_items: LINES });
  await c.orders.create({ description: "Pro", line_items: LINES });
  assert.notEqual(rec2.calls[0].headers["Idempotency-Key"], rec2.calls[1].headers["Idempotency-Key"]);
});

for (const [status, type, code, cls] of [
  [400, "invalid_request_error", "parameter_invalid", "InvalidRequestError"],
  [401, "authentication_error", "api_key_invalid", "AuthenticationError"],
  [403, "permission_error", "risk_blocked", "PermissionDeniedError"],
  [404, "invalid_request_error", "resource_missing", "NotFoundError"],
  [409, "state_error", "idempotency_key_reused", "IdempotencyError"],
  [409, "state_error", "invalid_state_transition", "StateError"],
  [422, "invalid_request_error", "amount_too_large", "InvalidRequestError"],
]) {
  test(`${status} ${code} is not retried and maps to ${cls}`, async () => {
    const rec = recorder(err(status, type, code));
    await assert.rejects(client(rec).orders.create({ description: "Pro", line_items: LINES }), (e) => {
      assert.equal(e.constructor.name, cls);
      assert.ok(e instanceof ucitem[cls] && e instanceof ucitem.APIError);
      assert.deepEqual([e.httpStatus, e.type, e.code, e.param, e.requestId], [status, type, code, "p", "req_e"]);
      return true;
    });
    assert.equal(rec.calls.length, 1);
  });
}

test("in-progress and 429 are retried; Retry-After honoured; replay flag exposed", async () => {
  const rec = recorder(
    err(409, "state_error", "idempotency_request_in_progress"),
    err(429, "rate_limit_error", "rate_limited", { "retry-after": "0" }),
    json(201, order(), { "idempotent-replayed": "true" }),
  );
  const o = await client(rec).orders.create({ description: "Pro", line_items: LINES });
  assert.equal(rec.calls.length, 3);
  assert.equal(o.lastResponse.idempotentReplayed, true);
});

test("retries stop at maxRetries; RateLimitError carries retryAfter", async () => {
  const rec = recorder(err(503, "api_error", "provider_unavailable"));
  await assert.rejects(client(rec, { maxRetries: 1 }).paymentIntents.create({ order: "ord_1", return_url: "https://x" }), ucitem.APIError);
  assert.equal(rec.calls.length, 2);
  const rec2 = recorder(err(429, "rate_limit_error", "rate_limited", { "retry-after": "3" }));
  await assert.rejects(client(rec2, { maxRetries: 0 }).orders.list(), (e) => e instanceof ucitem.RateLimitError && e.retryAfter === 3);
});

test("GET/DELETE retried without a key; timeouts and connection errors mapped", async () => {
  const rec = recorder(fail("TimeoutError"), json(200, { object: "webhook_endpoint", id: "we_1" }));
  await client(rec).webhookEndpoints.delete("we_1");
  assert.equal(rec.calls.length, 2);
  assert.equal(rec.calls[0].headers["Idempotency-Key"], undefined);
  assert.equal(rec.calls[0].method, "DELETE");
  await assert.rejects(client(recorder(fail("TimeoutError"))).orders.list(), ucitem.APITimeoutError);
  await assert.rejects(client(recorder(fail("TypeError"))).orders.list(), (e) => e instanceof ucitem.APIConnectionError && e.message.includes("GET /v1/orders"));
  await assert.rejects(client(rec).request("GET", "/v1/orders", { idempotencyKey: "x" }), TypeError);
});

test("connection error names the network cause (CI diagnostics)", async () => {
  const refused = () => {
    throw new TypeError("fetch failed", { cause: { code: "ECONNREFUSED", address: "::1", port: 4000 } });
  };
  await assert.rejects(client(recorder(refused)).orders.list(), (e) =>
    e instanceof ucitem.APIConnectionError &&
    e.message.includes("TypeError: ECONNREFUSED ::1:4000") &&
    e.cause instanceof TypeError);
});

for (const name of ["TypeError", "TimeoutError"]) {
  test(`body ${name} is retried with the same idempotency key and mapped on exhaustion`, async () => {
    const brokenBody = () => ({ text: async () => fail(name)() });
    const rec = recorder(brokenBody, json(201, order()));
    const result = await client(rec).orders.create({ description: "Pro", line_items: LINES });
    assert.equal(result.lastResponse.attempts, 2);
    assert.equal(rec.calls[0].headers["Idempotency-Key"], rec.calls[1].headers["Idempotency-Key"]);
    const cls = name === "TimeoutError" ? ucitem.APITimeoutError : ucitem.APIConnectionError;
    await assert.rejects(client(recorder(brokenBody), { maxRetries: 0 }).orders.list(), cls);
  });
}

test("non-JSON error is APIError", async () => {
  const rec = recorder(() => new Response("<html>bad gateway</html>", { status: 502 }));
  await assert.rejects(client(rec, { maxRetries: 0 }).orders.list(), (e) => e instanceof ucitem.APIError && e.httpStatus === 502 && e.code === null);
});

test("request shape: auth, user agent, query, escaped ids, bodies drop undefined", async () => {
  const rec = recorder(json(200, { object: "list", data: [order()], has_more: false }));
  const c = client(rec);
  const page = await c.orders.list({ limit: 5, status: "open" });
  const u = new URL(rec.calls[0].url);
  assert.equal(u.pathname, "/v1/orders");
  assert.deepEqual(Object.fromEntries(u.searchParams), { limit: "5", status: "open" });
  assert.equal(rec.calls[0].headers.Authorization, `Bearer ${KEY}`);
  assert.match(rec.calls[0].headers["User-Agent"], new RegExp(`^ucitem-node/${ucitem.VERSION} \\(node v`));
  assert.equal(rec.calls[0].redirect, "manual");
  assert.equal(page.data[0].status, "open");
  await c.orders.retrieve("ord_1/../x?y");
  assert.ok(rec.calls[1].url.endsWith("/v1/orders/ord_1%2F..%2Fx%3Fy"));
  await c.refunds.create({ payment_intent: "pi_1", amount: undefined });
  assert.deepEqual(JSON.parse(rec.calls[2].body), { payment_intent: "pi_1" });
  await c.events.list({ created_gte: "2026-10-01T00:00:00Z" });
  assert.equal(new URL(rec.calls[3].url).searchParams.get("created[gte]"), "2026-10-01T00:00:00Z");
});

test("configuration is validated", () => {
  for (const bad of ["", "pk_test_x", "whsec_x", null]) assert.throws(() => new UCItem(bad), TypeError);
  for (const url of ["http://api.ucitem.com", "ftp://x", "nope"]) assert.throws(() => new UCItem(KEY, { baseUrl: url }), TypeError);
  new UCItem(KEY, { baseUrl: "http://localhost:8000" });
  for (const [key, live] of [["ucitem_test_x", false], ["ucitem_live_x", true], ["sk_live_x", true]]) assert.equal(new UCItem(key).livemode, live);
  assert.throws(() => new UCItem("whsec_x"), /ucitem_test_/);
  for (const t of [0, -1, Infinity, NaN]) assert.throws(() => new UCItem(KEY, { timeout: t }), TypeError);
  assert.throws(() => new UCItem(KEY, { maxRetries: 11 }), TypeError);
  assert.throws(() => new UCItem(KEY, { maxRetries: 0.5 }), TypeError);
});

test("webhook replay checks reject nonfinite configuration", () => {
  const body = VECTORS.body;
  const secret = "whsec_x";
  const header = `t=1,v1=${Webhook.computeSignature(body, secret, 1)}`;
  for (const tolerance of [NaN, Infinity, -1, "300"]) {
    assert.throws(() => Webhook.verifyHeader(body, header, secret, { tolerance }), TypeError);
  }
  for (const now of [NaN, Infinity]) {
    assert.throws(() => Webhook.verifyHeader(body, header, secret, { now }), TypeError);
  }
});

test("the key never leaks", async () => {
  const c = client(recorder(err(401, "authentication_error", "api_key_invalid")));
  let caught;
  try {
    await c.orders.list();
  } catch (e) {
    caught = e;
  }
  const texts = [inspect(c), JSON.stringify(c), String(caught), inspect(caught), JSON.stringify(caught), caught.stack, Object.keys(c).join()];
  for (const t of texts) assert.ok(!t.includes(KEY), t);
  assert.equal(c.livemode, false);
});

test("waitUntilReady polls creating", async () => {
  const states = ["creating", "creating", "requires_payment"];
  const rec = recorder(() => new Response(JSON.stringify({ object: "payment_intent", status: states.shift() }), { status: 200 }));
  const pi = await client(rec).paymentIntents.waitUntilReady("pi_1", { interval: 0 });
  assert.equal(pi.status, "requires_payment");
  assert.equal(rec.calls.length, 3);
});

test("receipt returns the PDF bytes; errors are mapped", async () => {
  const pdf = Buffer.from("%PDF-1.7 receipt");
  const rec = recorder(err(503, "api_error", "provider_unavailable"), () => new Response(pdf, { status: 200, headers: { "content-type": "application/pdf" } }));
  const got = await client(rec).paymentIntents.receipt("pi_1");
  assert.ok(Buffer.isBuffer(got));
  assert.deepEqual(got, pdf);
  assert.deepEqual(rec.calls.map((c) => new URL(c.url).pathname), ["/v1/payment_intents/pi_1/receipt", "/v1/payment_intents/pi_1/receipt"]);
  assert.equal(rec.calls[0].headers.Accept, "application/pdf");
  assert.equal(rec.calls[0].headers["Idempotency-Key"], undefined);
  const rec2 = recorder(err(409, "state_error", "receipt_not_ready"));
  await assert.rejects(client(rec2).refunds.receipt("re_1"), (e) => e instanceof ucitem.StateError && e.code === "receipt_not_ready");
  assert.equal(new URL(rec2.calls[0].url).pathname, "/v1/refunds/re_1/receipt");
});

test("CommonJS build works and exposes the same API", () => {
  const require = createRequire(import.meta.url);
  const cjs = require("../dist/cjs/index.js");
  assert.equal(typeof cjs.UCItem, "function");
  assert.equal(cjs.VERSION, ucitem.VERSION);
  assert.equal(typeof cjs.Webhook.constructEvent, "function");
});

// ------------------------------------------------------------------ webhooks (AC-06)

for (const v of VECTORS.vectors) {
  test(`webhook vector ${v.name}`, () => {
    const body = v.body ?? VECTORS.body;
    const secret = v.secret ?? VECTORS.secret;
    let event;
    try {
      event = Webhook.constructEvent(Buffer.from(body), v.header, secret, { now: v.now });
    } catch (e) {
      assert.ok(e instanceof ucitem.SignatureVerificationError, String(e));
      assert.equal(e.reason, v.expect);
      return;
    }
    assert.equal(v.expect, "ok");
    assert.equal(event.type, "payment_intent.succeeded");
    assert.match(event.data.object.id, /^pi_/);
  });
}

test("AC-06: a replay 10 minutes later is rejected with the real clock", () => {
  const t = Math.floor(Date.now() / 1000) - 600;
  const header = `t=${t},v1=${Webhook.computeSignature(VECTORS.body, "whsec_x", t)}`;
  assert.throws(() => Webhook.constructEvent(VECTORS.body, header, "whsec_x"), (e) => e.reason === "timestamp_outside_tolerance");
  const now = Math.floor(Date.now() / 1000);
  const fresh = `t=${now},v1=${Webhook.computeSignature(VECTORS.body, "whsec_x", now)}`;
  assert.equal(Webhook.constructEvent(VECTORS.body, fresh, "whsec_x").object, "event");
});

test("webhook payload rules", () => {
  const t = VECTORS.vectors[0].now;
  const sig = Webhook.computeSignature("[1]", "whsec_x", t);
  assert.throws(() => Webhook.constructEvent("[1]", `t=${t},v1=${sig}`, "whsec_x", { now: t }), (e) => e.reason === "malformed_payload");
  assert.throws(() => Webhook.constructEvent({ a: 1 }, `t=1,v1=${"0".repeat(64)}`, "whsec_x"), TypeError);
  assert.throws(() => Webhook.verifyHeader("{}", `t=1,v1=${"0".repeat(64)}`, ""), Error);
  const secretErr = (() => {
    try {
      Webhook.constructEvent(VECTORS.body, `t=${t},v1=${"0".repeat(64)}`, "whsec_topsecret", { now: t });
    } catch (e) {
      return e;
    }
  })();
  assert.ok(!inspect(secretErr).includes("whsec_topsecret") && !String(secretErr).includes("whsec_topsecret"));
});

test("baseUrl from UCITEM_API_BASE, same https rule", () => {
  const old = process.env.UCITEM_API_BASE;
  try {
    process.env.UCITEM_API_BASE = "http://localhost:8000/";
    assert.equal(new UCItem(KEY).baseUrl, "http://localhost:8000");
    assert.equal(new UCItem(KEY, { baseUrl: "https://api.example.uz" }).baseUrl, "https://api.example.uz");
    process.env.UCITEM_API_BASE = "http://evil.example";
    assert.throws(() => new UCItem(KEY), TypeError);
    delete process.env.UCITEM_API_BASE;
    assert.equal(new UCItem(KEY).baseUrl, "https://api.ucitem.com");
  } finally {
    if (old === undefined) delete process.env.UCITEM_API_BASE;
    else process.env.UCITEM_API_BASE = old;
  }
});
