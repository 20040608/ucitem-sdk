<?php

declare(strict_types=1);

namespace Ucitem\Exception;

/** 403: the project is frozen, live mode is off, or risk-blocked. */
class PermissionDeniedException extends ApiException
{
}
