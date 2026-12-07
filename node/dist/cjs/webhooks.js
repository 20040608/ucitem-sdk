"use strict";
Object.defineProperty(exports, "__esModule", { value: true });
exports.Webhook = exports.DEFAULT_TOLERANCE = exports.HEADER = void 0;
exports.computeSignature = computeSignature;
exports.verifyHeader = verifyHeader;
exports.constructEvent = constructEvent;
/**
 * Webhook signature verification (`UCITEM-Signature`, Part 2 §4.6) — the same algorithm and
 * the same failure reasons as the Python SDK (shared vectors in contract-tests).
 *
 *   UCITEM-Signature: t=<unix seconds>,v1=<hex HMAC-SHA256(secret, "{t}.{raw_body}")>[,v1=…]
 *
 * Pass the **raw body** (Buffer or string exactly as received), never a re-serialised object.
 * Checks, first failure wins: `malformed_header` → `no_valid_signature` →
 * `timestamp_outside_tolerance`. Every candidate is compared in constant time.
 */
const node_crypto_1 = require("node:crypto");
const errors_js_1 = require("./errors.js");
exports.HEADER = "UCITEM-Signature";
exports.DEFAULT_TOLERANCE = 300;
const HEX64 = /^[0-9a-f]{64}$/;
const DIGITS = /^[0-9]{1,15}$/;
function raw(payload) {
    if (typeof payload === "string")
        return Buffer.from(payload, "utf8");
    if (payload instanceof Uint8Array)
        return Buffer.from(payload);
    throw new TypeError("payload must be the raw request body (Buffer or string)");
}
function parse(header) {
    if (typeof header !== "string" || header.length === 0 || header.length > 4096) {
        throw new errors_js_1.SignatureVerificationError("malformed_header", "Missing or oversized header.");
    }
    let t = null;
    const sigs = [];
    for (const part of header.split(",")) {
        const item = part.trim();
        const eq = item.indexOf("=");
        if (eq <= 0)
            throw new errors_js_1.SignatureVerificationError("malformed_header", "Header item without '='.");
        const key = item.slice(0, eq);
        const value = item.slice(eq + 1);
        if (key === "t") {
            if (t !== null || !DIGITS.test(value)) {
                throw new errors_js_1.SignatureVerificationError("malformed_header", "Bad or repeated t=.");
            }
            t = Number(value);
        }
        else if (key === "v1") {
            if (!HEX64.test(value))
                throw new errors_js_1.SignatureVerificationError("malformed_header", "v1= is not 64 hex.");
            sigs.push(value);
        } // other schemes (a future v2=) are ignored
    }
    if (t === null || sigs.length === 0) {
        throw new errors_js_1.SignatureVerificationError("malformed_header", "Header needs t= and v1=.");
    }
    return { t, sigs };
}
/** Hex HMAC-SHA256 of `"{timestamp}.{raw_body}"` (for testing your own handler). */
function computeSignature(payload, secret, timestamp) {
    return (0, node_crypto_1.createHmac)("sha256", Buffer.from(secret, "utf8"))
        .update(Buffer.concat([Buffer.from(`${Math.trunc(timestamp)}.`, "utf8"), raw(payload)]))
        .digest("hex");
}
/** Throws `SignatureVerificationError` unless `header` is valid for `payload`. */
function verifyHeader(payload, header, secret, options = {}) {
    if (!secret)
        throw new Error("the endpoint signing secret is required");
    const tolerance = options.tolerance ?? exports.DEFAULT_TOLERANCE;
    if (typeof tolerance !== "number" || !Number.isFinite(tolerance) || tolerance < 0) {
        throw new TypeError("tolerance must be finite and >= 0");
    }
    if (options.now !== undefined && (typeof options.now !== "number" || !Number.isFinite(options.now))) {
        throw new TypeError("now must be finite Unix seconds");
    }
    const body = raw(payload);
    const { t, sigs } = parse(header);
    const expected = Buffer.from(computeSignature(body, secret, t), "utf8");
    let ok = false;
    for (const candidate of sigs) {
        // equal lengths are guaranteed by HEX64; no early exit
        ok = (0, node_crypto_1.timingSafeEqual)(expected, Buffer.from(candidate, "utf8")) || ok;
    }
    if (!ok)
        throw new errors_js_1.SignatureVerificationError("no_valid_signature", "No v1 signature matches.");
    const now = Math.trunc(options.now ?? Date.now() / 1000);
    if (Math.abs(now - t) > tolerance) {
        throw new errors_js_1.SignatureVerificationError("timestamp_outside_tolerance", `Timestamp is more than ${tolerance} s from now.`);
    }
}
/** Verify, then parse. Returns the event (`event.type`, `event.data.object`). */
function constructEvent(payload, header, secret, options = {}) {
    const body = raw(payload);
    verifyHeader(body, header, secret, options);
    let parsed;
    try {
        parsed = JSON.parse(new TextDecoder("utf-8", { fatal: true }).decode(body));
    }
    catch {
        throw new errors_js_1.SignatureVerificationError("malformed_payload", "Body is not JSON.");
    }
    if (!parsed || typeof parsed !== "object" || Array.isArray(parsed) || parsed.object !== "event") {
        throw new errors_js_1.SignatureVerificationError("malformed_payload", "Body is not an event.");
    }
    return parsed;
}
/** Namespace mirroring the Python SDK: `Webhook.constructEvent(...)`. */
exports.Webhook = {
    HEADER: exports.HEADER,
    DEFAULT_TOLERANCE: exports.DEFAULT_TOLERANCE,
    constructEvent,
    verifyHeader,
    computeSignature,
};
