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
import { randomUUID } from "node:crypto";
import { inspect } from "node:util";

import { APIConnectionError, APITimeoutError, fromResponse } from "./errors.js";
import type {
  Customer,
  Event,
  List,
  Order,
  OrderCreateParams,
  PageParams,
  PaymentIntent,
  Refund,
  RequestOptions,
  ResponseMeta,
  WebhookEndpoint,
} from "./types.js";
import { VERSION } from "./version.js";

export const DEFAULT_BASE_URL = "https://api.ucitem.com";
export const DEFAULT_TIMEOUT_MS = 30_000;
export const DEFAULT_MAX_RETRIES = 2;
const MAX_RETRY_DELAY_MS = 8_000;
const MAX_RETRY_AFTER_MS = 60_000;
const RETRY_STATUSES = new Set([500, 502, 503, 504]);
const LOCAL_HOSTS = new Set(["localhost", "127.0.0.1", "[::1]", "::1"]);

export interface ClientOptions {
  /** Default: `$UCITEM_API_BASE` (a local server) if set, else https://api.ucitem.com. */
  baseUrl?: string;
  /** Milliseconds per attempt; finite and > 0. Default 30 000. */
  timeout?: number;
  /** 0-10, default 2. */
  maxRetries?: number;
  /** Milliseconds; first backoff step (doubles, jittered). Default 500; 0 in tests. */
  retryBaseDelay?: number;
  /** Injected fetch (tests). Defaults to the global fetch. */
  fetch?: typeof fetch;
}

type Query = Record<string, string | number | boolean | undefined | null>;
type Body = Record<string, unknown>;
interface Call {
  query?: Query;
  body?: Body;
  idempotencyKey?: string | undefined;
  /** A PDF body (the receipt): resolves to a Buffer instead of an object. */
  binary?: boolean;
}

// Keys issued before 2026-12-05 start sk_test_/sk_live_ and still work.
const KEY_PREFIXES = ["ucitem_test_", "ucitem_live_", "sk_test_", "sk_live_"];
const LIVE_PREFIXES = ["ucitem_live_", "sk_live_"];

function checkKey(apiKey: unknown): string {
  if (typeof apiKey !== "string" || !KEY_PREFIXES.some((p) => apiKey.startsWith(p))) {
    throw new TypeError("apiKey must be a secret key starting with ucitem_test_ or ucitem_live_");
  }
  return apiKey;
}

function checkBaseUrl(raw: string): string {
  let u: URL;
  try {
    u = new URL(raw);
  } catch {
    throw new TypeError("baseUrl must be https:// (plain http only for localhost)");
  }
  const host = u.hostname.toLowerCase();
  if ((u.protocol === "https:" && host) || (u.protocol === "http:" && LOCAL_HOSTS.has(host))) {
    return raw.replace(/\/+$/, "");
  }
  throw new TypeError("baseUrl must be https:// (plain http only for localhost)");
}

function checkNumber(name: string, v: number, min: number, max: number): number {
  if (typeof v !== "number" || !Number.isFinite(v) || v < min || v > max) {
    throw new TypeError(`${name} must be a finite number in [${min}, ${max}]`);
  }
  return v;
}

function dropUndefined(o: Body | undefined): Body {
  const out: Body = {};
  for (const [k, v] of Object.entries(o ?? {})) if (v !== undefined && v !== null) out[k] = v;
  return out;
}

function pathId(id: string): string {
  if (typeof id !== "string" || id.length === 0) throw new TypeError("id must be a non-empty string");
  return encodeURIComponent(id);
}

function sleep(ms: number): Promise<void> {
  return ms > 0 ? new Promise((r) => setTimeout(r, ms)) : Promise.resolve();
}

function retryAfterMs(h: Headers): number | null {
  const raw = h.get("retry-after");
  if (raw === null) return null;
  const s = Number(raw);
  return Number.isFinite(s) ? s * 1000 : null;
}

function shouldRetryStatus(status: number, body: unknown): boolean {
  if (RETRY_STATUSES.has(status) || status === 429) return true;
  if (status === 409 && body && typeof body === "object") {
    const err = (body as { error?: { code?: unknown } }).error;
    return err?.code === "idempotency_request_in_progress";
  }
  return false;
}

