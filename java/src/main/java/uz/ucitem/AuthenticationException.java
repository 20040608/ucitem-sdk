package uz.ucitem;

/** 401: the key is missing, wrong or revoked. */
public class AuthenticationException extends ApiException {
    private static final long serialVersionUID = 1L;
    public AuthenticationException(String message, Integer httpStatus, String type, String code, String param,
              String requestId, String idempotencyKey) {
        super(message, httpStatus, type, code, param, requestId, idempotencyKey);
    }
}
