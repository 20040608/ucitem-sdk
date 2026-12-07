package uz.ucitem;

/**
 * The webhook signature did not verify. {@link #getReason()}: malformed_header,
 * no_valid_signature, timestamp_outside_tolerance or malformed_payload.
 */
public class SignatureVerificationException extends UCItemException {
    private static final long serialVersionUID = 1L;
    private final String reason;

    public SignatureVerificationException(String reason, String message) {
        super(message, null, null, reason, null, null, null);
        this.reason = reason;
    }

    public String getReason() { return reason; }
}
