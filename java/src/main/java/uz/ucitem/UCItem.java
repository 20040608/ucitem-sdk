package uz.ucitem;

import java.io.IOException;
import java.net.ProxySelector;
import java.net.URI;
import java.net.URLEncoder;
import java.net.http.HttpClient;
import java.net.http.HttpConnectTimeoutException;
import java.net.http.HttpRequest;
import java.net.http.HttpResponse;
import java.net.http.HttpTimeoutException;
import java.nio.charset.StandardCharsets;
import java.time.Duration;
import java.util.Arrays;
import java.util.HashSet;
import java.util.LinkedHashMap;
import java.util.List;
import java.util.Locale;
import java.util.Map;
import java.util.Set;
import java.util.UUID;
import java.util.concurrent.ThreadLocalRandom;

/**
 * The UCITEM API v1 client (Java 11+, no dependencies; thread-safe).
 *
 * <pre>{@code
 * UCItem client = new UCItem(System.getenv("UCITEM_API_KEY"));
 * UCItemObject order = client.orders().create(Map.of(
 *     "description", "Pro, 1 month",
 *     "line_items", List.of(Map.of("description", "Pro, 1 month", "quantity", 1, "unit_amount", 5_000_000)),
 *     "payment", Map.of("return_url", "https://t.me/my_bot")));
 * }</pre>
 *
 * <p>Idempotency and retries: every POST carries an Idempotency-Key (yours, exactly as given,
 * or a random one made once per call); a retry re-sends the identical request with the same
 * key, so a POST the server already committed is replayed, never applied twice. Retries happen
 * on connection errors, timeouts, 429, 409 idempotency_request_in_progress and
 * 500/502/503/504, with exponential backoff and jitter (Retry-After honoured, capped). No other
 * 4xx is retried.
 */
public final class UCItem {
    public static final String DEFAULT_BASE_URL = "https://api.ucitem.com";
    public static final String VERSION = "0.1.0";
    private static final double MAX_RETRY_DELAY = 8.0;
    private static final double MAX_RETRY_AFTER = 60.0;
    private static final Set<String> LOCAL = new HashSet<>(Arrays.asList("localhost", "127.0.0.1", "::1", "[::1]"));

    /** Client options; every setter returns {@code this}. */
    public static final class Options {
        String baseUrl;
        Duration timeout = Duration.ofSeconds(30);
        int maxRetries = 2;
        Duration retryBaseDelay = Duration.ofMillis(500);
        HttpClient httpClient;

        /** {@code $UCITEM_API_BASE} or https://api.ucitem.com; http:// only for localhost. */
        public Options baseUrl(String v) { baseUrl = v; return this; }
        /** Per attempt; must be > 0. */
        public Options timeout(Duration v) { timeout = v; return this; }
        /** 0–10. */
        public Options maxRetries(int v) { maxRetries = v; return this; }
        /** First wait (doubles, jittered, at most 8 s). */
        public Options retryBaseDelay(Duration v) { retryBaseDelay = v; return this; }
        /** Your own java.net.http.HttpClient (proxy, executor). Redirects must stay off. */
        public Options httpClient(HttpClient v) { httpClient = v; return this; }
    }

    private final String apiKey;
    private final String baseUrl;
    private final Duration timeout;
    private final int maxRetries;
    private final double retryBase;
    private final HttpClient http;
    private final String userAgent;

    private final Customers customers = new Customers();
    private final Orders orders = new Orders();
    private final PaymentIntents paymentIntents = new PaymentIntents();
    private final Refunds refunds = new Refunds();
    private final Events events = new Events();
    private final WebhookEndpoints webhookEndpoints = new WebhookEndpoints();

    public UCItem(String apiKey) {
        this(apiKey, new Options());
    }

