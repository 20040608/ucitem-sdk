<?php

declare(strict_types=1);

namespace Ucitem\Exception;

/** 409 idempotency_key_reused or idempotency_request_in_progress. */
class IdempotencyException extends StateException
{
}
