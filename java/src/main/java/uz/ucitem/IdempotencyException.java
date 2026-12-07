package uz.ucitem;

/** 409 idempotency_key_reused or idempotency_request_in_progress. */
public class IdempotencyException extends StateException {
    private static final long serialVersionUID = 1L;
    public IdempotencyException(String message, Integer httpStatus, String type, String code, String param,
              String requestId, String idempotencyKey) {
        super(message, httpStatus, type, code, param, requestId, idempotencyKey);
    }
}
