<?php

declare(strict_types=1);

namespace Ucitem;

use Ucitem\Exception\ApiConnectionException;
use Ucitem\Exception\ApiException;
use Ucitem\Exception\ApiTimeoutException;
use Ucitem\Exception\AuthenticationException;
use Ucitem\Exception\IdempotencyException;
use Ucitem\Exception\InvalidRequestException;
use Ucitem\Exception\NotFoundException;
use Ucitem\Exception\PermissionDeniedException;
use Ucitem\Exception\RateLimitException;
use Ucitem\Exception\StateException;
use Ucitem\Resource\Customers;
use Ucitem\Resource\Events;
use Ucitem\Resource\Orders;
use Ucitem\Resource\PaymentIntents;
use Ucitem\Resource\Refunds;
use Ucitem\Resource\WebhookEndpoints;

/**
 * The UCITEM API v1 client.
 *
 *     $client = new \Ucitem\UCItem(getenv('UCITEM_API_KEY'));
 *
 * Idempotency and retries: every POST carries an Idempotency-Key (yours, exactly as given, or
 * a random one made once per call); a retry re-sends the identical request with the same key,
 * so a POST the server already committed is replayed, never applied twice. Retries happen on
 * connection errors, timeouts, 429, 409 idempotency_request_in_progress and 500/502/503/504,
 * with exponential backoff and jitter (Retry-After honoured, capped). No other 4xx is retried.
 */
final class UCItem
{
    public const DEFAULT_BASE_URL = 'https://api.ucitem.com';
    private const MAX_RETRY_DELAY = 8.0;
    private const MAX_RETRY_AFTER = 60.0;
    private const LOCAL_HOSTS = ['localhost', '127.0.0.1', '::1', '[::1]'];

    public readonly Customers $customers;
    public readonly Orders $orders;
    public readonly PaymentIntents $paymentIntents;
    public readonly Refunds $refunds;
    public readonly Events $events;
    public readonly WebhookEndpoints $webhookEndpoints;

    private string $apiKey;
    private string $baseUrl;
    private float $timeout;
    private int $maxRetries;
    private float $retryBaseDelay;
    /** @var callable|null */
    private $transport;

    /**
     * @param array{base_url?: string, timeout?: float|int, max_retries?: int,
     *              retry_base_delay?: float|int, transport?: callable} $options
     */
    public function __construct(string $apiKey, array $options = [])
    {
        if (!self::startsWithAny($apiKey, ['ucitem_test_', 'ucitem_live_', 'sk_test_', 'sk_live_'])) {
            throw new \InvalidArgumentException('apiKey must be a secret key starting with ucitem_test_ or ucitem_live_');
        }
        $base = $options['base_url'] ?? (getenv('UCITEM_API_BASE') ?: self::DEFAULT_BASE_URL);
        $parts = parse_url((string) $base);
        $scheme = strtolower($parts['scheme'] ?? '');
        $host = strtolower($parts['host'] ?? '');
        $ok = ($scheme === 'https' && $host !== '')
            || ($scheme === 'http' && in_array($host, self::LOCAL_HOSTS, true));
        if (!$ok) {
            throw new \InvalidArgumentException('base_url must be https:// (plain http only for localhost)');
        }
        $timeout = $options['timeout'] ?? 30.0;
        if (!is_int($timeout) && !is_float($timeout) || !is_finite((float) $timeout) || $timeout <= 0) {
            throw new \InvalidArgumentException('timeout must be finite and > 0');
        }
        $retries = $options['max_retries'] ?? 2;
        if (!is_int($retries) || $retries < 0 || $retries > 10) {
            throw new \InvalidArgumentException('max_retries must be an int between 0 and 10');
        }
        $delay = $options['retry_base_delay'] ?? 0.5;
        if (!is_int($delay) && !is_float($delay) || $delay < 0 || !is_finite((float) $delay)) {
            throw new \InvalidArgumentException('retry_base_delay must be >= 0');
        }
        $this->apiKey = $apiKey;
        $this->baseUrl = rtrim((string) $base, '/');
        $this->timeout = (float) $timeout;
        $this->maxRetries = $retries;
        $this->retryBaseDelay = (float) $delay;
        $this->transport = $options['transport'] ?? null;
        $this->customers = new Customers($this);
        $this->orders = new Orders($this);
        $this->paymentIntents = new PaymentIntents($this);
        $this->refunds = new Refunds($this);
        $this->events = new Events($this);
        $this->webhookEndpoints = new WebhookEndpoints($this);
    }

    public function livemode(): bool
    {
        return self::startsWithAny($this->apiKey, ['ucitem_live_', 'sk_live_']);
    }

    /** Keys issued before 2026-12-05 start sk_test_/sk_live_ and still work. */
    private static function startsWithAny(string $value, array $prefixes): bool
    {
        foreach ($prefixes as $prefix) {
            if (str_starts_with($value, $prefix)) {
                return true;
            }
        }
        return false;
    }

