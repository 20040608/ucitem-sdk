using System;
using System.Collections.Generic;
using System.Diagnostics;
using System.Net.Http;
using System.Threading;
using System.Threading.Tasks;

namespace Ucitem
{
    /// <summary>Shared helpers of the resource classes.</summary>
    public abstract class ResourceBase
    {
        private protected readonly UCItem C;
        private static readonly HttpMethod Delete = new HttpMethod("DELETE");

        private protected ResourceBase(UCItem client) { C = client; }

        private protected static string Id(string id)
        {
            if (string.IsNullOrEmpty(id)) throw new ArgumentException("id must be a non-empty string");
            return Uri.EscapeDataString(id);
        }

        private protected static Dictionary<string, object?> Only(object? parameters, params string[] allowed)
        {
            var d = Json.ToDictionary(parameters);
            foreach (var k in d.Keys)
                if (Array.IndexOf(allowed, k) < 0) throw new ArgumentException("unknown parameter: " + k);
            return d;
        }

        private protected static Dictionary<string, object?> ListQuery(object? parameters, params string[] extra)
        {
            var all = new List<string> { "limit", "starting_after", "ending_before" };
            all.AddRange(extra);
            var q = new Dictionary<string, object?>();
            foreach (var kv in Only(parameters, all.ToArray()))
            {
                var k = kv.Key == "created_gte" ? "created[gte]" : kv.Key == "created_lte" ? "created[lte]" : kv.Key;
                q[k] = kv.Value;
            }
            return q;
        }

        private protected Task<UCItemObject> Get(string path, IDictionary<string, object?>? query, CancellationToken ct) =>
            C.RequestAsync(HttpMethod.Get, path, query, null, null, ct);

        private protected Task<UCItemObject> Post(string path, IDictionary<string, object?>? body, RequestOptions? o, CancellationToken ct) =>
            C.RequestAsync(HttpMethod.Post, path, null, body, o, ct);

        private protected Task<UCItemObject> Del(string path, CancellationToken ct) =>
            C.RequestAsync(Delete, path, null, null, null, ct);
    }

    /// <summary>Customers: CreateAsync returns the existing customer with the same external_ref (200).</summary>
    public sealed class CustomersResource : ResourceBase
    {
        internal CustomersResource(UCItem c) : base(c) { }

        /// <summary>external_ref (required), email, phone.</summary>
        public Task<UCItemObject> CreateAsync(object parameters, RequestOptions? options = null, CancellationToken ct = default) =>
            Post("/v1/customers", Only(parameters, "external_ref", "email", "phone"), options, ct);

        public Task<UCItemObject> RetrieveAsync(string id, CancellationToken ct = default) => Get("/v1/customers/" + Id(id), null, ct);

        /// <summary>limit, starting_after, ending_before, external_ref.</summary>
        public Task<UCItemObject> ListAsync(object? parameters = null, CancellationToken ct = default) =>
            Get("/v1/customers", ListQuery(parameters, "external_ref"), ct);
    }

    /// <summary>Orders: "payment" = { return_url } also creates the first PaymentIntent.</summary>
    public sealed class OrdersResource : ResourceBase
    {
        internal OrdersResource(UCItem c) : base(c) { }

        /// <summary>description, line_items, customer, customer_external_ref, metadata, expires_in, payment.</summary>
        public Task<UCItemObject> CreateAsync(object parameters, RequestOptions? options = null, CancellationToken ct = default) =>
            Post("/v1/orders", Only(parameters, "description", "line_items", "customer", "customer_external_ref",
                "metadata", "expires_in", "payment"), options, ct);

        public Task<UCItemObject> RetrieveAsync(string id, CancellationToken ct = default) => Get("/v1/orders/" + Id(id), null, ct);

        /// <summary>limit, starting_after, ending_before, status, customer, created_gte, created_lte (RFC 3339 UTC).</summary>
        public Task<UCItemObject> ListAsync(object? parameters = null, CancellationToken ct = default) =>
            Get("/v1/orders", ListQuery(parameters, "status", "customer", "created_gte", "created_lte"), ct);

        public Task<UCItemObject> CancelAsync(string id, RequestOptions? options = null, CancellationToken ct = default) =>
            Post("/v1/orders/" + Id(id) + "/cancel", null, options, ct);
    }

    /// <summary>PaymentIntents: CreateAsync answers 201 requires_payment, or 202 creating (then WaitUntilReadyAsync).</summary>
    public sealed class PaymentIntentsResource : ResourceBase
    {
        internal PaymentIntentsResource(UCItem c) : base(c) { }

        /// <summary>order, return_url.</summary>
        public Task<UCItemObject> CreateAsync(object parameters, RequestOptions? options = null, CancellationToken ct = default) =>
            Post("/v1/payment_intents", Only(parameters, "order", "return_url"), options, ct);

