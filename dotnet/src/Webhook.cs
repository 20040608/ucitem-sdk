using System;
using System.Collections.Generic;
using System.Security.Cryptography;
using System.Text;
using System.Text.RegularExpressions;

namespace Ucitem
{
    /// <summary>
    /// Webhook signature verification.
    /// <c>UCITEM-Signature: t=&lt;unix seconds&gt;,v1=&lt;hex HMAC-SHA256(secret, "{t}.{raw_body}")&gt;[,v1=...]</c>
    /// Verify the raw body first, parse only afterwards. Any v1 may match (two are sent while a
    /// secret rotates); the timestamp must be within 300 s. Checks run in this order and the first
    /// failure is the reason: malformed_header, no_valid_signature, timestamp_outside_tolerance.
    /// Dedupe on the event id as well.
    /// </summary>
    public static class Webhook
    {
        public const string Header = "UCITEM-Signature";
        public const int DefaultTolerance = 300;
        private static readonly Regex Hex64 = new Regex("^[0-9a-f]{64}$", RegexOptions.CultureInvariant);
        private static readonly Regex Digits = new Regex("^[0-9]{1,15}$", RegexOptions.CultureInvariant);

        /// <summary>Hex HMAC-SHA256 of "{timestamp}.{raw_body}" (for your own tests).</summary>
        public static string ComputeSignature(byte[] payload, string secret, long timestamp)
        {
            using var mac = new HMACSHA256(Encoding.UTF8.GetBytes(secret));
            var prefix = Encoding.UTF8.GetBytes(timestamp.ToString(System.Globalization.CultureInfo.InvariantCulture) + ".");
            var all = new byte[prefix.Length + payload.Length];
            Buffer.BlockCopy(prefix, 0, all, 0, prefix.Length);
            Buffer.BlockCopy(payload, 0, all, prefix.Length, payload.Length);
            var sum = mac.ComputeHash(all);
            var b = new StringBuilder(64);
            foreach (var x in sum) b.Append(x.ToString("x2", System.Globalization.CultureInfo.InvariantCulture));
            return b.ToString();
        }

        private static bool FixedTimeEquals(string a, string b)
        {
            if (a.Length != b.Length) return false;
            var diff = 0;
            for (var i = 0; i < a.Length; i++) diff |= a[i] ^ b[i];
            return diff == 0;
        }

        /// <summary>Throws <see cref="SignatureVerificationException"/> unless the header is valid for the raw payload.</summary>
        public static void VerifyHeader(byte[] payload, string? header, string secret, int tolerance = DefaultTolerance, long? now = null)
        {
            if (string.IsNullOrEmpty(secret)) throw new ArgumentException("the endpoint signing secret is required");
            if (tolerance < 0) throw new ArgumentException("tolerance must be >= 0");
            if (string.IsNullOrEmpty(header) || header!.Length > 4096)
                throw new SignatureVerificationException("malformed_header", "Missing or oversized header.");
            long? t = null;
            var sigs = new List<string>();
            foreach (var part in header.Split(','))
            {
                var p = part.Trim();
                var eq = p.IndexOf('=');
                if (eq <= 0) throw new SignatureVerificationException("malformed_header", "Header item without '='.");
                var k = p.Substring(0, eq);
                var v = p.Substring(eq + 1);
                if (k == "t")
                {
                    if (t != null || !Digits.IsMatch(v)) throw new SignatureVerificationException("malformed_header", "Bad or repeated t=.");
                    t = long.Parse(v, System.Globalization.CultureInfo.InvariantCulture);
                }
                else if (k == "v1")
                {
                    if (!Hex64.IsMatch(v)) throw new SignatureVerificationException("malformed_header", "v1= is not 64 hex.");
                    sigs.Add(v);
                }
            }
            if (t == null || sigs.Count == 0) throw new SignatureVerificationException("malformed_header", "Header needs t= and v1=.");
            var expected = ComputeSignature(payload, secret, t.Value);
            var ok = false;
            foreach (var s in sigs) ok |= FixedTimeEquals(expected, s); // no early exit
            if (!ok) throw new SignatureVerificationException("no_valid_signature", "No v1 signature matches.");
            var current = now ?? DateTimeOffset.UtcNow.ToUnixTimeSeconds();
            if (Math.Abs(current - t.Value) > tolerance)
                throw new SignatureVerificationException("timestamp_outside_tolerance", "Timestamp is more than " + tolerance + " s from now.");
        }

        /// <summary>Verify, then parse. Returns the event (<c>GetString("type")</c>, <c>GetObject("data")</c>).</summary>
        public static UCItemObject ConstructEvent(byte[] payload, string? header, string secret, int tolerance = DefaultTolerance, long? now = null)
        {
            VerifyHeader(payload, header, secret, tolerance, now);
            object? parsed;
            try
            {
                parsed = Json.Parse(Encoding.UTF8.GetString(payload));
            }
            catch (FormatException)
            {
                throw new SignatureVerificationException("malformed_payload", "Body is not JSON.");
            }
            if (!(parsed is Dictionary<string, object?> d) || !(d.TryGetValue("object", out var o) && (o as string) == "event"))
                throw new SignatureVerificationException("malformed_payload", "Body is not an event.");
            return new UCItemObject(d);
        }

        public static UCItemObject ConstructEvent(string payload, string? header, string secret, int tolerance = DefaultTolerance, long? now = null) =>
            ConstructEvent(Encoding.UTF8.GetBytes(payload), header, secret, tolerance, now);
    }
}
