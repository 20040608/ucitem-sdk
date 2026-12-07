import { inspect } from "node:util";
import type { Customer, Event, List, Order, OrderCreateParams, PageParams, PaymentIntent, Refund, RequestOptions, WebhookEndpoint } from "./types.js";
export declare const DEFAULT_BASE_URL = "https://api.ucitem.com";
export declare const DEFAULT_TIMEOUT_MS = 30000;
export declare const DEFAULT_MAX_RETRIES = 2;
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
export declare class UCItem {
    #private;
    readonly baseUrl: string;
    readonly livemode: boolean;
    readonly customers: Customers;
    readonly orders: Orders;
    readonly paymentIntents: PaymentIntents;
    readonly refunds: Refunds;
    readonly events: Events;
    readonly webhookEndpoints: WebhookEndpoints;
    constructor(apiKey: string, options?: ClientOptions);
    /** Never shows the key. */
    [inspect.custom](): string;
    toJSON(): Record<string, unknown>;
    /** @internal Low-level request: every resource method goes through here. */
    request<T>(method: string, path: string, call?: Call): Promise<T>;
}
type Req = <T>(method: string, path: string, call?: Call) => Promise<T>;
declare class Resource {
    protected readonly req: Req;
    constructor(req: Req);
}
export declare class Customers extends Resource {
    /** Create, or return the existing customer with this external_ref (HTTP 200). */
    create(params: {
        external_ref: string;
        email?: string;
        phone?: string;
    }, opts?: RequestOptions): Promise<Customer>;
    retrieve(id: string): Promise<Customer>;
    list(params?: PageParams & {
        external_ref?: string;
    }): Promise<List<Customer>>;
}
export declare class Orders extends Resource {
    /** `payment: { return_url }` also creates the first PaymentIntent. */
    create(params: OrderCreateParams, opts?: RequestOptions): Promise<Order>;
    retrieve(id: string): Promise<Order>;
    /** `created_gte` / `created_lte`: RFC 3339 UTC, e.g. `2026-10-15T00:00:00Z`. */
    list(params?: PageParams & {
        status?: string;
        customer?: string;
        created_gte?: string;
        created_lte?: string;
    }): Promise<List<Order>>;
    cancel(id: string, opts?: RequestOptions): Promise<Order>;
}
export declare class PaymentIntents extends Resource {
    /** 201 `requires_payment`, or 202 `creating`: then poll (`waitUntilReady`). */
    create(params: {
        order: string;
        return_url: string;
    }, opts?: RequestOptions): Promise<PaymentIntent>;
    retrieve(id: string): Promise<PaymentIntent>;
    list(params?: PageParams & {
        order?: string;
        status?: string;
    }): Promise<List<PaymentIntent>>;
    cancel(id: string, opts?: RequestOptions): Promise<PaymentIntent>;
    /** The buyer's receipt as a PDF (project language): hand it over right after the payment.
     * `StateError` `receipt_not_ready` until the provider has issued it. */
    receipt(id: string): Promise<Buffer>;
    /** Poll a `creating` PaymentIntent until it has a checkout (or ends). Milliseconds. */
    waitUntilReady(id: string, opts?: {
        timeout?: number;
        interval?: number;
    }): Promise<PaymentIntent>;
}
export declare class Refunds extends Resource {
    /** `amount` defaults to everything still refundable. */
    create(params: {
        payment_intent: string;
        amount?: number;
        reason?: string;
        note?: string;
    }, opts?: RequestOptions): Promise<Refund>;
    retrieve(id: string): Promise<Refund>;
    list(params?: PageParams & {
        payment_intent?: string;
    }): Promise<List<Refund>>;
    /** The refund receipt as a PDF (`receipt_not_ready` until it is issued). */
    receipt(id: string): Promise<Buffer>;
}
export declare class Events extends Resource {
    retrieve(id: string): Promise<Event>;
    list(params?: PageParams & {
        type?: string;
        created_gte?: string;
        created_lte?: string;
    }): Promise<List<Event>>;
}
export declare class WebhookEndpoints extends Resource {
    /** The response carries `secret` (`ucitem_whs_…`) once: store it now. */
    create(params: {
        url: string;
        enabled_events: string[];
        description?: string;
    }, opts?: RequestOptions): Promise<WebhookEndpoint>;
    retrieve(id: string): Promise<WebhookEndpoint>;
    list(params?: PageParams): Promise<List<WebhookEndpoint>>;
    /** Disables the endpoint (nothing is deleted). */
    delete(id: string): Promise<WebhookEndpoint>;
    /** New secret in the response; the old one stays valid for 24 h. */
    rotateSecret(id: string, opts?: RequestOptions): Promise<WebhookEndpoint>;
}
export {};
