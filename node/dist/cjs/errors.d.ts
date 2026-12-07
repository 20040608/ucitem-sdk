/**
 * Exceptions thrown by the SDK. API errors carry the error body's `type`, `code`, `param`,
 * `message` plus `httpStatus` and `requestId`. They never contain the API key, request
 * headers or the request body.
 */
export interface ErrorFields {
    httpStatus?: number | null;
    type?: string | null;
    code?: string | null;
    param?: string | null;
    requestId?: string | null;
    idempotencyKey?: string | null;
}
export declare class UCItemError extends Error {
    readonly httpStatus: number | null;
    readonly type: string | null;
    readonly code: string | null;
    readonly param: string | null;
    readonly requestId: string | null;
    readonly idempotencyKey: string | null;
    constructor(message: string, fields?: ErrorFields);
    toString(): string;
}
/** The API answered with an error, or with something that isn't JSON. */
export declare class APIError extends UCItemError {
}
/** 400 / 404 / 422 `invalid_request_error`. */
export declare class InvalidRequestError extends APIError {
}
/** 404 `resource_missing`: unknown id, or an object of another project or mode. */
export declare class NotFoundError extends InvalidRequestError {
}
/** 401: the key is missing, wrong or revoked. */
export declare class AuthenticationError extends APIError {
}
/** 403: project frozen/terminated, live disabled, or risk-blocked. */
export declare class PermissionDeniedError extends APIError {
}
/** 409 `state_error`. */
export declare class StateError extends APIError {
}
/** 409 `idempotency_key_reused` or `idempotency_request_in_progress`. */
export declare class IdempotencyError extends StateError {
}
/** 429: `retryAfter` is the server's hint in seconds. */
export declare class RateLimitError extends APIError {
    readonly retryAfter: number | null;
    constructor(message: string, fields?: ErrorFields & {
        retryAfter?: number | null;
    });
}
/** The request never got an HTTP answer. */
export declare class APIConnectionError extends UCItemError {
}
/** The request timed out. */
export declare class APITimeoutError extends APIConnectionError {
}
/** `reason`: `malformed_header` | `no_valid_signature` | `timestamp_outside_tolerance` |
 * `malformed_payload`. */
export declare class SignatureVerificationError extends UCItemError {
    readonly reason: string;
    constructor(reason: string, message: string);
}
export declare function fromResponse(status: number, body: unknown, meta: {
    requestId: string | null;
    idempotencyKey: string | null;
    retryAfter: number | null;
}): APIError;
