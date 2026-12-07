"use strict";
Object.defineProperty(exports, "__esModule", { value: true });
exports.WebhookEndpoints = exports.Events = exports.Refunds = exports.PaymentIntents = exports.Orders = exports.Customers = exports.UCItem = exports.DEFAULT_MAX_RETRIES = exports.DEFAULT_TIMEOUT_MS = exports.DEFAULT_BASE_URL = void 0;
/**
 * The UCITEM client (Node ≥ 18, global fetch, TLS verification by the platform; no
 * runtime dependencies).
 *
 * Idempotency and retries (Part 1 NFR-DX-04), identical to the Python SDK:
 * - every POST carries an Idempotency-Key: the caller's, used exactly, or a random one
 *   (`ucitem-node-<uuid>`) made **once per call**;
 * - retries re-send the identical request with the **same** key;
 * - retried: connection errors, timeouts, 429, 409 `idempotency_request_in_progress`,
 *   500/502/503/504 — for GET/DELETE and keyed POSTs only; no other 4xx is retried.
 */
const node_crypto_1 = require("node:crypto");
const node_util_1 = require("node:util");
const errors_js_1 = require("./errors.js");
const version_js_1 = require("./version.js");
exports.DEFAULT_BASE_URL = "https://api.ucitem.com";
exports.DEFAULT_TIMEOUT_MS = 30_000;
exports.DEFAULT_MAX_RETRIES = 2;
const MAX_RETRY_DELAY_MS = 8_000;
const MAX_RETRY_AFTER_MS = 60_000;
const RETRY_STATUSES = new Set([500, 502, 503, 504]);
const LOCAL_HOSTS = new Set(["localhost", "127.0.0.1", "[::1]", "::1"]);
// Keys issued before 2026-12-05 start sk_test_/sk_live_ and still work.
const KEY_PREFIXES = ["ucitem_test_", "ucitem_live_", "sk_test_", "sk_live_"];
const LIVE_PREFIXES = ["ucitem_live_", "sk_live_"];
function checkKey(apiKey) {
    if (typeof apiKey !== "string" || !KEY_PREFIXES.some((p) => apiKey.startsWith(p))) {
        throw new TypeError("apiKey must be a secret key starting with ucitem_test_ or ucitem_live_");
    }
    return apiKey;
}
function checkBaseUrl(raw) {
    let u;
    try {
        u = new URL(raw);
    }
    catch {
        throw new TypeError("baseUrl must be https:// (plain http only for localhost)");
    }
    const host = u.hostname.toLowerCase();
    if ((u.protocol === "https:" && host) || (u.protocol === "http:" && LOCAL_HOSTS.has(host))) {
        return raw.replace(/\/+$/, "");
    }
    throw new TypeError("baseUrl must be https:// (plain http only for localhost)");
}
function checkNumber(name, v, min, max) {
    if (typeof v !== "number" || !Number.isFinite(v) || v < min || v > max) {
        throw new TypeError(`${name} must be a finite number in [${min}, ${max}]`);
    }
    return v;
}
function dropUndefined(o) {
    const out = {};
    for (const [k, v] of Object.entries(o ?? {}))
        if (v !== undefined && v !== null)
            out[k] = v;
    return out;
}
function pathId(id) {
    if (typeof id !== "string" || id.length === 0)
        throw new TypeError("id must be a non-empty string");
    return encodeURIComponent(id);
}
function sleep(ms) {
    return ms > 0 ? new Promise((r) => setTimeout(r, ms)) : Promise.resolve();
}
function retryAfterMs(h) {
    const raw = h.get("retry-after");
    if (raw === null)
        return null;
    const s = Number(raw);
    return Number.isFinite(s) ? s * 1000 : null;
}
function shouldRetryStatus(status, body) {
    if (RETRY_STATUSES.has(status) || status === 429)
        return true;
    if (status === 409 && body && typeof body === "object") {
        const err = body.error;
        return err?.code === "idempotency_request_in_progress";
    }
    return false;
}
class UCItem {
    #apiKey;
    baseUrl;
    livemode;
    #timeout;
    #maxRetries;
    #retryBaseDelay;
    #fetch;
    #userAgent;
    customers;
    orders;
    paymentIntents;
    refunds;
    events;
    webhookEndpoints;
    constructor(apiKey, options = {}) {
        this.#apiKey = checkKey(apiKey);
        this.livemode = LIVE_PREFIXES.some((p) => apiKey.startsWith(p));
        this.baseUrl = checkBaseUrl(options.baseUrl ?? (process.env["UCITEM_API_BASE"] || exports.DEFAULT_BASE_URL));
        this.#timeout = checkNumber("timeout", options.timeout ?? exports.DEFAULT_TIMEOUT_MS, 1, 600_000);
        this.#maxRetries = checkNumber("maxRetries", options.maxRetries ?? exports.DEFAULT_MAX_RETRIES, 0, 10);
        if (!Number.isInteger(this.#maxRetries))
            throw new TypeError("maxRetries must be an integer");
        this.#retryBaseDelay = checkNumber("retryBaseDelay", options.retryBaseDelay ?? 500, 0, 60_000);
        const f = options.fetch ?? globalThis.fetch;
        if (typeof f !== "function")
            throw new TypeError("global fetch is missing: Node >= 18 is required");
        this.#fetch = f;
        this.#userAgent = `ucitem-node/${version_js_1.VERSION} (node ${process.version}; ${process.platform})`;
        const req = this.request.bind(this);
        this.customers = new Customers(req);
        this.orders = new Orders(req);
        this.paymentIntents = new PaymentIntents(req);
        this.refunds = new Refunds(req);
        this.events = new Events(req);
        this.webhookEndpoints = new WebhookEndpoints(req);
    }
    /** Never shows the key. */
    [node_util_1.inspect.custom]() {
        return `UCItem { mode: '${this.livemode ? "live" : "test"}', baseUrl: '${this.baseUrl}' }`;
    }
    toJSON() {
        return { mode: this.livemode ? "live" : "test", baseUrl: this.baseUrl };
    }
    /** @internal Low-level request: every resource method goes through here. */
    async request(method, path, call = {}) {
        method = method.toUpperCase();
        const headers = {
            Authorization: `Bearer ${this.#apiKey}`,
            Accept: call.binary ? "application/pdf" : "application/json",
            "User-Agent": this.#userAgent,
        };
        let url = this.baseUrl + path;
        const q = new URLSearchParams();
        for (const [k, v] of Object.entries(call.query ?? {}))
            if (v !== undefined && v !== null)
                q.set(k, String(v));
        if ([...q.keys()].length)
            url += `?${q.toString()}`;
        let body;
        let key = null;
        if (method === "POST") {
            if (call.idempotencyKey !== undefined) {
                if (typeof call.idempotencyKey !== "string" || call.idempotencyKey.length < 1 || call.idempotencyKey.length > 255) {
                    throw new TypeError("idempotencyKey must be 1-255 characters");
                }
                key = call.idempotencyKey; // the caller's key, exactly as given
            }
            else {
                key = `ucitem-node-${(0, node_crypto_1.randomUUID)()}`; // one per call, reused by every retry
            }
            headers["Idempotency-Key"] = key;
            headers["Content-Type"] = "application/json";
            body = JSON.stringify(dropUndefined(call.body));
        }
        else if (call.idempotencyKey !== undefined) {
            throw new TypeError("idempotencyKey applies to POST requests only");
        }
        for (let attempt = 1;; attempt++) {
            const last = attempt > this.#maxRetries;
            let res;
            let text;
            let raw = null;
            try {
                res = await this.#fetch(url, {
                    method,
                    headers,
                    body,
                    redirect: "manual",
                    signal: AbortSignal.timeout(this.#timeout),
                });
                // Fetch resolves at the headers; reading the body can still time out or fail.
                if (call.binary) {
                    raw = Buffer.from(await res.arrayBuffer());
                    text = raw.toString("utf8");
                }
                else {
                    text = await res.text();
                }
            }
            catch (err) {
                const timeout = err instanceof Error && (err.name === "TimeoutError" || err.name === "AbortError");
                if (last) {
                    const Cls = timeout ? errors_js_1.APITimeoutError : errors_js_1.APIConnectionError;
                    const what = timeout ? "timed out" : `failed (${describeNetworkError(err)})`;
                    const e = new Cls(`Request to ${method} ${path} ${what}.`, { idempotencyKey: key });
                    Object.defineProperty(e, "cause", { value: err, enumerable: false });
                    throw e;
                }
                await sleep(this.#delay(attempt, null));
                continue;
            }
            let parsed = null;
            try {
                parsed = text ? JSON.parse(text) : null;
            }
            catch {
                parsed = null;
            }
            if (!last && shouldRetryStatus(res.status, parsed)) {
                await sleep(this.#delay(attempt, retryAfterMs(res.headers)));
                continue;
            }
            const requestId = res.headers.get("request-id");
            if (call.binary && raw !== null && res.status >= 200 && res.status < 300)
                return raw;
            if (res.status >= 200 && res.status < 300 && parsed && typeof parsed === "object") {
                const meta = {
                    httpStatus: res.status,
                    requestId,
                    idempotencyKey: key,
                    idempotentReplayed: res.headers.get("idempotent-replayed") === "true",
                    attempts: attempt,
                };
                Object.defineProperty(parsed, "lastResponse", { value: meta, enumerable: false });
                return parsed;
            }
            throw (0, errors_js_1.fromResponse)(res.status, parsed, {
                requestId,
                idempotencyKey: key,
                retryAfter: (() => {
                    const ms = retryAfterMs(res.headers);
                    return ms === null ? null : ms / 1000;
                })(),
            });
        }
    }
    #delay(attempt, retryAfter) {
        if (retryAfter !== null)
            return Math.min(Math.max(retryAfter, 0), MAX_RETRY_AFTER_MS);
        const base = Math.min(this.#retryBaseDelay * 2 ** (attempt - 1), MAX_RETRY_DELAY_MS);
        return base * (0.75 + Math.random() / 4);
    }
}
exports.UCItem = UCItem;
function page(p) {
    return { limit: p?.limit, starting_after: p?.starting_after, ending_before: p?.ending_before };
}
class Resource {
    req;
    constructor(req) {
        this.req = req;
    }
}
class Customers extends Resource {
    /** Create, or return the existing customer with this external_ref (HTTP 200). */
    create(params, opts = {}) {
        return this.req("POST", "/v1/customers", { body: { ...params }, idempotencyKey: opts.idempotencyKey });
    }
    retrieve(id) {
        return this.req("GET", `/v1/customers/${pathId(id)}`);
    }
    list(params = {}) {
        return this.req("GET", "/v1/customers", { query: { ...page(params), external_ref: params.external_ref } });
    }
}
exports.Customers = Customers;
class Orders extends Resource {
    /** `payment: { return_url }` also creates the first PaymentIntent. */
    create(params, opts = {}) {
        return this.req("POST", "/v1/orders", { body: { ...params }, idempotencyKey: opts.idempotencyKey });
    }
    retrieve(id) {
        return this.req("GET", `/v1/orders/${pathId(id)}`);
    }
    /** `created_gte` / `created_lte`: RFC 3339 UTC, e.g. `2026-10-15T00:00:00Z`. */
    list(params = {}) {
        return this.req("GET", "/v1/orders", {
            query: {
                ...page(params),
                status: params.status,
                customer: params.customer,
                "created[gte]": params.created_gte,
                "created[lte]": params.created_lte,
            },
        });
    }
    cancel(id, opts = {}) {
        return this.req("POST", `/v1/orders/${pathId(id)}/cancel`, { body: {}, idempotencyKey: opts.idempotencyKey });
    }
}
exports.Orders = Orders;
class PaymentIntents extends Resource {
    /** 201 `requires_payment`, or 202 `creating`: then poll (`waitUntilReady`). */
    create(params, opts = {}) {
        return this.req("POST", "/v1/payment_intents", { body: { ...params }, idempotencyKey: opts.idempotencyKey });
    }
    retrieve(id) {
        return this.req("GET", `/v1/payment_intents/${pathId(id)}`);
    }
    list(params = {}) {
        return this.req("GET", "/v1/payment_intents", { query: { ...page(params), order: params.order, status: params.status } });
    }
    cancel(id, opts = {}) {
        return this.req("POST", `/v1/payment_intents/${pathId(id)}/cancel`, { body: {}, idempotencyKey: opts.idempotencyKey });
    }
    /** The buyer's receipt as a PDF (project language): hand it over right after the payment.
     * `StateError` `receipt_not_ready` until the provider has issued it. */
    receipt(id) {
        return this.req("GET", `/v1/payment_intents/${pathId(id)}/receipt`, { binary: true });
    }
    /** Poll a `creating` PaymentIntent until it has a checkout (or ends). Milliseconds. */
    async waitUntilReady(id, opts = {}) {
        const deadline = Date.now() + (opts.timeout ?? 30_000);
        for (;;) {
            const pi = await this.retrieve(id);
            if (pi.status !== "creating" || Date.now() >= deadline)
                return pi;
            await sleep(opts.interval ?? 1_000);
        }
    }
}
exports.PaymentIntents = PaymentIntents;
class Refunds extends Resource {
    /** `amount` defaults to everything still refundable. */
    create(params, opts = {}) {
        return this.req("POST", "/v1/refunds", { body: { ...params }, idempotencyKey: opts.idempotencyKey });
    }
    retrieve(id) {
        return this.req("GET", `/v1/refunds/${pathId(id)}`);
    }
    list(params = {}) {
        return this.req("GET", "/v1/refunds", { query: { ...page(params), payment_intent: params.payment_intent } });
    }
    /** The refund receipt as a PDF (`receipt_not_ready` until it is issued). */
    receipt(id) {
        return this.req("GET", `/v1/refunds/${pathId(id)}/receipt`, { binary: true });
    }
}
exports.Refunds = Refunds;
class Events extends Resource {
    retrieve(id) {
        return this.req("GET", `/v1/events/${pathId(id)}`);
    }
    list(params = {}) {
        return this.req("GET", "/v1/events", {
            query: { ...page(params), type: params.type, "created[gte]": params.created_gte, "created[lte]": params.created_lte },
        });
    }
}
exports.Events = Events;
class WebhookEndpoints extends Resource {
    /** The response carries `secret` (`ucitem_whs_…`) once: store it now. */
    create(params, opts = {}) {
        return this.req("POST", "/v1/webhook_endpoints", { body: { ...params }, idempotencyKey: opts.idempotencyKey });
    }
    retrieve(id) {
        return this.req("GET", `/v1/webhook_endpoints/${pathId(id)}`);
    }
    list(params = {}) {
        return this.req("GET", "/v1/webhook_endpoints", { query: page(params) });
    }
    /** Disables the endpoint (nothing is deleted). */
    delete(id) {
        return this.req("DELETE", `/v1/webhook_endpoints/${pathId(id)}`);
    }
    /** New secret in the response; the old one stays valid for 24 h. */
    rotateSecret(id, opts = {}) {
        return this.req("POST", `/v1/webhook_endpoints/${pathId(id)}/rotate_secret`, { body: {}, idempotencyKey: opts.idempotencyKey });
    }
}
exports.WebhookEndpoints = WebhookEndpoints;
/** "TypeError: ECONNREFUSED ::1:4000" — the underlying network cause, never headers/body. */
function describeNetworkError(err) {
    if (!(err instanceof Error))
        return "error";
    const c = err.cause;
    if (!c || typeof c !== "object")
        return err.name;
    const code = typeof c.code === "string" ? c.code : typeof c.message === "string" ? c.message : "";
    const where = typeof c.address === "string" ? ` ${c.address}${typeof c.port === "number" ? `:${c.port}` : ""}` : "";
    return code ? `${err.name}: ${code}${where}` : err.name;
}
