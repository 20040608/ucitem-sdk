package uz.ucitem;

/** What the SDK knows about the HTTP exchange that produced an object. */
public final class ResponseMeta {
    public final int httpStatus;
    public final String requestId;
    public final String idempotencyKey;
    public final boolean idempotentReplayed;
    public final int attempts;

    ResponseMeta(int httpStatus, String requestId, String idempotencyKey, boolean idempotentReplayed, int attempts) {
        this.httpStatus = httpStatus;
        this.requestId = requestId;
        this.idempotencyKey = idempotencyKey;
        this.idempotentReplayed = idempotentReplayed;
        this.attempts = attempts;
    }
}