    public UCItem(String apiKey, Options o) {
        if (apiKey == null || !startsWithAny(apiKey, "ucitem_test_", "ucitem_live_", "sk_test_", "sk_live_")) {
            throw new IllegalArgumentException("apiKey must be a secret key starting with ucitem_test_ or ucitem_live_");
        }
        String base = o.baseUrl != null ? o.baseUrl : System.getenv("UCITEM_API_BASE");
        if (base == null || base.isEmpty()) {
            base = DEFAULT_BASE_URL;
        }
        URI u;
        try {
            u = URI.create(base);
        } catch (IllegalArgumentException e) {
            throw new IllegalArgumentException("baseUrl must be https:// (plain http only for localhost)");
        }
        String host = u.getHost() == null ? "" : u.getHost().toLowerCase(Locale.ROOT);
        boolean ok = ("https".equals(u.getScheme()) && !host.isEmpty()) || ("http".equals(u.getScheme()) && LOCAL.contains(host));
        if (!ok) {
            throw new IllegalArgumentException("baseUrl must be https:// (plain http only for localhost)");
        }
        if (o.timeout == null || o.timeout.isNegative() || o.timeout.isZero()) {
            throw new IllegalArgumentException("timeout must be > 0");
        }
        if (o.maxRetries < 0 || o.maxRetries > 10) {
            throw new IllegalArgumentException("maxRetries must be between 0 and 10");
        }
        if (o.retryBaseDelay == null || o.retryBaseDelay.isNegative()) {
            throw new IllegalArgumentException("retryBaseDelay must be >= 0");
        }
        this.apiKey = apiKey;
        this.baseUrl = base.replaceAll("/+$", "");
        this.timeout = o.timeout;
        this.maxRetries = o.maxRetries;
        this.retryBase = o.retryBaseDelay.toMillis() / 1000.0;
        Duration connect = o.timeout.compareTo(Duration.ofSeconds(10)) < 0 ? o.timeout : Duration.ofSeconds(10);
        this.http = o.httpClient != null ? o.httpClient : HttpClient.newBuilder()
                .connectTimeout(connect)
                .followRedirects(HttpClient.Redirect.NEVER)
                .proxy(ProxySelector.getDefault())
                .build();
        this.userAgent = "ucitem-java/" + VERSION + " (java " + System.getProperty("java.version") + "; "
                + System.getProperty("os.name", "unknown").toLowerCase(Locale.ROOT) + ")";
    }

    public Customers customers() { return customers; }
    public Orders orders() { return orders; }
    public PaymentIntents paymentIntents() { return paymentIntents; }
    public Refunds refunds() { return refunds; }
    public Events events() { return events; }
    public WebhookEndpoints webhookEndpoints() { return webhookEndpoints; }

    public boolean isLivemode() {
        return startsWithAny(apiKey, "ucitem_live_", "sk_live_");
    }

    /** Keys issued before 2026-12-05 start sk_test_/sk_live_ and still work. */
    private static boolean startsWithAny(String value, String... prefixes) {
        for (String p : prefixes) {
            if (value.startsWith(p)) return true;
        }
        return false;
    }

    /** Never the key. */
    @Override
    public String toString() {
        return "UCItem{mode=" + (isLivemode() ? "live" : "test") + ", baseUrl=" + baseUrl + "}";
    }

    // ------------------------------------------------------------------------- transport

    private static final class Answer {
        final int status;
        final HttpResponse<byte[]> response;
        final String key;
        final int attempts;

        Answer(int status, HttpResponse<byte[]> response, String key, int attempts) {
            this.status = status;
            this.response = response;
            this.key = key;
            this.attempts = attempts;
        }

        String header(String name) {
            return response.headers().firstValue(name).orElse(null);
        }
    }

    private static String enc(String s) {
        return URLEncoder.encode(s, StandardCharsets.UTF_8).replace("+", "%20");
    }

    private Answer send(String method, String path, Map<String, Object> query, Map<String, Object> body,
                        RequestOptions options, String accept) {
        StringBuilder url = new StringBuilder(baseUrl).append(path);
        if (query != null) {
            String sep = "?";
            for (Map.Entry<String, Object> e : query.entrySet()) {
                if (e.getValue() == null) {
                    continue;
                }
                url.append(sep).append(enc(e.getKey())).append('=').append(enc(String.valueOf(e.getValue())));
                sep = "&";
            }
        }
        String key = null;
        byte[] content = null;
        if ("POST".equals(method)) {
            key = options != null ? options.idempotencyKey : "ucitem-java-" + UUID.randomUUID();
            Map<String, Object> clean = new LinkedHashMap<>();
            if (body != null) {
                for (Map.Entry<String, Object> e : body.entrySet()) {
                    if (e.getValue() != null) {
                        clean.put(e.getKey(), e.getValue());
                    }
                }
            }
            content = Json.stringify(clean).getBytes(StandardCharsets.UTF_8);
        } else if (options != null) {
            throw new IllegalArgumentException("idempotencyKey applies to POST requests only");
        }
        for (int attempt = 1; ; attempt++) {
            HttpRequest.Builder rb = HttpRequest.newBuilder(URI.create(url.toString()))
                    .timeout(timeout)
                    .header("Authorization", "Bearer " + apiKey)
                    .header("Accept", accept)
                    .header("User-Agent", userAgent);
            if (content != null) {
                rb.header("Idempotency-Key", key).header("Content-Type", "application/json")
                        .method(method, HttpRequest.BodyPublishers.ofByteArray(content));
            } else {
                rb.method(method, HttpRequest.BodyPublishers.noBody());
            }
            HttpResponse<byte[]> resp;
            try {
                resp = http.send(rb.build(), HttpResponse.BodyHandlers.ofByteArray());
            } catch (IOException e) {
                boolean timedOut = e instanceof HttpTimeoutException && !(e instanceof HttpConnectTimeoutException);
                if (attempt <= maxRetries) {
                    pause(delay(attempt, null));
                    continue;
                }
                if (timedOut) {
                    throw new ApiTimeoutException("Request to " + method + " " + path + " timed out.", null, null, null, null, null, key);
                }
                String cause = String.valueOf(e.getMessage() != null ? e.getMessage() : e.getClass().getSimpleName());
                throw new ApiConnectionException("Request to " + method + " " + path + " failed ("
                        + e.getClass().getSimpleName() + ": " + cause.substring(0, Math.min(200, cause.length())) + ").",
                        null, null, null, null, null, key);
            } catch (InterruptedException e) {
                Thread.currentThread().interrupt();
                throw new ApiConnectionException("Request to " + method + " " + path + " was interrupted.", null, null, null, null, null, key);
            }
            int status = resp.statusCode();
            if (attempt <= maxRetries && shouldRetry(status, resp.body())) {
                pause(delay(attempt, retryAfter(resp)));
                continue;
            }
            return new Answer(status, resp, key, attempt);
        }
    }

