<?php

declare(strict_types=1);

namespace Ucitem\Resource;

use Ucitem\UCItemObject;

final class Events extends AbstractResource
{
    public function retrieve(string $id): UCItemObject
    {
        return $this->client->request('GET', '/v1/events/' . self::id($id));
    }

    /** @param array{limit?: int, starting_after?: string, ending_before?: string, type?: string, created_gte?: string, created_lte?: string} $params */
    public function list(array $params = []): UCItemObject
    {
        return $this->client->request('GET', '/v1/events', self::listQuery($params, ['type', 'created_gte', 'created_lte']));
    }
}
