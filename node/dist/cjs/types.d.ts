/**
 * API v1 objects, as published in contract-tests/openapi/ucitem-v1.json (Part 2 §4.4-4.6).
 * Data shapes only: the server owns every state transition.
 */
export interface ResponseMeta {
    httpStatus: number;
    requestId: string | null;
    idempotencyKey: string | null;
    idempotentReplayed: boolean;
    attempts: number;
}
/** Every returned object carries `lastResponse` (non-enumerable: not in JSON.stringify). */
export interface WithResponse {
    readonly lastResponse?: ResponseMeta;
}
export interface Failure {
    code: string;
    message: string;
}
export interface Customer extends WithResponse {
    object: "customer";
    id: string;
    livemode: boolean;
    external_ref: string;
    created: string;
}
export type PaymentIntentStatus = "creating" | "requires_payment" | "processing" | "succeeded" | "failed" | "canceled" | "expired";
export interface PaymentIntent extends WithResponse {
    object: "payment_intent";
    id: string;
    livemode: boolean;
    order: string;
    status: PaymentIntentStatus;
    amount: number;
    currency: "UZS";
    amount_refunded: number;
    amount_refundable: number;
    checkout_url: string | null;
    return_url: string;
    failure: Failure | null;
    expires_at: string | null;
    succeeded_at: string | null;
    capture_reversed: boolean;
    created: string;
}
export interface LineItem {
    description: string;
    quantity: number;
    unit_amount: number;
    amount: number;
}
export interface Order extends WithResponse {
    object: "order";
    id: string;
    livemode: boolean;
    status: "open" | "paid" | "canceled" | "expired";
    amount: number;
    currency: "UZS";
    description: string;
    customer: string | null;
    line_items: LineItem[];
    metadata: Record<string, unknown>;
    latest_payment_intent: PaymentIntent | null;
    expires_at: string | null;
    paid_at: string | null;
    created: string;
}
export interface Refund extends WithResponse {
    object: "refund";
    id: string;
    livemode: boolean;
    payment_intent: string;
    status: "pending" | "succeeded" | "failed";
    amount: number;
    currency: "UZS";
    reason: string;
    failure: Failure | null;
    succeeded_at: string | null;
    created: string;
}
export interface WebhookEndpoint extends WithResponse {
    object: "webhook_endpoint";
    id: string;
    livemode: boolean;
    url: string;
    enabled_events: string[];
    status: "enabled" | "disabled";
    description: string | null;
    /** Only on create and rotate_secret. */
    secret?: string;
    created: string;
}
export type EventType = "order.paid" | "order.expired" | "payment_intent.succeeded" | "payment_intent.failed" | "payment_intent.canceled" | "payment_intent.expired" | "payment_intent.capture_reversed" | "refund.succeeded" | "refund.failed" | "fiscal_receipt.issued";
/** Event-only object of `fiscal_receipt.issued`: the receipt the provider issued for a
 * payment (`kind: "sale"`) or a refund. */
export interface FiscalReceipt {
    object: "fiscal_receipt";
    livemode: boolean;
    kind: "sale" | "refund";
    payment_intent: string;
    refund: string | null;
    status: "issued";
    url: string | null;
    issued_at: string;
}
export interface Event extends WithResponse {
    id: string;
    object: "event";
    type: EventType;
    api_version: "v1";
    created: string;
    livemode: boolean;
    project: string;
    data: {
        object: PaymentIntent | Order | Refund | FiscalReceipt;
    };
}
export interface List<T> extends WithResponse {
    object: "list";
    data: T[];
    has_more: boolean;
}
export interface PageParams {
    limit?: number;
    starting_after?: string;
    ending_before?: string;
}
export interface LineItemInput {
    description: string;
    quantity?: number;
    unit_amount: number;
}
export interface OrderCreateParams {
    description: string;
    line_items: LineItemInput[];
    customer?: string;
    customer_external_ref?: string;
    metadata?: Record<string, unknown>;
    expires_in?: number;
    payment?: {
        return_url: string;
    };
}
export interface RequestOptions {
    /** Use exactly this Idempotency-Key (POST only); otherwise one is generated per call. */
    idempotencyKey?: string;
}