    private double delay(int attempt, Double retryAfter) {
        if (retryAfter != null) {
            return Math.min(Math.max(retryAfter, 0.0), MAX_RETRY_AFTER);
        }
        double base = Math.min(retryBase * Math.pow(2, attempt - 1), MAX_RETRY_DELAY);
        return base * (0.75 + ThreadLocalRandom.current().nextDouble() / 4);
    }

    private static void pause(double seconds) {
        try {
            Thread.sleep((long) (seconds * 1000));
        } catch (InterruptedException e) {
            Thread.currentThread().interrupt();
        }
    }

    private static Double retryAfter(HttpResponse<?> r) {
        String raw = r.headers().firstValue("retry-after").orElse(null);
        if (raw == null) {
            return null;
        }
        try {
            double v = Double.parseDouble(raw.trim());
            return Double.isFinite(v) ? v : null;
        } catch (NumberFormatException e) {
            return null;
        }
    }

    @SuppressWarnings("unchecked")
    private static Map<String, Object> decode(byte[] raw) {
        if (raw == null || raw.length == 0) {
            return null;
        }
        try {
            Object v = Json.parse(new String(raw, StandardCharsets.UTF_8));
            return v instanceof Map ? (Map<String, Object>) v : null;
        } catch (IllegalArgumentException e) {
            return null;
        }
    }

    @SuppressWarnings("unchecked")
    private static boolean shouldRetry(int status, byte[] body) {
        if (status == 429 || status == 500 || status == 502 || status == 503 || status == 504) {
            return true;
        }
        if (status == 409) {
            Map<String, Object> b = decode(body);
            Object err = b == null ? null : b.get("error");
            return err instanceof Map && "idempotency_request_in_progress".equals(((Map<String, Object>) err).get("code"));
        }
        return false;
    }

    UCItemObject request(String method, String path, Map<String, Object> query, Map<String, Object> body, RequestOptions o) {
        Answer a = send(method, path, query, body, o, "application/json");
        Map<String, Object> decoded = decode(a.response.body());
        if (a.status >= 200 && a.status < 300 && decoded != null) {
            UCItemObject obj = new UCItemObject(decoded);
            obj.setLastResponse(new ResponseMeta(a.status, a.header("request-id"), a.key,
                    "true".equals(a.header("idempotent-replayed")), a.attempts));
            return obj;
        }
        throw error(a, decoded);
    }

    byte[] requestBytes(String path) {
        Answer a = send("GET", path, null, null, null, "application/pdf");
        if (a.status >= 200 && a.status < 300) {
            return a.response.body();
        }
        throw error(a, decode(a.response.body()));
    }

