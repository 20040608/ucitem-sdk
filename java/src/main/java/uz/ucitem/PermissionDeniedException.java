package uz.ucitem;

/** 403: the project is frozen, live mode is off, or risk-blocked. */
public class PermissionDeniedException extends ApiException {
    private static final long serialVersionUID = 1L;
    public PermissionDeniedException(String message, Integer httpStatus, String type, String code, String param,
              String requestId, String idempotencyKey) {
        super(message, httpStatus, type, code, param, requestId, idempotencyKey);
    }
}
