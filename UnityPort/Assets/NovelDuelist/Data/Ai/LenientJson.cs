using System;
using System.Collections.Generic;
using System.Globalization;
using System.Linq;
using System.Reflection;
using System.Text;
using System.Text.RegularExpressions;
using Newtonsoft.Json;
using Newtonsoft.Json.Linq;

namespace NovelDuelist.Data
{
    /// <summary>
    /// AI가 쓴 JSON을 읽는다 (원본 ai-service.js의 repairAndParseJson).
    /// 앞뒤에 말이 붙거나, 도중에 끊기거나, 수치가 글자로 와도 건질 수 있는 만큼 건진다.
    /// </summary>
    internal static class LenientJson
    {
        /// <param name="looksWhole">찾는 것이 온전히 적힌 객체인가. 비워 두면 카드를 찾는다.</param>
        /// <returns>객체를 찾지 못하면 null.</returns>
        public static JObject Find(string text, Func<JObject, bool> looksWhole = null)
        {
            text = Regex.Replace(text ?? "", @"<(think|thought)>.*?(</\1>|$)", "", RegexOptions.Singleline | RegexOptions.IgnoreCase);
            var found = Objects(text).Select(TryParse).Where(o => o != null).ToList();
            // 끊긴 답에서는 안쪽 조각만 온전하다. 찾는 것처럼 보이는 것이 없으면 끊긴 바깥 객체를 닫아서 읽는다.
            return found.FirstOrDefault(looksWhole ?? LooksLikeCard)
                ?? CloseTruncated(text)
                ?? found.LastOrDefault();
        }

        private static bool LooksLikeCard(JObject o) => o["name"] != null && (o["skill"] != null || o["attack"] != null);

        /// <summary>글 속에서 짝이 맞는 가장 바깥 객체들.</summary>
        private static IEnumerable<string> Objects(string text)
        {
            int start = -1;
            int depth = 0;
            foreach (var (index, c) in Structure(text))
            {
                if (c == '{' && depth++ == 0) start = index;
                if (c != '}' || depth == 0 || --depth > 0) continue;
                yield return text.Substring(start, index - start + 1);
            }
        }

        private static JObject CloseTruncated(string text)
        {
            int start = text.IndexOf('{');
            if (start < 0) return null;
            string rest = text.Substring(start);
            // 마지막 칸이 반쯤 적혔으면 그 칸을 버리고 다시 닫아 본다.
            for (int tries = 0; tries < 8 && rest.Length > 1; tries++)
            {
                var parsed = TryParse(Close(rest));
                if (parsed != null) return parsed;
                int comma = rest.LastIndexOf(',');
                if (comma < 0) return null;
                rest = rest.Substring(0, comma);
            }
            return null;
        }

        private static string Close(string text)
        {
            var open = new Stack<char>();
            foreach (var (_, c) in Structure(text))
            {
                if (c == '{' || c == '[') open.Push(c == '{' ? '}' : ']');
                else if ((c == '}' || c == ']') && open.Count > 0) open.Pop();
            }
            var closed = new StringBuilder(text.TrimEnd(' ', '\n', '\r', '\t', '\\', ','));
            if (EndsInsideString(text)) closed.Append('"');
            foreach (char c in open) closed.Append(c);
            return closed.ToString();
        }

        /// <summary>문자열 밖에 있는 글자만 돌려준다.</summary>
        private static IEnumerable<(int Index, char Char)> Structure(string text)
        {
            bool quoted = false;
            for (int i = 0; i < text.Length; i++)
            {
                if (quoted && text[i] == '\\') i++;
                else if (text[i] == '"') quoted = !quoted;
                else if (!quoted) yield return (i, text[i]);
            }
        }

        private static bool EndsInsideString(string text)
        {
            bool quoted = false;
            for (int i = 0; i < text.Length; i++)
            {
                if (quoted && text[i] == '\\') i++;
                else if (text[i] == '"') quoted = !quoted;
            }
            return quoted;
        }

        private static JObject TryParse(string json)
        {
            try
            {
                return JObject.Parse(json);
            }
            catch (JsonException)
            {
                return null;
            }
        }

        // ── 값 읽기 ──────────────────────────────────────────────

        /// <summary>같은 이름의 필드를 채운다. 읽을 수 없는 값은 건너뛰고 원래 값을 둔다.</summary>
        public static T Fill<T>(T target, JObject source)
        {
            foreach (var field in target.GetType().GetFields(BindingFlags.Public | BindingFlags.Instance))
            {
                if (field.IsInitOnly) continue;
                var token = source.GetValue(field.Name, StringComparison.OrdinalIgnoreCase);
                if (token == null || token.Type == JTokenType.Null) continue;
                object value = Read(token, field.FieldType);
                if (value != null) field.SetValue(target, value);
            }
            return target;
        }

        private static object Read(JToken token, Type type)
        {
            type = Nullable.GetUnderlyingType(type) ?? type;
            if (type == typeof(string)) return token is JValue ? Convert.ToString(((JValue)token).Value, CultureInfo.InvariantCulture) : null;
            if (type == typeof(int)) return Number(token) is double whole ? (object)(int)Math.Max(-999, Math.Min(999, whole)) : null;
            if (type == typeof(double)) return Number(token);
            if (type == typeof(bool)) return Number(token) is double number ? number > 0 : token.ToString().Trim().ToLowerInvariant() == "true";
            if (type.IsGenericType && type.GetGenericTypeDefinition() == typeof(List<>)) return ReadList(token, type);
            return token is JObject inner && type.IsClass ? Fill(Activator.CreateInstance(type), inner) : null;
        }

        private static object ReadList(JToken token, Type type)
        {
            var list = (System.Collections.IList)Activator.CreateInstance(type);
            var items = token is JArray array ? array : new JArray(token);
            foreach (var item in items)
            {
                object value = Read(item, type.GetGenericArguments()[0]);
                if (value != null) list.Add(value);
            }
            return list;
        }

        /// <summary>"12"나 "12 피해"처럼 앞에 숫자가 있으면 읽는다. "2~3"은 앞의 것이다.</summary>
        private static double? Number(JToken token)
        {
            if (token.Type == JTokenType.Integer || token.Type == JTokenType.Float) return token.Value<double>();
            var match = Regex.Match(token.Type == JTokenType.String ? token.ToString() : "", @"^\s*[+-]?\d+(\.\d+)?");
            return match.Success ? double.Parse(match.Value, CultureInfo.InvariantCulture) : (double?)null;
        }
    }
}