    @SuppressWarnings("unchecked")
    private static ApiException error(Answer a, Map<String, Object> body) {
        String rid = a.header("request-id");
        Object raw = body == null ? null : body.get("error");
        if (!(raw instanceof Map)) {
            return new ApiException("Unexpected response from the API (HTTP " + a.status + ").", a.status, "api_error", null, null, rid, a.key);
        }
        Map<String, Object> err = (Map<String, Object>) raw;
        String type = err.get("type") instanceof String ? (String) err.get("type") : "api_error";
        String code = err.get("code") == null ? null : String.valueOf(err.get("code"));
        String param = err.get("param") == null ? null : String.valueOf(err.get("param"));
        String msg = err.get("message") == null ? "HTTP " + a.status : String.valueOf(err.get("message"));
        if (err.get("request_id") instanceof String && !((String) err.get("request_id")).isEmpty()) {
            rid = (String) err.get("request_id");
        }
        switch (type) {
            case "invalid_request_error":
                return a.status == 404 ? new NotFoundException(msg, a.status, type, code, param, rid, a.key)
                        : new InvalidRequestException(msg, a.status, type, code, param, rid, a.key);
            case "authentication_error":
                return new AuthenticationException(msg, a.status, type, code, param, rid, a.key);
            case "permission_error":
                return new PermissionDeniedException(msg, a.status, type, code, param, rid, a.key);
            case "state_error":
                return code != null && code.startsWith("idempotency_")
                        ? new IdempotencyException(msg, a.status, type, code, param, rid, a.key)
                        : new StateException(msg, a.status, type, code, param, rid, a.key);
            case "rate_limit_error":
                return new RateLimitException(msg, a.status, type, code, param, rid, a.key, retryAfter(a.response));
            default:
                return new ApiException(msg, a.status, type, code, param, rid, a.key);
        }
    }

    // ------------------------------------------------------------------------- resources

    private static String id(String v) {
        if (v == null || v.isEmpty()) {
            throw new IllegalArgumentException("id must be a non-empty string");
        }
        return enc(v);
    }

    private static Map<String, Object> only(Map<String, Object> p, String... allowed) {
        Map<String, Object> out = new LinkedHashMap<>();
        if (p == null) {
            return out;
        }
        List<String> ok = Arrays.asList(allowed);
        for (Map.Entry<String, Object> e : p.entrySet()) {
            if (!ok.contains(e.getKey())) {
                throw new IllegalArgumentException("unknown parameter: " + e.getKey());
            }
            out.put(e.getKey(), e.getValue());
        }
        return out;
    }

    private static Map<String, Object> listQuery(Map<String, Object> p, String... extra) {
        String[] all = new String[extra.length + 3];
        all[0] = "limit";
        all[1] = "starting_after";
        all[2] = "ending_before";
        System.arraycopy(extra, 0, all, 3, extra.length);
        Map<String, Object> q = new LinkedHashMap<>();
        for (Map.Entry<String, Object> e : only(p, all).entrySet()) {
            String k = e.getKey().equals("created_gte") ? "created[gte]"
                    : e.getKey().equals("created_lte") ? "created[lte]" : e.getKey();
            Object v = e.getValue();
            q.put(k, v instanceof Boolean ? v.toString() : v);
        }
        return q;
    }

    /** Customers: create returns the existing customer with the same external_ref (200). */
    public final class Customers {
        /** external_ref (required), email, phone. */
        public UCItemObject create(Map<String, Object> params) { return create(params, null); }

        public UCItemObject create(Map<String, Object> params, RequestOptions o) {
            return request("POST", "/v1/customers", null, only(params, "external_ref", "email", "phone"), o);
        }

        public UCItemObject retrieve(String id) { return request("GET", "/v1/customers/" + id(id), null, null, null); }

        /** limit, starting_after, ending_before, external_ref. */
        public UCItemObject list(Map<String, Object> params) {
            return request("GET", "/v1/customers", listQuery(params, "external_ref"), null, null);
        }

        public UCItemObject list() { return list(null); }
    }

    /** Orders: "payment": {"return_url": …} also creates the first PaymentIntent. */
    public final class Orders {
        /** description, line_items, customer, customer_external_ref, metadata, expires_in, payment. */
        public UCItemObject create(Map<String, Object> params) { return create(params, null); }

        public UCItemObject create(Map<String, Object> params, RequestOptions o) {
            return request("POST", "/v1/orders", null, only(params, "description", "line_items", "customer",
                    "customer_external_ref", "metadata", "expires_in", "payment"), o);
        }

        public UCItemObject retrieve(String id) { return request("GET", "/v1/orders/" + id(id), null, null, null); }

        /** limit, starting_after, ending_before, status, customer, created_gte, created_lte (RFC 3339 UTC). */
        public UCItemObject list(Map<String, Object> params) {
            return request("GET", "/v1/orders", listQuery(params, "status", "customer", "created_gte", "created_lte"), null, null);
        }

        public UCItemObject list() { return list(null); }

        public UCItemObject cancel(String id) { return cancel(id, null); }

        public UCItemObject cancel(String id, RequestOptions o) {
            return request("POST", "/v1/orders/" + id(id) + "/cancel", null, null, o);
        }
    }

