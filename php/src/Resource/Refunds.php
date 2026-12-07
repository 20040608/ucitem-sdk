<?php

declare(strict_types=1);

namespace Ucitem\Resource;

use Ucitem\UCItemObject;

final class Refunds extends AbstractResource
{
    /**
     * amount defaults to everything still refundable.
     *
     * @param array{payment_intent: string, amount?: int, reason?: string, note?: string} $params
     */
    public function create(array $params, ?string $idempotencyKey = null): UCItemObject
    {
        $body = self::only($params, ['payment_intent', 'amount', 'reason', 'note']);
        return $this->client->request('POST', '/v1/refunds', null, $body, $idempotencyKey);
    }

    public function retrieve(string $id): UCItemObject
    {
        return $this->client->request('GET', '/v1/refunds/' . self::id($id));
    }

    /** @param array{limit?: int, starting_after?: string, ending_before?: string, payment_intent?: string} $params */
    public function list(array $params = []): UCItemObject
    {
        return $this->client->request('GET', '/v1/refunds', self::listQuery($params, ['payment_intent']));
    }

    /** The refund receipt as PDF bytes (receipt_not_ready until it is issued). */
    public function receipt(string $id): string
    {
        return $this->client->requestBytes('/v1/refunds/' . self::id($id) . '/receipt');
    }
}
