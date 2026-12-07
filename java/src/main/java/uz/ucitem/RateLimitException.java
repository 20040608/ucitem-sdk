package uz.ucitem;

/** 429: slow down; {@link #getRetryAfter()} is the server's hint in seconds (or null). */
public class RateLimitException extends ApiException {
    private static final long serialVersionUID = 1L;
    private final Double retryAfter;

    public RateLimitException(String message, Integer httpStatus, String type, String code, String param,
                              String requestId, String idempotencyKey, Double retryAfter) {
        super(message, httpStatus, type, code, param, requestId, idempotencyKey);
        this.retryAfter = retryAfter;
    }

    public Double getRetryAfter() { return retryAfter; }
}
