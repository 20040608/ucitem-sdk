<?php

declare(strict_types=1);

namespace Ucitem\Exception;

/**
 * Base class of every SDK exception. API errors carry the fields of the error body plus the
 * HTTP status and request id. Exceptions never contain the API key, headers or the body.
 */
class UCItemException extends \RuntimeException
{
    public function __construct(
        string $message,
        public readonly ?int $httpStatus = null,
        public readonly ?string $type = null,
        public readonly ?string $errorCode = null,
        public readonly ?string $param = null,
        public readonly ?string $requestId = null,
        public readonly ?string $idempotencyKey = null,
    ) {
        parent::__construct($message);
    }

    public function __toString(): string
    {
        $head = $this->errorCode !== null ? $this->errorCode . ': ' : '';
        $tail = $this->requestId !== null ? " (request_id={$this->requestId})" : '';
        return static::class . ": {$head}{$this->getMessage()}{$tail}";
    }
}
