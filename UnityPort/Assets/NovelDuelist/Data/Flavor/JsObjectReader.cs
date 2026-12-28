using System;
using System.Collections.Generic;
using System.Globalization;
using System.Linq;
using System.Text;
using Newtonsoft.Json.Linq;

namespace NovelDuelist.Data
{
    /// <summary>
    /// 자바스크립트로 적은 객체 하나를 읽는다. 프로그램을 돌리지 않으므로 글, 숫자, 참·거짓, 목록, 객체와 글을 잇는 +만 안다.
    /// 함수는 건너뛰고, 그 밖의 식은 읽지 못했다고 알린다. 조용히 넘기면 거름 목록의 일부가 빠진 팩을 쓰게 된다.
    /// </summary>
    internal sealed class JsObjectReader
    {
        private const string Quotes = "'\"`";

        private readonly string _text;
        private int _at;

        private JsObjectReader(string text, int start)
        {
            _text = text;
            _at = start;
        }

        /// <exception cref="FormatException">읽을 수 없는 글이다.</exception>
        public static JObject Read(string text, int start)
        {
            var reader = new JsObjectReader(text, start);
            reader.SkipBlank();
            if (reader.Peek != '{') throw reader.Error("팩의 내용은 { 로 시작해야 합니다");
            return reader.ReadObject();
        }

        /// <summary>글이나 주석 안에 있는 것은 세지 않고 낱말을 찾는다. 없으면 -1이다.</summary>
        public static int FindWord(string text, string word)
        {
            var reader = new JsObjectReader(text, 0);
            while (true)
            {
                reader.SkipBlank();
                if (reader.AtEnd) return -1;
                if (Quotes.IndexOf(reader.Peek) >= 0) reader.ReadString();
                else if (!IsNameChar(reader.Peek)) reader._at++;
                else
                {
                    int start = reader._at;
                    if (reader.ReadName() == word) return start;
                }
            }
        }

        private bool AtEnd => _at >= _text.Length;
        private char Peek => AtEnd ? '\0' : _text[_at];

        private JObject ReadObject()
        {
            var result = new JObject();
            Expect('{');
            while (!TryTake('}'))
            {
                string key = Quotes.IndexOf(Peek) >= 0 ? ReadString() : ReadName();
                if (key.Length == 0) throw Error("칸의 이름을 읽을 수 없습니다");
                SkipBlank();
                if (Peek == '(') SkipCode(); // filterPrompt(prompt) { … } 같은 함수
                else
                {
                    Expect(':');
                    var value = ReadValue();
                    if (value != null) result[key] = value;
                }
                if (!TryTake(',') && Peek != '}') throw Error($"{key} 칸 뒤에 쉼표가 없습니다");
            }
            return result;
        }

        private JArray ReadArray()
        {
            var result = new JArray();
            Expect('[');
            while (!TryTake(']'))
            {
                result.Add(ReadValue() ?? throw Error("목록 안에는 함수를 적을 수 없습니다"));
                if (!TryTake(',') && Peek != ']') throw Error("목록에 쉼표가 없습니다");
            }
            return result;
        }

        /// <returns>함수면 null이다.</returns>
        private JToken ReadValue()
        {
            SkipBlank();
            if (Peek == '{') return ReadObject();
            if (Peek == '[') return ReadArray();
            if (Quotes.IndexOf(Peek) >= 0) return ReadText();
            if (IsFunction())
            {
                SkipCode();
                return null;
            }
            int start = _at;
            if (Peek == '-' || Peek == '+') _at++;
            while (!AtEnd && (IsNameChar(Peek) || Peek == '.')) _at++;
            string word = _text.Substring(start, _at - start);
            SkipBlank();
            if (",}]".IndexOf(Peek) >= 0)
            {
                if (word == "true" || word == "false") return word == "true";
                if (word == "null" || word == "undefined") return JValue.CreateNull();
                if (long.TryParse(word, NumberStyles.AllowLeadingSign, CultureInfo.InvariantCulture, out long whole)) return whole;
                if (double.TryParse(word, NumberStyles.Float, CultureInfo.InvariantCulture, out double number)) return number;
            }
            _at = start;
            throw Error("계산하는 식은 읽을 수 없습니다. 값을 그대로 적어 주세요");
        }

