"use strict";
/**
 * Exceptions thrown by the SDK. API errors carry the error body's `type`, `code`, `param`,
 * `message` plus `httpStatus` and `requestId`. They never contain the API key, request
 * headers or the request body.
 */
Object.defineProperty(exports, "__esModule", { value: true });
exports.SignatureVerificationError = exports.APITimeoutError = exports.APIConnectionError = exports.RateLimitError = exports.IdempotencyError = exports.StateError = exports.PermissionDeniedError = exports.AuthenticationError = exports.NotFoundError = exports.InvalidRequestError = exports.APIError = exports.UCItemError = void 0;
exports.fromResponse = fromResponse;
class UCItemError extends Error {
    httpStatus;
    type;
    code;
    param;
    requestId;
    idempotencyKey;
    constructor(message, fields = {}) {
        super(message);
        this.name = new.target.name;
        this.httpStatus = fields.httpStatus ?? null;
        this.type = fields.type ?? null;
        this.code = fields.code ?? null;
        this.param = fields.param ?? null;
        this.requestId = fields.requestId ?? null;
        this.idempotencyKey = fields.idempotencyKey ?? null;
    }
    toString() {
        const head = this.code ? `${this.code}: ` : "";
        const tail = this.requestId ? ` (request_id=${this.requestId})` : "";
        return `${this.name}: ${head}${this.message}${tail}`;
    }
}
exports.UCItemError = UCItemError;
/** The API answered with an error, or with something that isn't JSON. */
class APIError extends UCItemError {
}
exports.APIError = APIError;
/** 400 / 404 / 422 `invalid_request_error`. */
class InvalidRequestError extends APIError {
}
exports.InvalidRequestError = InvalidRequestError;
/** 404 `resource_missing`: unknown id, or an object of another project or mode. */
class NotFoundError extends InvalidRequestError {
}
exports.NotFoundError = NotFoundError;
/** 401: the key is missing, wrong or revoked. */
class AuthenticationError extends APIError {
}
exports.AuthenticationError = AuthenticationError;
/** 403: project frozen/terminated, live disabled, or risk-blocked. */
class PermissionDeniedError extends APIError {
}
exports.PermissionDeniedError = PermissionDeniedError;
/** 409 `state_error`. */
class StateError extends APIError {
}
exports.StateError = StateError;
/** 409 `idempotency_key_reused` or `idempotency_request_in_progress`. */
class IdempotencyError extends StateError {
}
exports.IdempotencyError = IdempotencyError;
/** 429: `retryAfter` is the server's hint in seconds. */
class RateLimitError extends APIError {
    retryAfter;
    constructor(message, fields = {}) {
        super(message, fields);
        this.retryAfter = fields.retryAfter ?? null;
    }
}
exports.RateLimitError = RateLimitError;
/** The request never got an HTTP answer. */
class APIConnectionError extends UCItemError {
}
exports.APIConnectionError = APIConnectionError;
/** The request timed out. */
class APITimeoutError extends APIConnectionError {
}
exports.APITimeoutError = APITimeoutError;
/** `reason`: `malformed_header` | `no_valid_signature` | `timestamp_outside_tolerance` |
 * `malformed_payload`. */
class SignatureVerificationError extends UCItemError {
    reason;
    constructor(reason, message) {
        super(message, { code: reason });
        this.reason = reason;
    }
}
exports.SignatureVerificationError = SignatureVerificationError;
const BY_TYPE = {
    invalid_request_error: InvalidRequestError,
    authentication_error: AuthenticationError,
    permission_error: PermissionDeniedError,
    state_error: StateError,
    rate_limit_error: RateLimitError,
    api_error: APIError,
};
function str(v) {
    return v === null || v === undefined || v === "" ? null : String(v);
}
function fromResponse(status, body, meta) {
    const err = body && typeof body === "object" && "error" in body
        ? body.error
        : undefined;
    if (!err || typeof err !== "object") {
        return new APIError(`Unexpected response from the API (HTTP ${status}).`, {
            httpStatus: status,
            type: "api_error",
            requestId: meta.requestId,
            idempotencyKey: meta.idempotencyKey,
        });
    }
    const e = err;
    const type = str(e["type"]) ?? "api_error";
    const code = str(e["code"]);
    let cls = BY_TYPE[type] ?? APIError;
    if (status === 404 && cls === InvalidRequestError)
        cls = NotFoundError;
    if (cls === StateError && (code ?? "").startsWith("idempotency_"))
        cls = IdempotencyError;
    const fields = {
        httpStatus: status,
        type,
        code,
        param: str(e["param"]),
        requestId: str(e["request_id"]) ?? meta.requestId,
        idempotencyKey: meta.idempotencyKey,
    };
    const message = str(e["message"]) ?? `HTTP ${status}`;
    if (cls === RateLimitError)
        return new RateLimitError(message, { ...fields, retryAfter: meta.retryAfter });
    return new cls(message, fields);
}
