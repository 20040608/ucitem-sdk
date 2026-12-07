<?php

declare(strict_types=1);

namespace Ucitem\Exception;

/** 429: slow down; $retryAfter is the server's hint in seconds. */
class RateLimitException extends ApiException
{
    public function __construct(
        string $message,
        ?int $httpStatus = null,
        ?string $type = null,
        ?string $errorCode = null,
        ?string $param = null,
        ?string $requestId = null,
        ?string $idempotencyKey = null,
        public readonly ?float $retryAfter = null,
    ) {
        parent::__construct($message, $httpStatus, $type, $errorCode, $param, $requestId, $idempotencyKey);
    }
}
