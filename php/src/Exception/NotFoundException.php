<?php

declare(strict_types=1);

namespace Ucitem\Exception;

/** 404 resource_missing: unknown id, or an object of another project or mode. */
class NotFoundException extends InvalidRequestException
{
}
