import type { Event } from "./types.js";
export declare const HEADER = "UCITEM-Signature";
export declare const DEFAULT_TOLERANCE = 300;
export type Payload = string | Uint8Array;
export interface VerifyOptions {
    /** Seconds; default 300. */
    tolerance?: number;
    /** Unix seconds; default the current time. */
    now?: number;
}
/** Hex HMAC-SHA256 of `"{timestamp}.{raw_body}"` (for testing your own handler). */
export declare function computeSignature(payload: Payload, secret: string, timestamp: number): string;
/** Throws `SignatureVerificationError` unless `header` is valid for `payload`. */
export declare function verifyHeader(payload: Payload, header: string, secret: string, options?: VerifyOptions): void;
/** Verify, then parse. Returns the event (`event.type`, `event.data.object`). */
export declare function constructEvent(payload: Payload, header: string, secret: string, options?: VerifyOptions): Event;
/** Namespace mirroring the Python SDK: `Webhook.constructEvent(...)`. */
export declare const Webhook: {
    readonly HEADER: "UCITEM-Signature";
    readonly DEFAULT_TOLERANCE: 300;
    readonly constructEvent: typeof constructEvent;
    readonly verifyHeader: typeof verifyHeader;
    readonly computeSignature: typeof computeSignature;
};