    /** PaymentIntents: create answers 201 requires_payment, or 202 creating — then waitUntilReady. */
    public final class PaymentIntents {
        /** order, return_url. */
        public UCItemObject create(Map<String, Object> params) { return create(params, null); }

        public UCItemObject create(Map<String, Object> params, RequestOptions o) {
            return request("POST", "/v1/payment_intents", null, only(params, "order", "return_url"), o);
        }

        public UCItemObject retrieve(String id) { return request("GET", "/v1/payment_intents/" + id(id), null, null, null); }

        /** limit, starting_after, ending_before, order, status. */
        public UCItemObject list(Map<String, Object> params) {
            return request("GET", "/v1/payment_intents", listQuery(params, "order", "status"), null, null);
        }

        public UCItemObject list() { return list(null); }

        public UCItemObject cancel(String id) { return cancel(id, null); }

        public UCItemObject cancel(String id, RequestOptions o) {
            return request("POST", "/v1/payment_intents/" + id(id) + "/cancel", null, null, o);
        }

        /** The buyer's receipt as PDF bytes (StateException receipt_not_ready until issued). */
        public byte[] receipt(String id) { return requestBytes("/v1/payment_intents/" + id(id) + "/receipt"); }

        /** Polls a creating PaymentIntent until it has a checkout (or ends). */
        public UCItemObject waitUntilReady(String id, Duration timeout, Duration interval) {
            long deadline = System.nanoTime() + timeout.toNanos();
            while (true) {
                UCItemObject pi = retrieve(id);
                if (!"creating".equals(pi.getString("status")) || System.nanoTime() >= deadline) {
                    return pi;
                }
                pause(interval.toMillis() / 1000.0);
            }
        }

        public UCItemObject waitUntilReady(String id) {
            return waitUntilReady(id, Duration.ofSeconds(30), Duration.ofSeconds(1));
        }
    }

    /** Refunds: amount defaults to everything still refundable. */
    public final class Refunds {
        /** payment_intent, amount, reason, note. */
        public UCItemObject create(Map<String, Object> params) { return create(params, null); }

        public UCItemObject create(Map<String, Object> params, RequestOptions o) {
            return request("POST", "/v1/refunds", null, only(params, "payment_intent", "amount", "reason", "note"), o);
        }

        public UCItemObject retrieve(String id) { return request("GET", "/v1/refunds/" + id(id), null, null, null); }

        /** limit, starting_after, ending_before, payment_intent. */
        public UCItemObject list(Map<String, Object> params) {
            return request("GET", "/v1/refunds", listQuery(params, "payment_intent"), null, null);
        }

        public UCItemObject list() { return list(null); }

        public byte[] receipt(String id) { return requestBytes("/v1/refunds/" + id(id) + "/receipt"); }
    }

    /** Events of the project. */
    public final class Events {
        public UCItemObject retrieve(String id) { return request("GET", "/v1/events/" + id(id), null, null, null); }

        /** limit, starting_after, ending_before, type, created_gte, created_lte. */
        public UCItemObject list(Map<String, Object> params) {
            return request("GET", "/v1/events", listQuery(params, "type", "created_gte", "created_lte"), null, null);
        }

        public UCItemObject list() { return list(null); }
    }

    /** WebhookEndpoints: create carries secret (ucitem_whs_…) once — store it then. */
    public final class WebhookEndpoints {
        /** url, enabled_events, description. */
        public UCItemObject create(Map<String, Object> params) { return create(params, null); }

        public UCItemObject create(Map<String, Object> params, RequestOptions o) {
            return request("POST", "/v1/webhook_endpoints", null, only(params, "url", "enabled_events", "description"), o);
        }

        public UCItemObject retrieve(String id) { return request("GET", "/v1/webhook_endpoints/" + id(id), null, null, null); }

        /** limit, starting_after, ending_before. */
        public UCItemObject list(Map<String, Object> params) {
            return request("GET", "/v1/webhook_endpoints", listQuery(params), null, null);
        }

        public UCItemObject list() { return list(null); }

        /** Disables the endpoint (nothing is deleted). */
        public UCItemObject delete(String id) { return request("DELETE", "/v1/webhook_endpoints/" + id(id), null, null, null); }

        /** New secret in the response; the old one stays valid for 24 h. */
        public UCItemObject rotateSecret(String id) { return rotateSecret(id, null); }

        public UCItemObject rotateSecret(String id, RequestOptions o) {
            return request("POST", "/v1/webhook_endpoints/" + id(id) + "/rotate_secret", null, null, o);
        }
    }
}
