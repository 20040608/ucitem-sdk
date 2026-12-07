package uz.ucitem;

/** Per-call options: {@code RequestOptions.idempotencyKey("order-42")}. */
public final class RequestOptions {
    final String idempotencyKey;

    private RequestOptions(String idempotencyKey) {
        this.idempotencyKey = idempotencyKey;
    }

    /** POST only; 1–255 characters, sent exactly as given. */
    public static RequestOptions idempotencyKey(String key) {
        if (key == null || key.isEmpty() || key.length() > 255) {
            throw new IllegalArgumentException("idempotencyKey must be 1-255 characters");
        }
        return new RequestOptions(key);
    }
}
