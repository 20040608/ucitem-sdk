<?php

declare(strict_types=1);

namespace Ucitem\Resource;

use Ucitem\UCItemObject;

final class WebhookEndpoints extends AbstractResource
{
    /**
     * The response carries secret (ucitem_whs_…) once: store it now.
     *
     * @param array{url: string, enabled_events: list<string>, description?: string} $params
     */
    public function create(array $params, ?string $idempotencyKey = null): UCItemObject
    {
        $body = self::only($params, ['url', 'enabled_events', 'description']);
        return $this->client->request('POST', '/v1/webhook_endpoints', null, $body, $idempotencyKey);
    }

    public function retrieve(string $id): UCItemObject
    {
        return $this->client->request('GET', '/v1/webhook_endpoints/' . self::id($id));
    }

    /** @param array{limit?: int, starting_after?: string, ending_before?: string} $params */
    public function list(array $params = []): UCItemObject
    {
        return $this->client->request('GET', '/v1/webhook_endpoints', self::listQuery($params));
    }

    /** Disables the endpoint (nothing is deleted). */
    public function delete(string $id): UCItemObject
    {
        return $this->client->request('DELETE', '/v1/webhook_endpoints/' . self::id($id));
    }

    /** New secret in the response; the old one stays valid for 24 h. */
    public function rotateSecret(string $id, ?string $idempotencyKey = null): UCItemObject
    {
        return $this->client->request('POST', '/v1/webhook_endpoints/' . self::id($id) . '/rotate_secret', null, [], $idempotencyKey);
    }
}
