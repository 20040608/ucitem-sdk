package uz.ucitem;

/** 400 / 404 / 422 invalid_request_error. */
public class InvalidRequestException extends ApiException {
    private static final long serialVersionUID = 1L;
    public InvalidRequestException(String message, Integer httpStatus, String type, String code, String param,
              String requestId, String idempotencyKey) {
        super(message, httpStatus, type, code, param, requestId, idempotencyKey);
    }
}
