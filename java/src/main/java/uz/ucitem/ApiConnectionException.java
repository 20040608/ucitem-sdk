package uz.ucitem;

/** The request got no answer (network, DNS, TLS). */
public class ApiConnectionException extends UCItemException {
    private static final long serialVersionUID = 1L;
    public ApiConnectionException(String message, Integer httpStatus, String type, String code, String param,
              String requestId, String idempotencyKey) {
        super(message, httpStatus, type, code, param, requestId, idempotencyKey);
    }
}
