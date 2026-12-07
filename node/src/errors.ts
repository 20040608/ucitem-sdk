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

export class UCItemError extends Error {
  readonly httpStatus: number | null;
  readonly type: string | null;
  readonly code: string | null;
  readonly param: string | null;
  readonly requestId: string | null;
  readonly idempotencyKey: string | null;

  constructor(message: string, fields: ErrorFields = {}) {
    super(message);
    this.name = new.target.name;
    this.httpStatus = fields.httpStatus ?? null;
    this.type = fields.type ?? null;
    this.code = fields.code ?? null;
    this.param = fields.param ?? null;
    this.requestId = fields.requestId ?? null;
    this.idempotencyKey = fields.idempotencyKey ?? null;
  }

  override toString(): string {
    const head = this.code ? `${this.code}: ` : "";
    const tail = this.requestId ? ` (request_id=${this.requestId})` : "";
    return `${this.name}: ${head}${this.message}${tail}`;
  }
}

/** The API answered with an error, or with something that isn't JSON. */
export class APIError extends UCItemError {}
/** 400 / 404 / 422 `invalid_request_error`. */
export class InvalidRequestError extends APIError {}
/** 404 `resource_missing`: unknown id, or an object of another project or mode. */
export class NotFoundError extends InvalidRequestError {}
/** 401: the key is missing, wrong or revoked. */
export class AuthenticationError extends APIError {}
/** 403: project frozen/terminated, live disabled, or risk-blocked. */
export class PermissionDeniedError extends APIError {}
/** 409 `state_error`. */
export class StateError extends APIError {}
/** 409 `idempotency_key_reused` or `idempotency_request_in_progress`. */
export class IdempotencyError extends StateError {}
/** 429: `retryAfter` is the server's hint in seconds. */
export class RateLimitError extends APIError {
  readonly retryAfter: number | null;
  constructor(message: string, fields: ErrorFields & { retryAfter?: number | null } = {}) {
    super(message, fields);
    this.retryAfter = fields.retryAfter ?? null;
  }
}
/** The request never got an HTTP answer. */
export class APIConnectionError extends UCItemError {}
/** The request timed out. */
export class APITimeoutError extends APIConnectionError {}

/** `reason`: `malformed_header` | `no_valid_signature` | `timestamp_outside_tolerance` |
 * `malformed_payload`. */
export class SignatureVerificationError extends UCItemError {
  readonly reason: string;
  constructor(reason: string, message: string) {
    super(message, { code: reason });
    this.reason = reason;
  }
}

const BY_TYPE: Record<string, typeof APIError> = {
  invalid_request_error: InvalidRequestError,
  authentication_error: AuthenticationError,
  permission_error: PermissionDeniedError,
  state_error: StateError,
  rate_limit_error: RateLimitError,
  api_error: APIError,
};

function str(v: unknown): string | null {
  return v === null || v === undefined || v === "" ? null : String(v);
}

export function fromResponse(
  status: number,
  body: unknown,
  meta: { requestId: string | null; idempotencyKey: string | null; retryAfter: number | null },
): APIError {
  const err =
    body && typeof body === "object" && "error" in body
      ? (body as { error: unknown }).error
      : undefined;
  if (!err || typeof err !== "object") {
    return new APIError(`Unexpected response from the API (HTTP ${status}).`, {
      httpStatus: status,
      type: "api_error",
      requestId: meta.requestId,
      idempotencyKey: meta.idempotencyKey,
    });
  }
  const e = err as Record<string, unknown>;
  const type = str(e["type"]) ?? "api_error";
  const code = str(e["code"]);
  let cls: typeof APIError = BY_TYPE[type] ?? APIError;
  if (status === 404 && cls === InvalidRequestError) cls = NotFoundError;
  if (cls === StateError && (code ?? "").startsWith("idempotency_")) cls = IdempotencyError;
  const fields = {
    httpStatus: status,
    type,
    code,
    param: str(e["param"]),
    requestId: str(e["request_id"]) ?? meta.requestId,
    idempotencyKey: meta.idempotencyKey,
  };
  const message = str(e["message"]) ?? `HTTP ${status}`;
  if (cls === RateLimitError) return new RateLimitError(message, { ...fields, retryAfter: meta.retryAfter });
  return new cls(message, fields);
}
