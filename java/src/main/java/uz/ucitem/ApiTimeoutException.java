package uz.ucitem;

/** The request timed out. */
public class ApiTimeoutException extends ApiConnectionException {
    private static final long serialVersionUID = 1L;
    public ApiTimeoutException(String message, Integer httpStatus, String type, String code, String param,
              String requestId, String idempotencyKey) {
        super(message, httpStatus, type, code, param, requestId, idempotencyKey);
    }
}
