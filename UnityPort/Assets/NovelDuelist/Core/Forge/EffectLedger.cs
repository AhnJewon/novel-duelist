using System;
using System.Collections.Generic;
using System.Globalization;
using System.Linq;

namespace NovelDuelist.Core
{
    /// <summary>AI가 쓰고 싶어 했지만 게임에 없는 효과. 카드에는 넣지 않는다.</summary>
    public sealed class EffectIdea
    {
        /// <summary>skill에 모르는 칸을 적었다.</summary>
        public const string UnknownField = "unknownField";

        /// <summary>제안하는 칸에 적었다.</summary>
        public const string Proposed = "proposed";

        public string Name;

        /// <summary>무엇을 하는 효과인지 AI가 적은 글.</summary>
        public string Note = "";

        /// <summary>모르는 칸에 적혀 있던 값.</summary>
        public string Value = "";
        public string Source = Proposed;
    }

    /// <summary>
    /// 미구현 효과 장부 (원본 effect-requests.js). 많이 요청된 효과가 다음에 만들 후보다.
    /// 필드 이름과 모양이 웹의 _verify/effect-requests.json과 같아서 두 파일을 합칠 수 있다.
    /// </summary>
    public sealed class EffectLedger
    {
        public sealed class Sample
        {
            public string Card;
            public string Note;
            public string Value;
        }

        public sealed class Entry
        {
            public string Key;
            public string Label;
            public int Count;
            public string FirstSeen;
            public string LastSeen;
            public List<Sample> Samples = new List<Sample>();
            public List<string> Sources = new List<string>();
        }

        public const int MaxEntries = 200;
        private const int MaxSamples = 3;

        private readonly Dictionary<string, Entry> _entries;

        public EffectLedger(IDictionary<string, Entry> saved = null) =>
            _entries = (saved ?? new Dictionary<string, Entry>()).Where(e => e.Value != null).ToDictionary(e => e.Key, e => e.Value);

        /// <summary>많이 요청된 것이 앞이다.</summary>
        public IReadOnlyList<Entry> Entries => _entries.Values.OrderByDescending(e => e.Count).ThenByDescending(e => e.LastSeen, StringComparer.Ordinal).ToList();

        public IReadOnlyDictionary<string, Entry> ToSave() => _entries;

        public void Record(EffectIdea idea, string cardName, DateTime now)
        {
            string key = KeyOf(idea.Name);
            if (key.Length == 0) return;
            string time = now.ToUniversalTime().ToString("yyyy-MM-dd'T'HH:mm:ss.fff'Z'", CultureInfo.InvariantCulture);
            if (!_entries.TryGetValue(key, out var entry))
            {
                // 한 번 나온 것이 오래된 순서로 밀려난다. 새로 온 것을 버리면 장부가 찬 뒤로는 아무것도 적히지 않는다.
                if (_entries.Count >= MaxEntries)
                    _entries.Remove(_entries.OrderBy(e => e.Value.Count).ThenBy(e => e.Value.LastSeen, StringComparer.Ordinal).First().Key);
                _entries[key] = entry = new Entry { Key = key, Label = Shorten(idea.Name.Trim(), 60), FirstSeen = time };
            }
            entry.Count++;
            entry.LastSeen = time;
            if (!entry.Sources.Contains(idea.Source)) entry.Sources.Add(idea.Source);
            if (entry.Samples.Count < MaxSamples)
                entry.Samples.Add(new Sample { Card = Shorten(cardName, 40), Note = Shorten(idea.Note, 160), Value = Shorten(idea.Value, 120) });
        }

        /// <summary>만들었거나 만들지 않기로 한 것을 지운다.</summary>
        public bool Remove(string key) => _entries.Remove(key);

        public void Clear() => _entries.Clear();

        /// <summary>띄어쓰기나 대소문자만 다른 요청을 한 줄로 모은다.</summary>
        private static string KeyOf(string name) => Cut(string.Concat((name ?? "").Where(c => !char.IsWhiteSpace(c))).ToLowerInvariant(), 60);

        /// <summary>사람이 읽는 글은 잘린 것이 보이게 줄임표로 끝낸다.</summary>
        private static string Shorten(string text, int length) => text != null && text.Length > length ? Cut(text, length - 1) + "…" : text ?? "";

        private static string Cut(string text, int length) => text == null ? "" : text.Length <= length ? text : text.Substring(0, length);
    }
}
