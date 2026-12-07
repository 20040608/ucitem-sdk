package uz.ucitem;

/** 404 resource_missing: unknown id, or an object of another project or mode. */
public class NotFoundException extends InvalidRequestException {
    private static final long serialVersionUID = 1L;
    public NotFoundException(String message, Integer httpStatus, String type, String code, String param,
              String requestId, String idempotencyKey) {
        super(message, httpStatus, type, code, param, requestId, idempotencyKey);
    }
}