export class UCItem {
  readonly #apiKey: string;
  readonly baseUrl: string;
  readonly livemode: boolean;
  readonly #timeout: number;
  readonly #maxRetries: number;
  readonly #retryBaseDelay: number;
  readonly #fetch: typeof fetch;
  readonly #userAgent: string;

  readonly customers: Customers;
  readonly orders: Orders;
  readonly paymentIntents: PaymentIntents;
  readonly refunds: Refunds;
  readonly events: Events;
  readonly webhookEndpoints: WebhookEndpoints;

  constructor(apiKey: string, options: ClientOptions = {}) {
    this.#apiKey = checkKey(apiKey);
    this.livemode = LIVE_PREFIXES.some((p) => apiKey.startsWith(p));
    this.baseUrl = checkBaseUrl(options.baseUrl ?? (process.env["UCITEM_API_BASE"] || DEFAULT_BASE_URL));
    this.#timeout = checkNumber("timeout", options.timeout ?? DEFAULT_TIMEOUT_MS, 1, 600_000);
    this.#maxRetries = checkNumber("maxRetries", options.maxRetries ?? DEFAULT_MAX_RETRIES, 0, 10);
    if (!Number.isInteger(this.#maxRetries)) throw new TypeError("maxRetries must be an integer");
    this.#retryBaseDelay = checkNumber("retryBaseDelay", options.retryBaseDelay ?? 500, 0, 60_000);
    const f = options.fetch ?? globalThis.fetch;
    if (typeof f !== "function") throw new TypeError("global fetch is missing: Node >= 18 is required");
    this.#fetch = f;
    this.#userAgent = `ucitem-node/${VERSION} (node ${process.version}; ${process.platform})`;
    const req = this.request.bind(this);
    this.customers = new Customers(req);
    this.orders = new Orders(req);
    this.paymentIntents = new PaymentIntents(req);
    this.refunds = new Refunds(req);
    this.events = new Events(req);
    this.webhookEndpoints = new WebhookEndpoints(req);
  }

  /** Never shows the key. */
  [inspect.custom](): string {
    return `UCItem { mode: '${this.livemode ? "live" : "test"}', baseUrl: '${this.baseUrl}' }`;
  }

  toJSON(): Record<string, unknown> {
    return { mode: this.livemode ? "live" : "test", baseUrl: this.baseUrl };
  }

  /** @internal Low-level request: every resource method goes through here. */
  async request<T>(method: string, path: string, call: Call = {}): Promise<T> {
    method = method.toUpperCase();
    const headers: Record<string, string> = {
      Authorization: `Bearer ${this.#apiKey}`,
      Accept: call.binary ? "application/pdf" : "application/json",
      "User-Agent": this.#userAgent,
    };
    let url = this.baseUrl + path;
    const q = new URLSearchParams();
    for (const [k, v] of Object.entries(call.query ?? {})) if (v !== undefined && v !== null) q.set(k, String(v));
    if ([...q.keys()].length) url += `?${q.toString()}`;
    let body: string | undefined;
    let key: string | null = null;
    if (method === "POST") {
      if (call.idempotencyKey !== undefined) {
        if (typeof call.idempotencyKey !== "string" || call.idempotencyKey.length < 1 || call.idempotencyKey.length > 255) {
          throw new TypeError("idempotencyKey must be 1-255 characters");
        }
        key = call.idempotencyKey; // the caller's key, exactly as given
      } else {
        key = `ucitem-node-${randomUUID()}`; // one per call, reused by every retry
      }
      headers["Idempotency-Key"] = key;
      headers["Content-Type"] = "application/json";
      body = JSON.stringify(dropUndefined(call.body));
    } else if (call.idempotencyKey !== undefined) {
      throw new TypeError("idempotencyKey applies to POST requests only");
    }

    for (let attempt = 1; ; attempt++) {
      const last = attempt > this.#maxRetries;
      let res: Response;
      let text: string;
      let raw: Buffer | null = null;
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
        } else {
          text = await res.text();
        }
      } catch (err) {
        const timeout = err instanceof Error && (err.name === "TimeoutError" || err.name === "AbortError");
        if (last) {
          const Cls = timeout ? APITimeoutError : APIConnectionError;
          const what = timeout ? "timed out" : `failed (${describeNetworkError(err)})`;
          const e = new Cls(`Request to ${method} ${path} ${what}.`, { idempotencyKey: key });
          Object.defineProperty(e, "cause", { value: err, enumerable: false });
          throw e;
        }
        await sleep(this.#delay(attempt, null));
        continue;
      }
      let parsed: unknown = null;
      try {
        parsed = text ? JSON.parse(text) : null;
      } catch {
        parsed = null;
      }
      if (!last && shouldRetryStatus(res.status, parsed)) {
        await sleep(this.#delay(attempt, retryAfterMs(res.headers)));
        continue;
      }
      const requestId = res.headers.get("request-id");
      if (call.binary && raw !== null && res.status >= 200 && res.status < 300) return raw as T;
      if (res.status >= 200 && res.status < 300 && parsed && typeof parsed === "object") {
        const meta: ResponseMeta = {
          httpStatus: res.status,
          requestId,
          idempotencyKey: key,
          idempotentReplayed: res.headers.get("idempotent-replayed") === "true",
          attempts: attempt,
        };
        Object.defineProperty(parsed, "lastResponse", { value: meta, enumerable: false });
        return parsed as T;
      }
      throw fromResponse(res.status, parsed, {
        requestId,
        idempotencyKey: key,
        retryAfter: (() => {
          const ms = retryAfterMs(res.headers);
          return ms === null ? null : ms / 1000;
        })(),
      });
    }
  }

  #delay(attempt: number, retryAfter: number | null): number {
    if (retryAfter !== null) return Math.min(Math.max(retryAfter, 0), MAX_RETRY_AFTER_MS);
    const base = Math.min(this.#retryBaseDelay * 2 ** (attempt - 1), MAX_RETRY_DELAY_MS);
    return base * (0.75 + Math.random() / 4);
  }
}

type Req = <T>(method: string, path: string, call?: Call) => Promise<T>;

function page(p: PageParams | undefined): Query {
  return { limit: p?.limit, starting_after: p?.starting_after, ending_before: p?.ending_before };
}

class Resource {
  constructor(protected readonly req: Req) {}
}

export class Customers extends Resource {
  /** Create, or return the existing customer with this external_ref (HTTP 200). */
  create(params: { external_ref: string; email?: string; phone?: string }, opts: RequestOptions = {}): Promise<Customer> {
    return this.req("POST", "/v1/customers", { body: { ...params }, idempotencyKey: opts.idempotencyKey });
  }
  retrieve(id: string): Promise<Customer> {
    return this.req("GET", `/v1/customers/${pathId(id)}`);
  }
  list(params: PageParams & { external_ref?: string } = {}): Promise<List<Customer>> {
    return this.req("GET", "/v1/customers", { query: { ...page(params), external_ref: params.external_ref } });
  }
}

export class Orders extends Resource {
  /** `payment: { return_url }` also creates the first PaymentIntent. */
  create(params: OrderCreateParams, opts: RequestOptions = {}): Promise<Order> {
    return this.req("POST", "/v1/orders", { body: { ...params }, idempotencyKey: opts.idempotencyKey });
  }
  retrieve(id: string): Promise<Order> {
    return this.req("GET", `/v1/orders/${pathId(id)}`);
  }
  /** `created_gte` / `created_lte`: RFC 3339 UTC, e.g. `2026-10-15T00:00:00Z`. */
  list(
    params: PageParams & { status?: string; customer?: string; created_gte?: string; created_lte?: string } = {},
  ): Promise<List<Order>> {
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
  cancel(id: string, opts: RequestOptions = {}): Promise<Order> {
    return this.req("POST", `/v1/orders/${pathId(id)}/cancel`, { body: {}, idempotencyKey: opts.idempotencyKey });
  }
}

export class PaymentIntents extends Resource {
  /** 201 `requires_payment`, or 202 `creating`: then poll (`waitUntilReady`). */
  create(params: { order: string; return_url: string }, opts: RequestOptions = {}): Promise<PaymentIntent> {
    return this.req("POST", "/v1/payment_intents", { body: { ...params }, idempotencyKey: opts.idempotencyKey });
  }
  retrieve(id: string): Promise<PaymentIntent> {
    return this.req("GET", `/v1/payment_intents/${pathId(id)}`);
  }
  list(params: PageParams & { order?: string; status?: string } = {}): Promise<List<PaymentIntent>> {
    return this.req("GET", "/v1/payment_intents", { query: { ...page(params), order: params.order, status: params.status } });
  }
  cancel(id: string, opts: RequestOptions = {}): Promise<PaymentIntent> {
    return this.req("POST", `/v1/payment_intents/${pathId(id)}/cancel`, { body: {}, idempotencyKey: opts.idempotencyKey });
  }
  /** The buyer's receipt as a PDF (project language): hand it over right after the payment.
   * `StateError` `receipt_not_ready` until the provider has issued it. */
  receipt(id: string): Promise<Buffer> {
    return this.req("GET", `/v1/payment_intents/${pathId(id)}/receipt`, { binary: true });
  }
  /** Poll a `creating` PaymentIntent until it has a checkout (or ends). Milliseconds. */
  async waitUntilReady(id: string, opts: { timeout?: number; interval?: number } = {}): Promise<PaymentIntent> {
    const deadline = Date.now() + (opts.timeout ?? 30_000);
    for (;;) {
      const pi = await this.retrieve(id);
      if (pi.status !== "creating" || Date.now() >= deadline) return pi;
      await sleep(opts.interval ?? 1_000);
    }
  }
}

export class Refunds extends Resource {
  /** `amount` defaults to everything still refundable. */
  create(
    params: { payment_intent: string; amount?: number; reason?: string; note?: string },
    opts: RequestOptions = {},
  ): Promise<Refund> {
    return this.req("POST", "/v1/refunds", { body: { ...params }, idempotencyKey: opts.idempotencyKey });
  }
  retrieve(id: string): Promise<Refund> {
    return this.req("GET", `/v1/refunds/${pathId(id)}`);
  }
  list(params: PageParams & { payment_intent?: string } = {}): Promise<List<Refund>> {
    return this.req("GET", "/v1/refunds", { query: { ...page(params), payment_intent: params.payment_intent } });
  }
  /** The refund receipt as a PDF (`receipt_not_ready` until it is issued). */
  receipt(id: string): Promise<Buffer> {
    return this.req("GET", `/v1/refunds/${pathId(id)}/receipt`, { binary: true });
  }
}

export class Events extends Resource {
  retrieve(id: string): Promise<Event> {
    return this.req("GET", `/v1/events/${pathId(id)}`);
  }
  list(params: PageParams & { type?: string; created_gte?: string; created_lte?: string } = {}): Promise<List<Event>> {
    return this.req("GET", "/v1/events", {
      query: { ...page(params), type: params.type, "created[gte]": params.created_gte, "created[lte]": params.created_lte },
    });
  }
}

export class WebhookEndpoints extends Resource {
  /** The response carries `secret` (`ucitem_whs_…`) once: store it now. */
  create(
    params: { url: string; enabled_events: string[]; description?: string },
    opts: RequestOptions = {},
  ): Promise<WebhookEndpoint> {
    return this.req("POST", "/v1/webhook_endpoints", { body: { ...params }, idempotencyKey: opts.idempotencyKey });
  }
  retrieve(id: string): Promise<WebhookEndpoint> {
    return this.req("GET", `/v1/webhook_endpoints/${pathId(id)}`);
  }
  list(params: PageParams = {}): Promise<List<WebhookEndpoint>> {
    return this.req("GET", "/v1/webhook_endpoints", { query: page(params) });
  }
  /** Disables the endpoint (nothing is deleted). */
  delete(id: string): Promise<WebhookEndpoint> {
    return this.req("DELETE", `/v1/webhook_endpoints/${pathId(id)}`);
  }
  /** New secret in the response; the old one stays valid for 24 h. */
  rotateSecret(id: string, opts: RequestOptions = {}): Promise<WebhookEndpoint> {
    return this.req("POST", `/v1/webhook_endpoints/${pathId(id)}/rotate_secret`, { body: {}, idempotencyKey: opts.idempotencyKey });
  }
}

/** "TypeError: ECONNREFUSED ::1:4000" — the underlying network cause, never headers/body. */
function describeNetworkError(err: unknown): string {
  if (!(err instanceof Error)) return "error";
  const c = (err as { cause?: unknown }).cause as
    | { code?: unknown; address?: unknown; port?: unknown; message?: unknown }
    | undefined;
  if (!c || typeof c !== "object") return err.name;
  const code = typeof c.code === "string" ? c.code : typeof c.message === "string" ? c.message : "";
  const where =
    typeof c.address === "string" ? ` ${c.address}${typeof c.port === "number" ? `:${c.port}` : ""}` : "";
  return code ? `${err.name}: ${code}${where}` : err.name;
}
