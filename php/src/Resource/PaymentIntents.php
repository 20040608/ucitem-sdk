<?php

declare(strict_types=1);

namespace Ucitem\Resource;

use Ucitem\UCItemObject;

final class PaymentIntents extends AbstractResource
{
    /**
     * 201 requires_payment, or 202 creating: then poll retrieve (or waitUntilReady) until the
     * status leaves creating.
     *
     * @param array{order: string, return_url: string} $params
     */
    public function create(array $params, ?string $idempotencyKey = null): UCItemObject
    {
        $body = self::only($params, ['order', 'return_url']);
        return $this->client->request('POST', '/v1/payment_intents', null, $body, $idempotencyKey);
    }

    public function retrieve(string $id): UCItemObject
    {
        return $this->client->request('GET', '/v1/payment_intents/' . self::id($id));
    }

    /** @param array{limit?: int, starting_after?: string, ending_before?: string, order?: string, status?: string} $params */
    public function list(array $params = []): UCItemObject
    {
        return $this->client->request('GET', '/v1/payment_intents', self::listQuery($params, ['order', 'status']));
    }

    public function cancel(string $id, ?string $idempotencyKey = null): UCItemObject
    {
        return $this->client->request('POST', '/v1/payment_intents/' . self::id($id) . '/cancel', null, [], $idempotencyKey);
    }

    /**
     * The buyer's receipt as PDF bytes, in the project's language. StateException
     * receipt_not_ready until it is issued.
     */
    public function receipt(string $id): string
    {
        return $this->client->requestBytes('/v1/payment_intents/' . self::id($id) . '/receipt');
    }

    /** Poll a creating PaymentIntent until it has a checkout (or ends). Seconds. */
    public function waitUntilReady(string $id, float $timeout = 30.0, float $interval = 1.0): UCItemObject
    {
        $deadline = microtime(true) + $timeout;
        while (true) {
            $pi = $this->retrieve($id);
            if ($pi->status !== 'creating' || microtime(true) >= $deadline) {
                return $pi;
            }
            usleep((int) ($interval * 1_000_000));
        }
    }
}
