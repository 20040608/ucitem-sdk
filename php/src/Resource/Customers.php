<?php

declare(strict_types=1);

namespace Ucitem\Resource;

use Ucitem\UCItemObject;

final class Customers extends AbstractResource
{
    /**
     * Create, or return the existing customer with this external_ref (200).
     *
     * @param array{external_ref: string, email?: string, phone?: string} $params
     */
    public function create(array $params, ?string $idempotencyKey = null): UCItemObject
    {
        $body = self::only($params, ['external_ref', 'email', 'phone']);
        return $this->client->request('POST', '/v1/customers', null, $body, $idempotencyKey);
    }

    public function retrieve(string $id): UCItemObject
    {
        return $this->client->request('GET', '/v1/customers/' . self::id($id));
    }

    /** @param array{limit?: int, starting_after?: string, ending_before?: string, external_ref?: string} $params */
    public function list(array $params = []): UCItemObject
    {
        return $this->client->request('GET', '/v1/customers', self::listQuery($params, ['external_ref']));
    }
}