        private JToken ReadText()
        {
            var text = new StringBuilder(ReadString());
            while (TryTake('+'))
            {
                SkipBlank();
                if (Quotes.IndexOf(Peek) < 0) throw Error("글에는 글만 이어 붙일 수 있습니다");
                text.Append(ReadString());
            }
            return text.ToString();
        }

        private string ReadString()
        {
            char quote = _text[_at++];
            var result = new StringBuilder();
            while (true)
            {
                if (AtEnd || (quote != '`' && Peek == '\n')) throw Error("닫히지 않은 따옴표가 있습니다");
                char c = _text[_at++];
                if (c == quote) return result.ToString();
                if (quote == '`' && c == '$' && Peek == '{') throw Error("글 안의 ${ }는 읽을 수 없습니다");
                if (c != '\\') result.Append(c);
                else ReadEscape(result);
            }
        }

        private void ReadEscape(StringBuilder result)
        {
            if (AtEnd) throw Error("닫히지 않은 따옴표가 있습니다");
            char c = _text[_at++];
            switch (c)
            {
                case 'n': result.Append('\n'); break;
                case 't': result.Append('\t'); break;
                case 'r': result.Append('\r'); break;
                case '\r': TryTakeNewLine(); break; // 줄 끝의 \는 다음 줄로 잇는다는 뜻이다.
                case '\n': break;
                case 'x': result.Append((char)ReadHex(2)); break;
                case 'u' when Peek == '{':
                    int end = _text.IndexOf('}', _at);
                    if (end < 0) throw Error("\\u 표기를 읽을 수 없습니다");
                    _at++;
                    int code = ReadHex(end - _at);
                    if (code > 0x10FFFF || (code >= 0xD800 && code <= 0xDFFF)) throw Error("\\u 표기를 읽을 수 없습니다");
                    result.Append(char.ConvertFromUtf32(code));
                    _at++;
                    break;
                case 'u': result.Append((char)ReadHex(4)); break;
                default: result.Append(c); break;
            }
        }

        private void TryTakeNewLine()
        {
            if (Peek == '\n') _at++;
        }

        private int ReadHex(int length)
        {
            if (length <= 0 || length > 6 || _at + length > _text.Length
                || !int.TryParse(_text.Substring(_at, length), NumberStyles.AllowHexSpecifier, CultureInfo.InvariantCulture, out int code))
                throw Error("글자 번호를 읽을 수 없습니다");
            _at += length;
            return code;
        }

        // ── 함수 건너뛰기 ────────────────────────────────────────

        private bool IsFunction()
        {
            int start = _at;
            try
            {
                string word = ReadName();
                if (word == "async")
                {
                    SkipBlank();
                    word = ReadName();
                }
                if (word == "function") return true;
                SkipBlank();
                if (word.Length == 0)
                {
                    if (Peek != '(') return false;
                    SkipBrackets();
                    SkipBlank();
                }
                return string.CompareOrdinal(_text, _at, "=>", 0, 2) == 0;
            }
            finally
            {
                _at = start;
            }
        }

        /// <summary>이 칸의 끝(쉼표나 닫는 괄호)까지 넘어간다.</summary>
        private void SkipCode()
        {
            char last = '(';
            while (true)
            {
                SkipBlank();
                if (AtEnd) throw Error("닫히지 않은 괄호가 있습니다");
                if (",}]".IndexOf(Peek) >= 0) return;
                last = SkipCodePiece(last);
            }
        }

