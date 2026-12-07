package uz.ucitem;

/** Any other API error (5xx, unexpected answers). */
public class ApiException extends UCItemException {
    private static final long serialVersionUID = 1L;
    public ApiException(String message, Integer httpStatus, String type, String code, String param,
              String requestId, String idempotencyKey) {
        super(message, httpStatus, type, code, param, requestId, idempotencyKey);
    }
}
