<?php

declare(strict_types=1);

namespace Ucitem\Exception;

/**
 * The webhook signature did not verify. $reason: malformed_header, no_valid_signature,
 * timestamp_outside_tolerance or malformed_payload.
 */
class SignatureVerificationException extends UCItemException
{
    public function __construct(public readonly string $reason, string $message)
    {
        parent::__construct($message, errorCode: $reason);
    }
}