    public function baseUrl(): string
    {
        return $this->baseUrl;
    }

    /** @return array<string, mixed> never the key (var_dump, print_r, logs) */
    public function __debugInfo(): array
    {
        return ['mode' => $this->livemode() ? 'live' : 'test', 'base_url' => $this->baseUrl];
    }

    public function __serialize(): array
    {
        throw new \LogicException('UCITEM clients hold a secret key and can\'t be serialized');
    }

    /**
     * @internal used by the resources
     * @param array<string, mixed>|null $query
     * @param array<string, mixed>|null $body
     */
    public function request(string $method, string $path, ?array $query = null, ?array $body = null, ?string $idempotencyKey = null): UCItemObject
    {
        [$status, $headers, $raw, $key, $attempts] = $this->send($method, $path, $query, $body, $idempotencyKey, 'application/json');
        $decoded = self::decode($raw);
        if ($status >= 200 && $status < 300 && $decoded instanceof \stdClass) {
            $obj = new UCItemObject($decoded);
            $obj->lastResponse = new ResponseMeta(
                $status,
                $headers['request-id'] ?? null,
                $key,
                ($headers['idempotent-replayed'] ?? '') === 'true',
                $attempts,
            );
            return $obj;
        }
        throw self::error($status, $decoded, $headers, $key);
    }

    /** @internal binary answers (the receipt PDF) */
    public function requestBytes(string $path): string
    {
        [$status, $headers, $raw, $key] = $this->send('GET', $path, null, null, null, 'application/pdf');
        if ($status >= 200 && $status < 300) {
            return $raw;
        }
        throw self::error($status, self::decode($raw), $headers, $key);
    }

    /** @return array{0:int, 1:array<string,string>, 2:string, 3:?string, 4:int} */
    private function send(string $method, string $path, ?array $query, ?array $body, ?string $idempotencyKey, string $accept): array
    {
        $method = strtoupper($method);
        $url = $this->baseUrl . $path;
        $q = array_filter($query ?? [], static fn ($v) => $v !== null);
        if ($q !== []) {
            $q = array_map(static fn ($v) => is_bool($v) ? ($v ? 'true' : 'false') : $v, $q);
            $url .= '?' . http_build_query($q, '', '&', PHP_QUERY_RFC3986);
        }
        $headers = [
            'Authorization' => 'Bearer ' . $this->apiKey,
            'Accept' => $accept,
            'User-Agent' => sprintf('ucitem-php/%s (php %s; %s)', Version::VERSION, PHP_VERSION, strtolower(PHP_OS_FAMILY)),
        ];
        $content = null;
        $key = null;
        if ($method === 'POST') {
            if ($idempotencyKey !== null) {
                if ($idempotencyKey === '' || strlen($idempotencyKey) > 255) {
                    throw new \InvalidArgumentException('idempotencyKey must be 1-255 characters');
                }
                $key = $idempotencyKey;
            } else {
                $key = 'ucitem-php-' . self::uuid4();
            }
            $headers['Idempotency-Key'] = $key;
            $headers['Content-Type'] = 'application/json';
            $payload = array_filter($body ?? [], static fn ($v) => $v !== null);
            $content = json_encode($payload === [] ? new \stdClass() : $payload, JSON_THROW_ON_ERROR | JSON_UNESCAPED_SLASHES | JSON_UNESCAPED_UNICODE | JSON_PRESERVE_ZERO_FRACTION);
        } elseif ($idempotencyKey !== null) {
            throw new \InvalidArgumentException('idempotencyKey applies to POST requests only');
        }

        $attempt = 0;
        while (true) {
            $attempt++;
            try {
                [$status, $respHeaders, $raw] = $this->transport !== null
                    ? ($this->transport)($method, $url, $headers, $content, $this->timeout)
                    : $this->curl($method, $url, $headers, $content);
            } catch (ApiConnectionException $e) {
                if ($attempt > $this->maxRetries) {
                    throw new (get_class($e))($e->getMessage(), idempotencyKey: $key);
                }
                usleep((int) ($this->retryDelay($attempt, null) * 1_000_000));
                continue;
            }
            if ($attempt <= $this->maxRetries && self::shouldRetry($status, self::decode($raw))) {
                usleep((int) ($this->retryDelay($attempt, self::retryAfter($respHeaders)) * 1_000_000));
                continue;
            }
            return [$status, $respHeaders, $raw, $key, $attempt];
        }
    }

