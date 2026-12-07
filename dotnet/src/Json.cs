using System;
using System.Collections;
using System.Collections.Generic;
using System.Globalization;
using System.Numerics;
using System.Reflection;
using System.Text;

namespace Ucitem
{
    /// <summary>
    /// A small, strict JSON reader and writer (the SDK has no dependencies). Objects become
    /// <c>Dictionary&lt;string, object?&gt;</c>, arrays <c>List&lt;object?&gt;</c>, whole numbers
    /// <c>long</c> (or <c>BigInteger</c>), other numbers <c>decimal</c>.
    /// </summary>
    public static class Json
    {
        /// <summary>Parses JSON text; throws <see cref="FormatException"/> on anything that is not JSON.</summary>
        public static object? Parse(string text)
        {
            var p = new Reader(text);
            p.Ws();
            var v = p.Value(0);
            p.Ws();
            if (p.I != text.Length) throw p.Fail("trailing data");
            return v;
        }

        private sealed class Reader
        {
            private readonly string _s;
            internal int I;

            internal Reader(string s) { _s = s; }

            internal FormatException Fail(string what) => new FormatException("invalid JSON at " + I + ": " + what);

            internal void Ws()
            {
                while (I < _s.Length && (_s[I] == ' ' || _s[I] == '\n' || _s[I] == '\r' || _s[I] == '\t')) I++;
            }

            private bool Peek(char c) => I < _s.Length && _s[I] == c;

            private void Expect(char c)
            {
                if (!Peek(c)) throw Fail("expected '" + c + "'");
                I++;
            }

            private void Word(string w)
            {
                if (string.CompareOrdinal(_s, I, w, 0, w.Length) != 0) throw Fail("expected " + w);
                I += w.Length;
            }

            internal object? Value(int depth)
            {
                if (depth > 512) throw Fail("too deep");
                if (I >= _s.Length) throw Fail("unexpected end");
                switch (_s[I])
                {
                    case '{':
                    {
                        I++;
                        var m = new Dictionary<string, object?>();
                        Ws();
                        if (Peek('}')) { I++; return m; }
                        while (true)
                        {
                            Ws();
                            if (!Peek('"')) throw Fail("expected a key");
                            var k = Str();
                            Ws();
                            Expect(':');
                            Ws();
                            m[k] = Value(depth + 1);
                            Ws();
                            if (Peek(',')) { I++; continue; }
                            Expect('}');
                            return m;
                        }
                    }
                    case '[':
                    {
                        I++;
                        var a = new List<object?>();
                        Ws();
                        if (Peek(']')) { I++; return a; }
                        while (true)
                        {
                            Ws();
                            a.Add(Value(depth + 1));
                            Ws();
                            if (Peek(',')) { I++; continue; }
                            Expect(']');
                            return a;
                        }
                    }
                    case '"': return Str();
                    case 't': Word("true"); return true;
                    case 'f': Word("false"); return false;
                    case 'n': Word("null"); return null;
                    default: return Number();
                }
            }

            private string Str()
            {
                Expect('"');
                var b = new StringBuilder();
                while (true)
                {
                    if (I >= _s.Length) throw Fail("unterminated string");
                    var c = _s[I++];
                    if (c == '"') return b.ToString();
                    if (c < 0x20) throw Fail("control character in string");
                    if (c != '\\') { b.Append(c); continue; }
                    if (I >= _s.Length) throw Fail("bad escape");
                    var e = _s[I++];
                    switch (e)
                    {
                        case '"': b.Append('"'); break;
                        case '\\': b.Append('\\'); break;
                        case '/': b.Append('/'); break;
                        case 'b': b.Append('\b'); break;
                        case 'f': b.Append('\f'); break;
                        case 'n': b.Append('\n'); break;
                        case 'r': b.Append('\r'); break;
                        case 't': b.Append('\t'); break;
                        case 'u':
                            if (I + 4 > _s.Length || !int.TryParse(_s.Substring(I, 4), NumberStyles.AllowHexSpecifier, CultureInfo.InvariantCulture, out var code))
                                throw Fail("bad \\u escape");
                            b.Append((char)code);
                            I += 4;
                            break;
                        default: throw Fail("bad escape");
                    }
                }
            }

