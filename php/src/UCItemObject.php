<?php

declare(strict_types=1);

namespace Ucitem;

/**
 * An API object: read it as $order->status or $order['status']; nested objects are wrapped
 * too. json_encode($obj) gives back exactly the JSON the API sent (empty objects stay {}).
 *
 * @implements \ArrayAccess<string, mixed>
 * @implements \IteratorAggregate<string, mixed>
 */
final class UCItemObject implements \ArrayAccess, \IteratorAggregate, \JsonSerializable, \Countable
{
    public ?ResponseMeta $lastResponse = null;

    /** @param \stdClass $data decoded with json_decode($json, false) */
    public function __construct(private \stdClass $data)
    {
    }

    public static function wrap(mixed $value): mixed
    {
        if ($value instanceof \stdClass) {
            return new self($value);
        }
        if (is_array($value)) {
            return array_map([self::class, 'wrap'], $value);
        }
        return $value;
    }

    public function __get(string $name): mixed
    {
        return property_exists($this->data, $name) ? self::wrap($this->data->{$name}) : null;
    }

    public function __isset(string $name): bool
    {
        return isset($this->data->{$name});
    }

    public function offsetExists(mixed $offset): bool
    {
        return property_exists($this->data, (string) $offset);
    }

    public function offsetGet(mixed $offset): mixed
    {
        return $this->__get((string) $offset);
    }

    public function offsetSet(mixed $offset, mixed $value): void
    {
        throw new \LogicException('UCITEM objects are read-only');
    }

    public function offsetUnset(mixed $offset): void
    {
        throw new \LogicException('UCITEM objects are read-only');
    }

    public function getIterator(): \Iterator
    {
        foreach (get_object_vars($this->data) as $k => $v) {
            yield $k => self::wrap($v);
        }
    }

    public function count(): int
    {
        return count(get_object_vars($this->data));
    }

    public function jsonSerialize(): \stdClass
    {
        return $this->data;
    }

    /** @return array<string, mixed> a plain array copy (nested objects become arrays). */
    public function toArray(): array
    {
        return json_decode(json_encode($this->data, JSON_THROW_ON_ERROR), true, 512, JSON_THROW_ON_ERROR);
    }
}
