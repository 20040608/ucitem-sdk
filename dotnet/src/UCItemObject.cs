using System;
using System.Collections.Generic;
using System.Globalization;
using System.Linq;

namespace Ucitem
{
    /// <summary>What the SDK knows about the HTTP exchange that produced an object.</summary>
    public sealed class ResponseMeta
    {
        internal ResponseMeta(int httpStatus, string? requestId, string? idempotencyKey, bool idempotentReplayed, int attempts)
        {
            HttpStatus = httpStatus;
            RequestId = requestId;
            IdempotencyKey = idempotencyKey;
            IdempotentReplayed = idempotentReplayed;
            Attempts = attempts;
        }

        public int HttpStatus { get; }
        public string? RequestId { get; }
        /// <summary>The Idempotency-Key the POST carried (null for GET/DELETE).</summary>
        public string? IdempotencyKey { get; }
        /// <summary>True when the server answered a repeated key with the stored response.</summary>
        public bool IdempotentReplayed { get; }
        public int Attempts { get; }
    }

    /// <summary>Per-call options: <c>new RequestOptions { IdempotencyKey = "order-42" }</c>.</summary>
    public sealed class RequestOptions
    {
        private string? _key;

        /// <summary>POST only; 1–255 characters, sent exactly as given.</summary>
        public string? IdempotencyKey
        {
            get => _key;
            set
            {
                if (value != null && (value.Length == 0 || value.Length > 255))
                    throw new ArgumentException("IdempotencyKey must be 1-255 characters");
                _key = value;
            }
        }
    }

    /// <summary>An API object: the JSON as sent by the server, with typed getters.</summary>
    public sealed class UCItemObject
    {
        private readonly Dictionary<string, object?> _data;

        public UCItemObject(Dictionary<string, object?> data) { _data = data; }

        /// <summary>The raw value (string, long, decimal, bool, Dictionary, List or null).</summary>
        public object? this[string key] => _data.TryGetValue(key, out var v) ? v : null;

        public bool Has(string key) => _data.ContainsKey(key);

        public string? GetString(string key) => this[key] is string s ? s : null;

        public string? Id => GetString("id");

        public long? GetLong(string key) => this[key] switch
        {
            long l => l,
            decimal d when d == Math.Truncate(d) => (long)d,
            _ => null,
        };

        public bool? GetBool(string key) => this[key] is bool b ? b : (bool?)null;

        public UCItemObject? GetObject(string key) =>
            this[key] is Dictionary<string, object?> d ? new UCItemObject(d) : null;

        /// <summary>A list of objects, e.g. <c>GetList("data")</c> of a list response.</summary>
        public IReadOnlyList<UCItemObject> GetList(string key) =>
            this[key] is List<object?> l
                ? l.OfType<Dictionary<string, object?>>().Select(d => new UCItemObject(d)).ToList()
                : new List<UCItemObject>();

        public Dictionary<string, object?> ToDictionary() => _data;

        public string ToJson() => Json.Stringify(_data);

        /// <summary>Set on objects returned by a request.</summary>
        public ResponseMeta? LastResponse { get; internal set; }

        public override string ToString()
        {
            var obj = GetString("object") ?? "object";
            return string.Format(CultureInfo.InvariantCulture, "<{0} {1}> {2}", obj, Id ?? "", ToJson());
        }
    }
}