            private object Number()
            {
                var start = I;
                if (Peek('-')) I++;
                while (I < _s.Length && "0123456789.eE+-".IndexOf(_s[I]) >= 0) I++;
                var n = _s.Substring(start, I - start);
                if (n.Length == 0 || n == "-") throw Fail("unexpected character");
                if (n.IndexOfAny(new[] { '.', 'e', 'E' }) < 0)
                {
                    if (long.TryParse(n, NumberStyles.AllowLeadingSign, CultureInfo.InvariantCulture, out var l)) return l;
                    if (BigInteger.TryParse(n, NumberStyles.AllowLeadingSign, CultureInfo.InvariantCulture, out var big)) return big;
                    throw Fail("bad number");
                }
                if (decimal.TryParse(n, NumberStyles.Float, CultureInfo.InvariantCulture, out var d)) return d;
                if (double.TryParse(n, NumberStyles.Float, CultureInfo.InvariantCulture, out var f) && !double.IsInfinity(f)) return f;
                throw Fail("bad number");
            }
        }

        /// <summary>
        /// Writes a value as JSON: dictionaries, lists and arrays, numbers, strings, booleans, null,
        /// <see cref="UCItemObject"/>, and anonymous or plain objects (their public properties).
        /// </summary>
        public static string Stringify(object? v)
        {
            var b = new StringBuilder();
            Write(b, v, 0);
            return b.ToString();
        }

        private static void Write(StringBuilder b, object? v, int depth)
        {
            if (depth > 512) throw new ArgumentException("value is nested too deeply");
            switch (v)
            {
                case null: b.Append("null"); return;
                case string s: Quote(b, s); return;
                case bool x: b.Append(x ? "true" : "false"); return;
                case double d:
                    if (double.IsNaN(d) || double.IsInfinity(d)) throw new ArgumentException("JSON numbers must be finite");
                    b.Append(d.ToString("R", CultureInfo.InvariantCulture)); return;
                case float f:
                    if (float.IsNaN(f) || float.IsInfinity(f)) throw new ArgumentException("JSON numbers must be finite");
                    b.Append(f.ToString("R", CultureInfo.InvariantCulture)); return;
                case decimal m: b.Append(m.ToString(CultureInfo.InvariantCulture)); return;
                case sbyte _: case byte _: case short _: case ushort _: case int _: case uint _: case long _: case ulong _: case BigInteger _:
                    b.Append(Convert.ToString(v, CultureInfo.InvariantCulture)); return;
                case Enum e: Quote(b, e.ToString()); return;
                case UCItemObject o: Write(b, o.ToDictionary(), depth + 1); return;
                case IDictionary dict:
                {
                    b.Append('{');
                    var first = true;
                    foreach (DictionaryEntry kv in dict)
                    {
                        if (!first) b.Append(',');
                        first = false;
                        Quote(b, Convert.ToString(kv.Key, CultureInfo.InvariantCulture) ?? "");
                        b.Append(':');
                        Write(b, kv.Value, depth + 1);
                    }
                    b.Append('}');
                    return;
                }
                case IEnumerable seq:
                {
                    b.Append('[');
                    var first = true;
                    foreach (var o in seq)
                    {
                        if (!first) b.Append(',');
                        first = false;
                        Write(b, o, depth + 1);
                    }
                    b.Append(']');
                    return;
                }
                default:
                    Write(b, ToDictionary(v), depth + 1);
                    return;
            }
        }

        /// <summary>Request parameters as a dictionary: a dictionary as is, or an object's public properties.</summary>
        internal static Dictionary<string, object?> ToDictionary(object? v)
        {
            var d = new Dictionary<string, object?>();
            switch (v)
            {
                case null: return d;
                case IDictionary dict:
                    foreach (DictionaryEntry kv in dict) d[Convert.ToString(kv.Key, CultureInfo.InvariantCulture) ?? ""] = kv.Value;
                    return d;
                case string _: case IEnumerable _:
                    throw new ArgumentException("parameters must be an object or a dictionary");
            }
            var t = v.GetType();
            if (t.IsPrimitive) throw new ArgumentException("parameters must be an object or a dictionary");
            foreach (var p in t.GetProperties(BindingFlags.Public | BindingFlags.Instance))
            {
                if (p.GetIndexParameters().Length == 0) d[p.Name] = p.GetValue(v);
            }
            return d;
        }

        private static void Quote(StringBuilder b, string s)
        {
            b.Append('"');
            foreach (var c in s)
            {
                switch (c)
                {
                    case '"': b.Append("\\\""); break;
                    case '\\': b.Append("\\\\"); break;
                    case '\n': b.Append("\\n"); break;
                    case '\r': b.Append("\\r"); break;
                    case '\t': b.Append("\\t"); break;
                    default:
                        if (c < 0x20) b.Append("\\u").Append(((int)c).ToString("x4", CultureInfo.InvariantCulture));
                        else b.Append(c);
                        break;
                }
            }
            b.Append('"');
        }
    }
}
