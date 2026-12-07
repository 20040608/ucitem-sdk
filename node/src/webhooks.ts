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
import { createHmac, timingSafeEqual } from "node:crypto";

import { SignatureVerificationError } from "./errors.js";
import type { Event } from "./types.js";

export const HEADER = "UCITEM-Signature";
export const DEFAULT_TOLERANCE = 300;
const HEX64 = /^[0-9a-f]{64}$/;
const DIGITS = /^[0-9]{1,15}$/;

export type Payload = string | Uint8Array;

export interface VerifyOptions {
  /** Seconds; default 300. */
  tolerance?: number;
  /** Unix seconds; default the current time. */
  now?: number;
}

function raw(payload: Payload): Buffer {
  if (typeof payload === "string") return Buffer.from(payload, "utf8");
  if (payload instanceof Uint8Array) return Buffer.from(payload);
  throw new TypeError("payload must be the raw request body (Buffer or string)");
}

function parse(header: string): { t: number; sigs: string[] } {
  if (typeof header !== "string" || header.length === 0 || header.length > 4096) {
    throw new SignatureVerificationError("malformed_header", "Missing or oversized header.");
  }
  let t: number | null = null;
  const sigs: string[] = [];
  for (const part of header.split(",")) {
    const item = part.trim();
    const eq = item.indexOf("=");
    if (eq <= 0) throw new SignatureVerificationError("malformed_header", "Header item without '='.");
    const key = item.slice(0, eq);
    const value = item.slice(eq + 1);
    if (key === "t") {
      if (t !== null || !DIGITS.test(value)) {
        throw new SignatureVerificationError("malformed_header", "Bad or repeated t=.");
      }
      t = Number(value);
    } else if (key === "v1") {
      if (!HEX64.test(value)) throw new SignatureVerificationError("malformed_header", "v1= is not 64 hex.");
      sigs.push(value);
    } // other schemes (a future v2=) are ignored
  }
  if (t === null || sigs.length === 0) {
    throw new SignatureVerificationError("malformed_header", "Header needs t= and v1=.");
  }
  return { t, sigs };
}

/** Hex HMAC-SHA256 of `"{timestamp}.{raw_body}"` (for testing your own handler). */
export function computeSignature(payload: Payload, secret: string, timestamp: number): string {
  return createHmac("sha256", Buffer.from(secret, "utf8"))
    .update(Buffer.concat([Buffer.from(`${Math.trunc(timestamp)}.`, "utf8"), raw(payload)]))
    .digest("hex");
}

/** Throws `SignatureVerificationError` unless `header` is valid for `payload`. */
export function verifyHeader(payload: Payload, header: string, secret: string, options: VerifyOptions = {}): void {
  if (!secret) throw new Error("the endpoint signing secret is required");
  const tolerance = options.tolerance ?? DEFAULT_TOLERANCE;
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
    ok = timingSafeEqual(expected, Buffer.from(candidate, "utf8")) || ok;
  }
  if (!ok) throw new SignatureVerificationError("no_valid_signature", "No v1 signature matches.");
  const now = Math.trunc(options.now ?? Date.now() / 1000);
  if (Math.abs(now - t) > tolerance) {
    throw new SignatureVerificationError(
      "timestamp_outside_tolerance",
      `Timestamp is more than ${tolerance} s from now.`,
    );
  }
}

/** Verify, then parse. Returns the event (`event.type`, `event.data.object`). */
export function constructEvent(payload: Payload, header: string, secret: string, options: VerifyOptions = {}): Event {
  const body = raw(payload);
  verifyHeader(body, header, secret, options);
  let parsed: unknown;
  try {
    parsed = JSON.parse(new TextDecoder("utf-8", { fatal: true }).decode(body));
  } catch {
    throw new SignatureVerificationError("malformed_payload", "Body is not JSON.");
  }
  if (!parsed || typeof parsed !== "object" || Array.isArray(parsed) || (parsed as { object?: unknown }).object !== "event") {
    throw new SignatureVerificationError("malformed_payload", "Body is not an event.");
  }
  return parsed as Event;
}

/** Namespace mirroring the Python SDK: `Webhook.constructEvent(...)`. */
export const Webhook = {
  HEADER,
  DEFAULT_TOLERANCE,
  constructEvent,
  verifyHeader,
  computeSignature,
} as const;
