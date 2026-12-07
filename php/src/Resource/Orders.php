<?php

declare(strict_types=1);

namespace Ucitem\Resource;

use Ucitem\UCItemObject;

final class Orders extends AbstractResource
{
    /**
     * payment => ['return_url' => ...] also creates the first PaymentIntent.
     *
     * @param array{description: string, line_items: list<array<string, mixed>>, customer?: string,
     *              customer_external_ref?: string, metadata?: array<string, mixed>|object,
     *              expires_in?: int, payment?: array{return_url: string}} $params
     */
    public function create(array $params, ?string $idempotencyKey = null): UCItemObject
    {
        $body = self::only($params, ['description', 'line_items', 'customer', 'customer_external_ref', 'metadata', 'expires_in', 'payment']);
        if (isset($body['metadata']) && $body['metadata'] === []) {
            $body['metadata'] = new \stdClass();  // {} not []
        }
        return $this->client->request('POST', '/v1/orders', null, $body, $idempotencyKey);
    }

    public function retrieve(string $id): UCItemObject
    {
        return $this->client->request('GET', '/v1/orders/' . self::id($id));
    }

    /**
     * created_gte / created_lte: RFC 3339 UTC, e.g. 2026-10-15T00:00:00Z.
     *
     * @param array{limit?: int, starting_after?: string, ending_before?: string, status?: string,
     *              customer?: string, created_gte?: string, created_lte?: string} $params
     */
    public function list(array $params = []): UCItemObject
    {
        return $this->client->request('GET', '/v1/orders', self::listQuery($params, ['status', 'customer', 'created_gte', 'created_lte']));
    }

    public function cancel(string $id, ?string $idempotencyKey = null): UCItemObject
    {
        return $this->client->request('POST', '/v1/orders/' . self::id($id) . '/cancel', null, [], $idempotencyKey);
    }
}
