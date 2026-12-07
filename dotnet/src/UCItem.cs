using System;
using System.Collections.Generic;
using System.Globalization;
using System.Linq;
using System.Net.Http;
using System.Net.Http.Headers;
using System.Runtime.InteropServices;
using System.Text;
using System.Threading;
using System.Threading.Tasks;

namespace Ucitem
{
    /// <summary>Client options.</summary>
    public sealed class UCItemOptions
    {
        /// <summary><c>$UCITEM_API_BASE</c> or https://api.ucitem.com; http:// only for localhost.</summary>
        public string? BaseUrl { get; set; }
        /// <summary>Per attempt (default 30 s).</summary>
        public TimeSpan Timeout { get; set; } = TimeSpan.FromSeconds(30);
        /// <summary>0–10 (default 2).</summary>
        public int MaxRetries { get; set; } = 2;
        /// <summary>First wait; doubles, jittered, at most 8 s (default 0.5 s).</summary>
        public TimeSpan RetryBaseDelay { get; set; } = TimeSpan.FromMilliseconds(500);
        /// <summary>Your own HttpClient (proxy, handler). Keep automatic redirects off.</summary>
        public HttpClient? HttpClient { get; set; }
    }

    /// <summary>
    /// The UCITEM API v1 client. Create one and reuse it (thread-safe).
    /// <code>
    /// var client = new UCItem(Environment.GetEnvironmentVariable("UCITEM_API_KEY")!);
    /// var order = await client.Orders.CreateAsync(new {
    ///     description = "Pro, 1 month",
    ///     line_items = new[] { new { description = "Pro, 1 month", quantity = 1, unit_amount = 5_000_000 } },
    ///     payment = new { return_url = "https://t.me/my_bot" },
    /// });
    /// </code>
    /// Every POST carries an Idempotency-Key (yours, exactly as given, or a random one made once
    /// per call); a retry re-sends the identical request with the same key, so a POST the server
    /// already committed is replayed, never applied twice. Retries: connection errors, timeouts,
    /// 429, 409 idempotency_request_in_progress and 500/502/503/504, with exponential backoff and
    /// jitter (Retry-After honoured, capped). No other 4xx is retried.
    /// </summary>
    public sealed class UCItem : IDisposable
    {
        public const string DefaultBaseUrl = "https://api.ucitem.com";
        public const string Version = "0.1.0";
        private const double MaxRetryDelay = 8.0;
        private const double MaxRetryAfter = 60.0;
        private static readonly string[] Local = { "localhost", "127.0.0.1", "::1", "[::1]" };
        private static readonly ThreadLocal<Random> Rng = new ThreadLocal<Random>(() => new Random(Guid.NewGuid().GetHashCode()));

        private readonly string _apiKey;
        private readonly TimeSpan _timeout;
        private readonly int _maxRetries;
        private readonly double _retryBase;
        private readonly HttpClient _http;
        private readonly bool _ownsHttp;
        private readonly string _userAgent;

        public UCItem(string apiKey, UCItemOptions? options = null)
        {
            var o = options ?? new UCItemOptions();
            if (apiKey == null || !StartsWithAny(apiKey, "ucitem_test_", "ucitem_live_", "sk_test_", "sk_live_"))
                throw new ArgumentException("apiKey must be a secret key starting with ucitem_test_ or ucitem_live_");
            var b = o.BaseUrl;
            if (string.IsNullOrEmpty(b)) b = Environment.GetEnvironmentVariable("UCITEM_API_BASE");
            if (string.IsNullOrEmpty(b)) b = DefaultBaseUrl;
            if (!Uri.TryCreate(b, UriKind.Absolute, out var u) ||
                !((u.Scheme == "https" && u.Host.Length > 0) || (u.Scheme == "http" && Local.Contains(u.Host.ToLowerInvariant()))))
                throw new ArgumentException("BaseUrl must be https:// (plain http only for localhost)");
            if (o.Timeout <= TimeSpan.Zero) throw new ArgumentException("Timeout must be > 0");
            if (o.MaxRetries < 0 || o.MaxRetries > 10) throw new ArgumentException("MaxRetries must be between 0 and 10");
            if (o.RetryBaseDelay < TimeSpan.Zero) throw new ArgumentException("RetryBaseDelay must be >= 0");
            _apiKey = apiKey;
            BaseUrl = b!.TrimEnd('/');
            _timeout = o.Timeout;
            _maxRetries = o.MaxRetries;
            _retryBase = o.RetryBaseDelay.TotalSeconds;
            if (o.HttpClient != null)
            {
                _http = o.HttpClient;
            }
            else
            {
                _http = new HttpClient(new HttpClientHandler { AllowAutoRedirect = false }) { Timeout = System.Threading.Timeout.InfiniteTimeSpan };
                _ownsHttp = true;
            }
            _userAgent = "ucitem-dotnet/" + Version + " (" + RuntimeInformation.FrameworkDescription.Trim() + "; "
                         + RuntimeInformation.OSDescription.Trim() + ")";
            Customers = new CustomersResource(this);
            Orders = new OrdersResource(this);
            PaymentIntents = new PaymentIntentsResource(this);
            Refunds = new RefundsResource(this);
            Events = new EventsResource(this);
            WebhookEndpoints = new WebhookEndpointsResource(this);
        }