    /** @return array{0:int, 1:array<string,string>, 2:string} */
    private function curl(string $method, string $url, array $headers, ?string $content): array
    {
        $ch = curl_init($url);
        $lines = [];
        foreach ($headers as $k => $v) {
            $lines[] = "$k: $v";
        }
        $lines[] = 'Expect:';
        $respHeaders = [];
        curl_setopt_array($ch, [
            CURLOPT_CUSTOMREQUEST => $method,
            CURLOPT_HTTPHEADER => $lines,
            CURLOPT_RETURNTRANSFER => true,
            CURLOPT_FOLLOWLOCATION => false,
            CURLOPT_SSL_VERIFYPEER => true,
            CURLOPT_SSL_VERIFYHOST => 2,
            CURLOPT_TIMEOUT_MS => (int) ($this->timeout * 1000),
            CURLOPT_CONNECTTIMEOUT_MS => (int) (min($this->timeout, 10.0) * 1000),
            CURLOPT_PROTOCOLS => CURLPROTO_HTTP | CURLPROTO_HTTPS,
            CURLOPT_HEADERFUNCTION => static function ($ch, string $line) use (&$respHeaders): int {
                $parts = explode(':', $line, 2);
                if (count($parts) === 2) {
                    $respHeaders[strtolower(trim($parts[0]))] = trim($parts[1]);
                }
                return strlen($line);
            },
        ]);
        if ($content !== null) {
            curl_setopt($ch, CURLOPT_POSTFIELDS, $content);
        }
        $raw = curl_exec($ch);
        $errno = curl_errno($ch);
        $status = (int) curl_getinfo($ch, CURLINFO_RESPONSE_CODE);
        $error = curl_error($ch);
        curl_close($ch);
        $path = parse_url($url, PHP_URL_PATH);
        if ($errno === CURLE_OPERATION_TIMEDOUT) {
            throw new ApiTimeoutException("Request to $method $path timed out.");
        }
        if ($errno !== 0 || $raw === false) {
            throw new ApiConnectionException("Request to $method $path failed (" . substr($error, 0, 200) . ').');
        }
        return [$status, $respHeaders, (string) $raw];
    }

    private function retryDelay(int $attempt, ?float $retryAfter): float
    {
        if ($retryAfter !== null) {
            return min(max($retryAfter, 0.0), self::MAX_RETRY_AFTER);
        }
        $base = min($this->retryBaseDelay * (2 ** ($attempt - 1)), self::MAX_RETRY_DELAY);
        return $base * (0.75 + mt_rand() / mt_getrandmax() / 4);
    }

    private static function retryAfter(array $headers): ?float
    {
        $raw = $headers['retry-after'] ?? null;
        return $raw !== null && is_numeric($raw) && is_finite((float) $raw) ? (float) $raw : null;
    }

    private static function shouldRetry(int $status, mixed $body): bool
    {
        if (in_array($status, [429, 500, 502, 503, 504], true)) {
            return true;
        }
        return $status === 409 && $body instanceof \stdClass && isset($body->error->code)
            && $body->error->code === 'idempotency_request_in_progress';
    }

    private static function decode(string $raw): mixed
    {
        if ($raw === '') {
            return null;
        }
        try {
            return json_decode($raw, false, 512, JSON_THROW_ON_ERROR | JSON_BIGINT_AS_STRING);
        } catch (\JsonException) {
            return null;
        }
    }

    private static function error(int $status, mixed $body, array $headers, ?string $key): ApiException
    {
        $requestId = $headers['request-id'] ?? null;
        $err = $body instanceof \stdClass && ($body->error ?? null) instanceof \stdClass ? $body->error : null;
        if ($err === null) {
            return new ApiException("Unexpected response from the API (HTTP $status).", $status, 'api_error', null, null, $requestId, $key);
        }
        $type = (string) ($err->type ?? 'api_error');
        $code = isset($err->code) ? (string) $err->code : null;
        $class = match ($type) {
            'invalid_request_error' => $status === 404 ? NotFoundException::class : InvalidRequestException::class,
            'authentication_error' => AuthenticationException::class,
            'permission_error' => PermissionDeniedException::class,
            'state_error' => str_starts_with((string) $code, 'idempotency_') ? IdempotencyException::class : StateException::class,
            'rate_limit_error' => RateLimitException::class,
            default => ApiException::class,
        };
        $message = (string) ($err->message ?? "HTTP $status");
        $param = isset($err->param) ? (string) $err->param : null;
        $rid = isset($err->request_id) && $err->request_id !== '' ? (string) $err->request_id : $requestId;
        if ($class === RateLimitException::class) {
            return new RateLimitException($message, $status, $type, $code, $param, $rid, $key, self::retryAfter($headers));
        }
        return new $class($message, $status, $type, $code, $param, $rid, $key);
    }

    private static function uuid4(): string
    {
        $b = random_bytes(16);
        $b[6] = chr((ord($b[6]) & 0x0f) | 0x40);
        $b[8] = chr((ord($b[8]) & 0x3f) | 0x80);
        return vsprintf('%s%s-%s-%s-%s-%s%s%s', str_split(bin2hex($b), 4));
    }
}
