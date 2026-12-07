<?php

declare(strict_types=1);

namespace Ucitem;

/** What the SDK knows about the HTTP exchange that produced an object. */
final class ResponseMeta
{
    public function __construct(
        public readonly int $httpStatus,
        public readonly ?string $requestId,
        public readonly ?string $idempotencyKey,
        public readonly bool $idempotentReplayed,
        public readonly int $attempts,
    ) {
    }
}