        public string BaseUrl { get; }
        public bool IsLivemode => StartsWithAny(_apiKey, "ucitem_live_", "sk_live_");

        /// <summary>Keys issued before 2026-12-05 start sk_test_/sk_live_ and still work.</summary>
        private static bool StartsWithAny(string value, params string[] prefixes)
        {
            foreach (var p in prefixes)
                if (value.StartsWith(p, StringComparison.Ordinal)) return true;
            return false;
        }

        public CustomersResource Customers { get; }
        public OrdersResource Orders { get; }
        public PaymentIntentsResource PaymentIntents { get; }
        public RefundsResource Refunds { get; }
        public EventsResource Events { get; }
        public WebhookEndpointsResource WebhookEndpoints { get; }

        /// <summary>Never the key.</summary>
        public override string ToString() => "UCItem{mode=" + (IsLivemode ? "live" : "test") + ", baseUrl=" + BaseUrl + "}";

        public void Dispose()
        {
            if (_ownsHttp) _http.Dispose();
        }

        // ------------------------------------------------------------------ transport

        private sealed class Answer
        {
            public int Status;
            public byte[] Body = Array.Empty<byte>();
            public HttpResponseMessage Response = null!;
            public string? Key;
            public int Attempts;

            public string? Header(string name) =>
                Response.Headers.TryGetValues(name, out var v) ? v.FirstOrDefault() : null;
        }

        private async Task<Answer> SendAsync(HttpMethod method, string path, IDictionary<string, object?>? query,
            IDictionary<string, object?>? body, RequestOptions? options, string accept, CancellationToken ct)
        {
            var url = new StringBuilder(BaseUrl).Append(path);
            if (query != null)
            {
                var sep = '?';
                foreach (var kv in query)
                {
                    if (kv.Value == null) continue;
                    var v = kv.Value is bool x ? (x ? "true" : "false") : Convert.ToString(kv.Value, CultureInfo.InvariantCulture);
                    url.Append(sep).Append(Uri.EscapeDataString(kv.Key)).Append('=').Append(Uri.EscapeDataString(v ?? ""));
                    sep = '&';
                }
            }
            string? key = null;
            byte[]? content = null;
            if (method == HttpMethod.Post)
            {
                key = options?.IdempotencyKey ?? "ucitem-dotnet-" + Guid.NewGuid().ToString("D");
                var clean = new Dictionary<string, object?>();
                if (body != null)
                    foreach (var kv in body)
                        if (kv.Value != null) clean[kv.Key] = kv.Value;
                content = Encoding.UTF8.GetBytes(Json.Stringify(clean));
            }
            else if (options?.IdempotencyKey != null)
            {
                throw new ArgumentException("IdempotencyKey applies to POST requests only");
            }

            for (var attempt = 1; ; attempt++)
            {
                using var req = new HttpRequestMessage(method, url.ToString());
                req.Headers.TryAddWithoutValidation("Authorization", "Bearer " + _apiKey);
                req.Headers.TryAddWithoutValidation("Accept", accept);
                req.Headers.TryAddWithoutValidation("User-Agent", _userAgent);
                if (content != null)
                {
                    req.Headers.TryAddWithoutValidation("Idempotency-Key", key);
                    req.Content = new ByteArrayContent(content);
                    req.Content.Headers.ContentType = new MediaTypeHeaderValue("application/json");
                }
                using var cts = CancellationTokenSource.CreateLinkedTokenSource(ct);
                cts.CancelAfter(_timeout);
                HttpResponseMessage resp;
                byte[] raw;
                try
                {
                    resp = await _http.SendAsync(req, HttpCompletionOption.ResponseContentRead, cts.Token).ConfigureAwait(false);
                    raw = await resp.Content.ReadAsByteArrayAsync().ConfigureAwait(false);
                }
                catch (Exception e) when (!ct.IsCancellationRequested && (e is HttpRequestException || e is OperationCanceledException || e is System.IO.IOException))
                {
                    var timedOut = e is OperationCanceledException;
                    if (attempt <= _maxRetries)
                    {
                        await Task.Delay(Delay(attempt, null), ct).ConfigureAwait(false);
                        continue;
                    }
                    if (timedOut)
                        throw new ApiTimeoutException("Request to " + method + " " + path + " timed out.", key);
                    var why = e.GetBaseException().Message ?? e.GetType().Name;
                    throw new ApiConnectionException("Request to " + method + " " + path + " failed ("
                        + e.GetType().Name + ": " + (why.Length > 200 ? why.Substring(0, 200) : why) + ").", key);
                }
                var status = (int)resp.StatusCode;
                if (attempt <= _maxRetries && ShouldRetry(status, raw))
                {
                    var wait = Delay(attempt, RetryAfter(resp));
                    resp.Dispose();
                    await Task.Delay(wait, ct).ConfigureAwait(false);
                    continue;
                }
                return new Answer { Status = status, Body = raw, Response = resp, Key = key, Attempts = attempt };
            }
        }

