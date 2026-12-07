package uz.ucitem;

/** 409 state_error: the object is not in a state that allows this. */
public class StateException extends ApiException {
    private static final long serialVersionUID = 1L;
    public StateException(String message, Integer httpStatus, String type, String code, String param,
              String requestId, String idempotencyKey) {
        super(message, httpStatus, type, code, param, requestId, idempotencyKey);
    }
}
