package uz.ucitem;

import java.util.ArrayList;
import java.util.Collections;
import java.util.List;
import java.util.Map;

/**
 * An API object exactly as the API sent it: {@code order.getString("status")},
 * {@code order.getObject("latest_payment_intent").getString("checkout_url")},
 * {@code page.getList("data")}. Amounts are whole tiyin ({@code getLong}).
 */
public final class UCItemObject {
    private final Map<String, Object> data;
    private ResponseMeta lastResponse;

    public UCItemObject(Map<String, Object> data) {
        this.data = data;
    }

    /** The raw value: String, Long, BigInteger, BigDecimal, Boolean, Map, List or null. */
    public Object get(String key) {
        return data.get(key);
    }

    public boolean has(String key) {
        return data.containsKey(key);
    }

    public String getString(String key) {
        Object v = data.get(key);
        return v instanceof String ? (String) v : null;
    }

    public String getId() {
        return getString("id");
    }

    public Long getLong(String key) {
        Object v = data.get(key);
        return v instanceof Number ? ((Number) v).longValue() : null;
    }

    public Boolean getBoolean(String key) {
        Object v = data.get(key);
        return v instanceof Boolean ? (Boolean) v : null;
    }

    @SuppressWarnings("unchecked")
    public UCItemObject getObject(String key) {
        Object v = data.get(key);
        return v instanceof Map ? new UCItemObject((Map<String, Object>) v) : null;
    }

    @SuppressWarnings("unchecked")
    public List<UCItemObject> getList(String key) {
        Object v = data.get(key);
        List<UCItemObject> out = new ArrayList<>();
        if (v instanceof List) {
            for (Object o : (List<Object>) v) {
                if (o instanceof Map) {
                    out.add(new UCItemObject((Map<String, Object>) o));
                }
            }
        }
        return out;
    }

    /** A read-only view of the whole object. */
    public Map<String, Object> toMap() {
        return Collections.unmodifiableMap(data);
    }

    /** The API's JSON. */
    public String toJson() {
        return Json.stringify(data);
    }

    /** The HTTP exchange that produced this object (null for nested objects and events). */
    public ResponseMeta getLastResponse() {
        return lastResponse;
    }

    void setLastResponse(ResponseMeta meta) {
        this.lastResponse = meta;
    }

    @Override
    public String toString() {
        return "UCItemObject" + toJson();
    }
}