        private TimeSpan Delay(int attempt, double? retryAfter)
        {
            double s;
            if (retryAfter.HasValue) s = Math.Min(Math.Max(retryAfter.Value, 0.0), MaxRetryAfter);
            else s = Math.Min(_retryBase * Math.Pow(2, attempt - 1), MaxRetryDelay) * (0.75 + Rng.Value!.NextDouble() / 4);
            return TimeSpan.FromMilliseconds(s * 1000);
        }

        private static double? RetryAfter(HttpResponseMessage r)
        {
            if (!r.Headers.TryGetValues("Retry-After", out var vals)) return null;
            var raw = vals.FirstOrDefault();
            return raw != null && double.TryParse(raw.Trim(), NumberStyles.Float, CultureInfo.InvariantCulture, out var v)
                   && !double.IsNaN(v) && !double.IsInfinity(v) ? v : (double?)null;
        }

        private static Dictionary<string, object?>? Decode(byte[] raw)
        {
            if (raw.Length == 0) return null;
            try
            {
                return Json.Parse(Encoding.UTF8.GetString(raw)) as Dictionary<string, object?>;
            }
            catch (FormatException)
            {
                return null;
            }
        }

        private static bool ShouldRetry(int status, byte[] body)
        {
            if (status == 429 || status == 500 || status == 502 || status == 503 || status == 504) return true;
            if (status != 409) return false;
            return Decode(body) is { } b && b.TryGetValue("error", out var e) && e is Dictionary<string, object?> err
                   && err.TryGetValue("code", out var c) && (c as string) == "idempotency_request_in_progress";
        }

        internal async Task<UCItemObject> RequestAsync(HttpMethod method, string path, IDictionary<string, object?>? query,
            IDictionary<string, object?>? body, RequestOptions? options, CancellationToken ct)
        {
            var a = await SendAsync(method, path, query, body, options, "application/json", ct).ConfigureAwait(false);
            using (a.Response)
            {
                var decoded = Decode(a.Body);
                if (a.Status >= 200 && a.Status < 300 && decoded != null)
                {
                    return new UCItemObject(decoded)
                    {
                        LastResponse = new ResponseMeta(a.Status, a.Header("Request-Id"), a.Key,
                            a.Header("Idempotent-Replayed") == "true", a.Attempts),
                    };
                }
                throw Error(a, decoded);
            }
        }

        internal async Task<byte[]> RequestBytesAsync(string path, CancellationToken ct)
        {
            var a = await SendAsync(HttpMethod.Get, path, null, null, null, "application/pdf", ct).ConfigureAwait(false);
            using (a.Response)
            {
                if (a.Status >= 200 && a.Status < 300) return a.Body;
                throw Error(a, Decode(a.Body));
            }
        }

        private static ApiException Error(Answer a, Dictionary<string, object?>? body)
        {
            var rid = a.Header("Request-Id");
            if (body == null || !body.TryGetValue("error", out var raw) || !(raw is Dictionary<string, object?> err))
                return new ApiException("Unexpected response from the API (HTTP " + a.Status + ").", a.Status, "api_error", null, null, rid, a.Key);
            string? Str(string k) => err.TryGetValue(k, out var v) && v != null ? Convert.ToString(v, CultureInfo.InvariantCulture) : null;
            var type = Str("type") ?? "api_error";
            var code = Str("code");
            var param = Str("param");
            var msg = Str("message") ?? "HTTP " + a.Status;
            var r2 = Str("request_id");
            if (!string.IsNullOrEmpty(r2)) rid = r2;
            switch (type)
            {
                case "invalid_request_error":
                    return a.Status == 404
                        ? new NotFoundException(msg, a.Status, type, code, param, rid, a.Key)
                        : new InvalidRequestException(msg, a.Status, type, code, param, rid, a.Key);
                case "authentication_error": return new AuthenticationException(msg, a.Status, type, code, param, rid, a.Key);
                case "permission_error": return new PermissionDeniedException(msg, a.Status, type, code, param, rid, a.Key);
                case "state_error":
                    return code != null && code.StartsWith("idempotency_", StringComparison.Ordinal)
                        ? new IdempotencyException(msg, a.Status, type, code, param, rid, a.Key)
                        : new StateException(msg, a.Status, type, code, param, rid, a.Key);
                case "rate_limit_error": return new RateLimitException(msg, a.Status, type, code, param, rid, a.Key, RetryAfter(a.Response));
                default: return new ApiException(msg, a.Status, type, code, param, rid, a.Key);
            }
        }
    }
}
