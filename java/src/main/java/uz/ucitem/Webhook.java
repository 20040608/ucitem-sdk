package uz.ucitem;

import java.nio.charset.StandardCharsets;
import java.security.InvalidKeyException;
import java.security.MessageDigest;
import java.security.NoSuchAlgorithmException;
import java.util.ArrayList;
import java.util.List;
import java.util.Map;
import java.util.regex.Pattern;
import javax.crypto.Mac;
import javax.crypto.spec.SecretKeySpec;

/**
 * Webhook signature verification.
 *
 * <pre>UCITEM-Signature: t=&lt;unix seconds&gt;,v1=&lt;hex HMAC-SHA256(secret, "{t}.{raw_body}")&gt;[,v1=...]</pre>
 *
 * Verify the raw body first, parse only afterwards:
 * {@code Webhook.constructEvent(rawBody, request.getHeader("UCITEM-Signature"), secret)}. Any v1
 * may match (two are sent while a secret rotates); the timestamp must be within 300 s. Checks
 * run in this order and the first failure is the reason: malformed_header, no_valid_signature,
 * timestamp_outside_tolerance. Dedupe on the event id as well.
 */
public final class Webhook {
    public static final String HEADER = "UCITEM-Signature";
    public static final int DEFAULT_TOLERANCE = 300;
    private static final Pattern HEX64 = Pattern.compile("[0-9a-f]{64}");
    private static final Pattern DIGITS = Pattern.compile("[0-9]{1,15}");

    private Webhook() {
    }

    /** Hex HMAC-SHA256 of "{timestamp}.{raw_body}" (for your own tests). */
    public static String computeSignature(byte[] payload, String secret, long timestamp) {
        try {
            Mac mac = Mac.getInstance("HmacSHA256");
            mac.init(new SecretKeySpec(secret.getBytes(StandardCharsets.UTF_8), "HmacSHA256"));
            mac.update((timestamp + ".").getBytes(StandardCharsets.UTF_8));
            byte[] out = mac.doFinal(payload);
            StringBuilder b = new StringBuilder();
            for (byte x : out) {
                b.append(String.format("%02x", x & 0xff));
            }
            return b.toString();
        } catch (NoSuchAlgorithmException | InvalidKeyException e) {
            throw new IllegalStateException(e);
        }
    }

    public static void verifyHeader(byte[] payload, String header, String secret) {
        verifyHeader(payload, header, secret, DEFAULT_TOLERANCE, null);
    }

    /** Throws SignatureVerificationException unless the header is valid for the raw payload. */
    public static void verifyHeader(byte[] payload, String header, String secret, int tolerance, Long now) {
        if (secret == null || secret.isEmpty()) {
            throw new IllegalArgumentException("the endpoint signing secret is required");
        }
        if (tolerance < 0) {
            throw new IllegalArgumentException("tolerance must be >= 0");
        }
        if (header == null || header.isEmpty() || header.length() > 4096) {
            throw new SignatureVerificationException("malformed_header", "Missing or oversized header.");
        }
        Long t = null;
        List<String> sigs = new ArrayList<>();
        for (String part : header.split(",", -1)) {
            String p = part.trim();
            int eq = p.indexOf('=');
            if (eq <= 0) {
                throw new SignatureVerificationException("malformed_header", "Header item without '='.");
            }
            String k = p.substring(0, eq);
            String v = p.substring(eq + 1);
            if (k.equals("t")) {
                if (t != null || !DIGITS.matcher(v).matches()) {
                    throw new SignatureVerificationException("malformed_header", "Bad or repeated t=.");
                }
                t = Long.parseLong(v);
            } else if (k.equals("v1")) {
                if (!HEX64.matcher(v).matches()) {
                    throw new SignatureVerificationException("malformed_header", "v1= is not 64 hex.");
                }
                sigs.add(v);
            }
        }
        if (t == null || sigs.isEmpty()) {
            throw new SignatureVerificationException("malformed_header", "Header needs t= and v1=.");
        }
        byte[] expected = computeSignature(payload, secret, t).getBytes(StandardCharsets.US_ASCII);
        boolean ok = false;
        for (String s : sigs) { // no early exit: every candidate is compared in constant time
            ok |= MessageDigest.isEqual(expected, s.getBytes(StandardCharsets.US_ASCII));
        }
        if (!ok) {
            throw new SignatureVerificationException("no_valid_signature", "No v1 signature matches.");
        }
        long current = now != null ? now : System.currentTimeMillis() / 1000;
        if (Math.abs(current - t) > tolerance) {
            throw new SignatureVerificationException("timestamp_outside_tolerance",
                    "Timestamp is more than " + tolerance + " s from now.");
        }
    }

    public static UCItemObject constructEvent(byte[] payload, String header, String secret) {
        return constructEvent(payload, header, secret, DEFAULT_TOLERANCE, null);
    }

    public static UCItemObject constructEvent(String payload, String header, String secret) {
        return constructEvent(payload.getBytes(StandardCharsets.UTF_8), header, secret);
    }

    /** Verify, then parse. Returns the event (getString("type"), getObject("data")). */
    @SuppressWarnings("unchecked")
    public static UCItemObject constructEvent(byte[] payload, String header, String secret, int tolerance, Long now) {
        verifyHeader(payload, header, secret, tolerance, now);
        Object parsed;
        try {
            parsed = Json.parse(new String(payload, StandardCharsets.UTF_8));
        } catch (IllegalArgumentException e) {
            throw new SignatureVerificationException("malformed_payload", "Body is not JSON.");
        }
        if (!(parsed instanceof Map) || !"event".equals(((Map<String, Object>) parsed).get("object"))) {
            throw new SignatureVerificationException("malformed_payload", "Body is not an event.");
        }
        return new UCItemObject((Map<String, Object>) parsed);
    }
}