        public Task<UCItemObject> RetrieveAsync(string id, CancellationToken ct = default) => Get("/v1/payment_intents/" + Id(id), null, ct);

        /// <summary>limit, starting_after, ending_before, order, status.</summary>
        public Task<UCItemObject> ListAsync(object? parameters = null, CancellationToken ct = default) =>
            Get("/v1/payment_intents", ListQuery(parameters, "order", "status"), ct);

        public Task<UCItemObject> CancelAsync(string id, RequestOptions? options = null, CancellationToken ct = default) =>
            Post("/v1/payment_intents/" + Id(id) + "/cancel", null, options, ct);

        /// <summary>The buyer's receipt as PDF bytes (StateException receipt_not_ready until issued).</summary>
        public Task<byte[]> ReceiptAsync(string id, CancellationToken ct = default) =>
            C.RequestBytesAsync("/v1/payment_intents/" + Id(id) + "/receipt", ct);

        /// <summary>Polls a creating PaymentIntent until it has a checkout (or ends). Defaults: 30 s, every 1 s.</summary>
        public async Task<UCItemObject> WaitUntilReadyAsync(string id, TimeSpan? timeout = null, TimeSpan? interval = null, CancellationToken ct = default)
        {
            var limit = timeout ?? TimeSpan.FromSeconds(30);
            var step = interval ?? TimeSpan.FromSeconds(1);
            var watch = Stopwatch.StartNew();
            while (true)
            {
                var pi = await RetrieveAsync(id, ct).ConfigureAwait(false);
                if (pi.GetString("status") != "creating" || watch.Elapsed >= limit) return pi;
                await Task.Delay(step, ct).ConfigureAwait(false);
            }
        }
    }

    /// <summary>Refunds: amount defaults to everything still refundable.</summary>
    public sealed class RefundsResource : ResourceBase
    {
        internal RefundsResource(UCItem c) : base(c) { }

        /// <summary>payment_intent, amount, reason, note.</summary>
        public Task<UCItemObject> CreateAsync(object parameters, RequestOptions? options = null, CancellationToken ct = default) =>
            Post("/v1/refunds", Only(parameters, "payment_intent", "amount", "reason", "note"), options, ct);

        public Task<UCItemObject> RetrieveAsync(string id, CancellationToken ct = default) => Get("/v1/refunds/" + Id(id), null, ct);

        /// <summary>limit, starting_after, ending_before, payment_intent.</summary>
        public Task<UCItemObject> ListAsync(object? parameters = null, CancellationToken ct = default) =>
            Get("/v1/refunds", ListQuery(parameters, "payment_intent"), ct);

        public Task<byte[]> ReceiptAsync(string id, CancellationToken ct = default) =>
            C.RequestBytesAsync("/v1/refunds/" + Id(id) + "/receipt", ct);
    }

    /// <summary>Events of the project.</summary>
    public sealed class EventsResource : ResourceBase
    {
        internal EventsResource(UCItem c) : base(c) { }

        public Task<UCItemObject> RetrieveAsync(string id, CancellationToken ct = default) => Get("/v1/events/" + Id(id), null, ct);

        /// <summary>limit, starting_after, ending_before, type, created_gte, created_lte.</summary>
        public Task<UCItemObject> ListAsync(object? parameters = null, CancellationToken ct = default) =>
            Get("/v1/events", ListQuery(parameters, "type", "created_gte", "created_lte"), ct);
    }

    /// <summary>WebhookEndpoints: CreateAsync carries secret (ucitem_whs_…) once; store it then.</summary>
    public sealed class WebhookEndpointsResource : ResourceBase
    {
        internal WebhookEndpointsResource(UCItem c) : base(c) { }

        /// <summary>url, enabled_events, description.</summary>
        public Task<UCItemObject> CreateAsync(object parameters, RequestOptions? options = null, CancellationToken ct = default) =>
            Post("/v1/webhook_endpoints", Only(parameters, "url", "enabled_events", "description"), options, ct);

        public Task<UCItemObject> RetrieveAsync(string id, CancellationToken ct = default) => Get("/v1/webhook_endpoints/" + Id(id), null, ct);

        /// <summary>limit, starting_after, ending_before.</summary>
        public Task<UCItemObject> ListAsync(object? parameters = null, CancellationToken ct = default) =>
            Get("/v1/webhook_endpoints", ListQuery(parameters), ct);

        /// <summary>Disables the endpoint (nothing is deleted).</summary>
        public Task<UCItemObject> DeleteAsync(string id, CancellationToken ct = default) => Del("/v1/webhook_endpoints/" + Id(id), ct);

        /// <summary>New secret in the response; the old one stays valid for 24 h.</summary>
        public Task<UCItemObject> RotateSecretAsync(string id, RequestOptions? options = null, CancellationToken ct = default) =>
            Post("/v1/webhook_endpoints/" + Id(id) + "/rotate_secret", null, options, ct);
    }
}