        private void SkipBrackets()
        {
            var open = new Stack<char>();
            char last = '(';
            do
            {
                SkipBlank();
                if (AtEnd) throw Error("닫히지 않은 괄호가 있습니다");
                char c = Peek;
                if ("([{".IndexOf(c) >= 0) open.Push(c == '(' ? ')' : c == '[' ? ']' : '}');
                else if (")]}".IndexOf(c) >= 0 && open.Pop() != c) throw Error("괄호의 짝이 맞지 않습니다");
                if (")]}([{".IndexOf(c) >= 0)
                {
                    _at++;
                    last = c;
                }
                else last = SkipCodePiece(last);
            } while (open.Count > 0);
        }

        /// <param name="last">바로 앞의 글자. 빗금이 나누기인지 정규식인지 가른다.</param>
        /// <returns>넘어간 조각의 마지막 글자</returns>
        private char SkipCodePiece(char last)
        {
            char c = Peek;
            if (c == '`') SkipTemplate();
            else if (Quotes.IndexOf(c) >= 0) ReadString();
            else if ("([{".IndexOf(c) >= 0) SkipBrackets();
            else if (c == '/' && !IsNameChar(last) && ")]'\"`".IndexOf(last) < 0) SkipRegex();
            else if (IsNameChar(c))
            {
                // return /글/ 처럼 낱말 뒤에 정규식이 오는 자리도 있다.
                if (new[] { "return", "typeof", "case" }.Contains(ReadName())) return '(';
            }
            else _at++;
            return _text[_at - 1];
        }

        private void SkipTemplate()
        {
            _at++;
            while (Peek != '`')
            {
                if (AtEnd) throw Error("닫히지 않은 따옴표가 있습니다");
                if (Peek == '\\') _at += 2;
                else if (Peek == '$' && _at + 1 < _text.Length && _text[_at + 1] == '{')
                {
                    _at++;
                    SkipBrackets();
                }
                else _at++;
            }
            _at++;
        }

        private void SkipRegex()
        {
            bool inClass = false;
            for (_at++; Peek != '/' || inClass; _at++)
            {
                if (AtEnd || Peek == '\n') throw Error("닫히지 않은 정규식이 있습니다");
                if (Peek == '\\') _at++;
                else if (Peek == '[') inClass = true;
                else if (Peek == ']') inClass = false;
            }
            _at++;
        }

        // ── 글자 ─────────────────────────────────────────────────

        private static bool IsNameChar(char c) => char.IsLetterOrDigit(c) || c == '_' || c == '$';

        private string ReadName()
        {
            int start = _at;
            while (!AtEnd && IsNameChar(Peek)) _at++;
            return _text.Substring(start, _at - start);
        }

        private void Expect(char c)
        {
            if (!TryTake(c)) throw Error($"{c} 가 있어야 합니다");
        }

        private bool TryTake(char c)
        {
            SkipBlank();
            if (Peek != c || AtEnd) return false;
            _at++;
            SkipBlank();
            return true;
        }

        private void SkipBlank()
        {
            while (!AtEnd)
            {
                if (char.IsWhiteSpace(Peek) || Peek == '\uFEFF') _at++;
                else if (string.CompareOrdinal(_text, _at, "//", 0, 2) == 0)
                {
                    int end = _text.IndexOf('\n', _at);
                    _at = end < 0 ? _text.Length : end;
                }
                else if (string.CompareOrdinal(_text, _at, "/*", 0, 2) == 0)
                {
                    int end = _text.IndexOf("*/", _at + 2, StringComparison.Ordinal);
                    if (end < 0) throw Error("닫히지 않은 주석이 있습니다");
                    _at = end + 2;
                }
                else return;
            }
        }

        /// <summary>팩의 내용은 적지 않고 줄 번호만 알린다.</summary>
        private FormatException Error(string message) =>
            new FormatException($"팩의 {_text.Take(Math.Min(_at, _text.Length)).Count(c => c == '\n') + 1}번째 줄: {message}.");
    }
}
