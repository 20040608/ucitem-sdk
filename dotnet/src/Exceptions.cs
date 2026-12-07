using System;

namespace Ucitem
{
    /// <summary>
    /// Base of every SDK error. <c>Code</c> is the stable machine string to branch on;
    /// <c>RequestId</c> is what support asks for.
    /// </summary>
    public class UCItemException : Exception
    {
        public UCItemException(string message, int? httpStatus = null, string? type = null, string? code = null,
            string? param = null, string? requestId = null, string? idempotencyKey = null)
            : base(message)
        {
            HttpStatus = httpStatus;
            Type = type;
            Code = code;
            Param = param;
            RequestId = requestId;
            IdempotencyKey = idempotencyKey;
        }

        public int? HttpStatus { get; }
        public string? Type { get; }
        public string? Code { get; }
        public string? Param { get; }
        public string? RequestId { get; }
        public string? IdempotencyKey { get; }

        public override string ToString()
        {
            var head = Code != null ? Code + ": " : "";
            var tail = RequestId != null ? " (request_id=" + RequestId + ")" : "";
            return GetType().FullName + ": " + head + Message + tail;
        }
    }

    /// <summary>An error answer from the API (or a response that could not be read).</summary>
    public class ApiException : UCItemException
    {
        public ApiException(string message, int? httpStatus = null, string? type = null, string? code = null,
            string? param = null, string? requestId = null, string? idempotencyKey = null)
            : base(message, httpStatus, type, code, param, requestId, idempotencyKey) { }
    }

    /// <summary>400/422: a parameter is missing or wrong (<c>Param</c> names it).</summary>
    public class InvalidRequestException : ApiException
    {
        public InvalidRequestException(string message, int? httpStatus = null, string? type = null, string? code = null,
            string? param = null, string? requestId = null, string? idempotencyKey = null)
            : base(message, httpStatus, type, code, param, requestId, idempotencyKey) { }
    }

    /// <summary>404: no such object in this project and mode.</summary>
    public class NotFoundException : InvalidRequestException
    {
        public NotFoundException(string message, int? httpStatus = null, string? type = null, string? code = null,
            string? param = null, string? requestId = null, string? idempotencyKey = null)
            : base(message, httpStatus, type, code, param, requestId, idempotencyKey) { }
    }

    /// <summary>401: the key is missing, wrong or revoked.</summary>
    public class AuthenticationException : ApiException
    {
        public AuthenticationException(string message, int? httpStatus = null, string? type = null, string? code = null,
            string? param = null, string? requestId = null, string? idempotencyKey = null)
            : base(message, httpStatus, type, code, param, requestId, idempotencyKey) { }
    }

    /// <summary>403: the key may not do this.</summary>
    public class PermissionDeniedException : ApiException
    {
        public PermissionDeniedException(string message, int? httpStatus = null, string? type = null, string? code = null,
            string? param = null, string? requestId = null, string? idempotencyKey = null)
            : base(message, httpStatus, type, code, param, requestId, idempotencyKey) { }
    }

    /// <summary>409: the object is not in a state that allows this.</summary>
    public class StateException : ApiException
    {
        public StateException(string message, int? httpStatus = null, string? type = null, string? code = null,
            string? param = null, string? requestId = null, string? idempotencyKey = null)
            : base(message, httpStatus, type, code, param, requestId, idempotencyKey) { }
    }

    /// <summary>409/422: the Idempotency-Key was reused with different parameters, or is still in progress.</summary>
    public class IdempotencyException : StateException
    {
        public IdempotencyException(string message, int? httpStatus = null, string? type = null, string? code = null,
            string? param = null, string? requestId = null, string? idempotencyKey = null)
            : base(message, httpStatus, type, code, param, requestId, idempotencyKey) { }
    }

    /// <summary>429 after all retries; <c>RetryAfter</c> is the server's hint in seconds.</summary>
    public class RateLimitException : ApiException
    {
        public RateLimitException(string message, int? httpStatus = null, string? type = null, string? code = null,
            string? param = null, string? requestId = null, string? idempotencyKey = null, double? retryAfter = null)
            : base(message, httpStatus, type, code, param, requestId, idempotencyKey)
        {
            RetryAfter = retryAfter;
        }

        public double? RetryAfter { get; }
    }

    /// <summary>The API could not be reached. A POST may or may not have been applied: retry with the same key.</summary>
    public class ApiConnectionException : UCItemException
    {
        public ApiConnectionException(string message, string? idempotencyKey = null)
            : base(message, idempotencyKey: idempotencyKey) { }
    }

    /// <summary>No answer within the timeout (after all retries).</summary>
    public class ApiTimeoutException : ApiConnectionException
    {
        public ApiTimeoutException(string message, string? idempotencyKey = null) : base(message, idempotencyKey) { }
    }

    /// <summary>A webhook did not verify. <c>Reason</c>: malformed_header, no_valid_signature, timestamp_outside_tolerance or malformed_payload.</summary>
    public class SignatureVerificationException : UCItemException
    {
        public SignatureVerificationException(string reason, string message) : base(message, code: reason)
        {
            Reason = reason;
        }

        public string Reason { get; }
    }
}
