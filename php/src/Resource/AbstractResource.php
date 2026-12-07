<?php

declare(strict_types=1);

namespace Ucitem\Resource;

use Ucitem\UCItem;

/** @internal */
abstract class AbstractResource
{
    public function __construct(protected readonly UCItem $client)
    {
    }

    protected static function id(string $id): string
    {
        if ($id === '') {
            throw new \InvalidArgumentException('id must be a non-empty string');
        }
        return rawurlencode($id);
    }

    /**
     * Only the listed parameters, so a typo is an error here rather than a silent no-op.
     *
     * @param array<string, mixed> $params
     * @param list<string> $allowed
     * @return array<string, mixed>
     */
    protected static function only(array $params, array $allowed): array
    {
        $unknown = array_diff(array_keys($params), $allowed);
        if ($unknown !== []) {
            throw new \InvalidArgumentException('unknown parameter: ' . implode(', ', $unknown));
        }
        return $params;
    }

    /** @param array<string, mixed> $params */
    protected static function listQuery(array $params, array $extra = []): array
    {
        $q = self::only($params, array_merge(['limit', 'starting_after', 'ending_before'], $extra));
        foreach (['created_gte' => 'created[gte]', 'created_lte' => 'created[lte]'] as $k => $wire) {
            if (array_key_exists($k, $q)) {
                $q[$wire] = $q[$k];
                unset($q[$k]);
            }
        }
        return $q;
    }
}
