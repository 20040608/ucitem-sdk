<?php

declare(strict_types=1);

namespace Ucitem;

use Ucitem\Exception\SignatureVerificationException;

/**
 * Webhook signature verification.
 *
 *     UCITEM-Signature: t=<unix seconds>,v1=<hex HMAC-SHA256(secret, "{t}.{raw_body}")>[,v1=...]
 *
 * Verify the raw request body first (file_get_contents('php://input')), parse only afterwards:
 *
 *     $event = \Ucitem\Webhook::constructEvent($raw, $_SERVER['HTTP_UCITEM_SIGNATURE'] ?? '', $secret);
 *
 * Any v1 may match (two are sent while a secret rotates); the timestamp must be within
 * $tolerance seconds (default 300). Checks run in this order and the first failure is the
 * reason: malformed_header, no_valid_signature, timestamp_outside_tolerance. Dedupe on the
 * event id as well: a valid signature proves who sent it, not that it is new.
 */
final class Webhook
{
    public const HEADER = 'UCITEM-Signature';
    public const DEFAULT_TOLERANCE = 300;

    public static function computeSignature(string $payload, string $secret, int $timestamp): string
    {
        return hash_hmac('sha256', $timestamp . '.' . $payload, $secret);
    }

    public static function verifyHeader(string $payload, string $header, string $secret, int $tolerance = self::DEFAULT_TOLERANCE, ?int $now = null): void
    {
        if ($secret === '') {
            throw new \InvalidArgumentException('the endpoint signing secret is required');
        }
        if ($tolerance < 0) {
            throw new \InvalidArgumentException('tolerance must be >= 0');
        }
        [$t, $sigs] = self::parse($header);
        $expected = self::computeSignature($payload, $secret, $t);
        $ok = false;
        foreach ($sigs as $candidate) {  // no early exit: every candidate is compared
            $ok = hash_equals($expected, $candidate) || $ok;
        }
        if (!$ok) {
            throw new SignatureVerificationException('no_valid_signature', 'No v1 signature matches.');
        }
        $current = $now ?? time();
        if (abs($current - $t) > $tolerance) {
            throw new SignatureVerificationException('timestamp_outside_tolerance', "Timestamp is more than $tolerance s from now.");
        }
    }

    /** Verify, then parse. Returns the event ($event->type, $event->data->object). */
    public static function constructEvent(string $payload, string $header, string $secret, int $tolerance = self::DEFAULT_TOLERANCE, ?int $now = null): UCItemObject
    {
        self::verifyHeader($payload, $header, $secret, $tolerance, $now);
        try {
            $parsed = json_decode($payload, false, 512, JSON_THROW_ON_ERROR | JSON_BIGINT_AS_STRING);
        } catch (\JsonException) {
            throw new SignatureVerificationException('malformed_payload', 'Body is not JSON.');
        }
        if (!$parsed instanceof \stdClass || ($parsed->object ?? null) !== 'event') {
            throw new SignatureVerificationException('malformed_payload', 'Body is not an event.');
        }
        return new UCItemObject($parsed);
    }

    /** @return array{0:int, 1:list<string>} */
    private static function parse(string $header): array
    {
        if ($header === '' || strlen($header) > 4096) {
            throw new SignatureVerificationException('malformed_header', 'Missing or oversized header.');
        }
        $t = null;
        $sigs = [];
        foreach (explode(',', $header) as $part) {
            $kv = explode('=', trim($part), 2);
            if (count($kv) !== 2 || $kv[0] === '') {
                throw new SignatureVerificationException('malformed_header', "Header item without '='.");
            }
            [$k, $v] = $kv;
            if ($k === 't') {
                if ($t !== null || !preg_match('/^[0-9]{1,15}$/', $v)) {
                    throw new SignatureVerificationException('malformed_header', 'Bad or repeated t=.');
                }
                $t = (int) $v;
            } elseif ($k === 'v1') {
                if (!preg_match('/^[0-9a-f]{64}$/', $v)) {
                    throw new SignatureVerificationException('malformed_header', 'v1= is not 64 hex.');
                }
                $sigs[] = $v;
            }
        }
        if ($t === null || $sigs === []) {
            throw new SignatureVerificationException('malformed_header', 'Header needs t= and v1=.');
        }
        return [$t, $sigs];
    }
}
