package uz.ucitem;

/**
 * Base class of every SDK exception (unchecked). API errors carry the fields of the error body
 * plus the HTTP status and request id. Exceptions never contain the API key, headers or body.
 */
public class UCItemException extends RuntimeException {
    private static final long serialVersionUID = 1L;
    private final Integer httpStatus;
    private final String type;
    private final String code;
    private final String param;
    private final String requestId;
    private final String idempotencyKey;

    public UCItemException(String message, Integer httpStatus, String type, String code, String param,
                           String requestId, String idempotencyKey) {
        super(message);
        this.httpStatus = httpStatus;
        this.type = type;
        this.code = code;
        this.param = param;
        this.requestId = requestId;
        this.idempotencyKey = idempotencyKey;
    }

    public Integer getHttpStatus() { return httpStatus; }
    public String getType() { return type; }
    public String getCode() { return code; }
    public String getParam() { return param; }
    public String getRequestId() { return requestId; }
    public String getIdempotencyKey() { return idempotencyKey; }

    @Override
    public String toString() {
        String head = code != null ? code + ": " : "";
        String tail = requestId != null ? " (request_id=" + requestId + ")" : "";
        return getClass().getName() + ": " + head + getMessage() + tail;
    }
}
