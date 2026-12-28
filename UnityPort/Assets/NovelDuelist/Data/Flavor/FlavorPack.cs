using System.Collections.Generic;
using System.Linq;
using System.Text.RegularExpressions;
using NovelDuelist.Core;

namespace NovelDuelist.Data
{
    /// <summary>
    /// 웹의 로컬 플레이버 팩 (원본 local-flavor.js). 팩 파일에서 바로 읽거나(FlavorSource) 웹 카드와 함께 가져온다.
    /// 글은 화면에 적기 직전에만 바꾼다. 상태이상 규칙은 StatusCatalog에 넣어 쓰고, 연성에 쓰는 것은 주문에 딸려 간다.
    /// </summary>
    public sealed class FlavorPack
    {
        /// <summary>속성, 카드 종류, 등급의 새 이름. 보스는 대사까지 바꾼다.</summary>
        public sealed class Names
        {
            public string Name;
            public string DialogueOnStart;
            public string DialogueLowHp;
        }

        /// <summary>아무것도 바꾸지 않는 팩</summary>
        public static readonly FlavorPack None = new FlavorPack();

        public string Label = "";

        /// <summary>팩 파일의 위치. 게임을 켤 때마다 여기서 새로 읽는다. 웹에서 카드와 함께 가져온 팩은 null이다.</summary>
        public string Source;

        /// <summary>플레이어가 꺼 두었다. 저장할 때 거짓은 적지 않으므로 뜻을 이쪽으로 둔다.</summary>
        public bool Disabled;

        /// <summary>상태이상 종류마다의 새 이름</summary>
        public Dictionary<string, string> StatusNames = new Dictionary<string, string>();

        /// <summary>[원래 낱말, 새 낱말]</summary>
        public List<string[]> Terms = new List<string[]>();
        public List<string[]> UiTerms = new List<string[]>();
        public Dictionary<string, Names> Elements = new Dictionary<string, Names>();
        public Dictionary<string, Names> CardTypes = new Dictionary<string, Names>();
        public Dictionary<string, Names> Rarities = new Dictionary<string, Names>();
        public Dictionary<string, Names> Bosses = new Dictionary<string, Names>();

        /// <summary>적힌 그대로의 규칙과 연성 설정. 꺼 둔 팩의 것까지 나오므로 쓸 때는 ActiveRules와 ActiveForge를 읽는다.</summary>
        public StatusRules Rules;
        public ForgeFlavor Forge;

        private Dictionary<string, string> _words;
        private Regex _pattern;

        /// <summary>꺼 두었거나 규칙을 바꾸지 않는 팩이면 null이다.</summary>
        public StatusRules ActiveRules => Disabled ? null : Rules;

        public ForgeFlavor ActiveForge
        {
            get
            {
                if (Disabled || Forge == null) return ForgeFlavor.None;
                Forge.StatusNames = StatusNames;
                return Forge;
            }
        }

        // ── 낱말 바꾸기 ──────────────────────────────────────────

        /// <summary>
        /// 문장의 낱말을 바꾼다. [대괄호] 안은 카드와 카드군의 이름이라 그대로 둔다.
        /// 한 번에 훑으므로 바꾼 낱말이 다른 규칙에 또 걸리지 않는다.
        /// </summary>
        public string Text(string text)
        {
            if (Disabled || string.IsNullOrEmpty(text)) return text;
            if (_words == null) Prepare();
            return _words.Count == 0 ? text : _pattern.Replace(text, Swap);
        }

        private string Swap(Match match)
        {
            if (!match.Groups["word"].Success) return match.Value;
            string word = _words[match.Groups["word"].Value];
            string particle = match.Groups["particle"].Value;
            if (particle.Length == 0 || word.Length == 0) return word + particle;
            // 조사는 바꾼 낱말의 마지막 글자만 보고 고친다. 문장 전체를 고치면 손대지 않은 이름까지 바뀐다.
            return word.Substring(0, word.Length - 1) + KoreanGrammar.FixParticles(word[word.Length - 1] + particle);
        }

        private void Prepare()
        {
            _words = new Dictionary<string, string>();
            foreach (var pair in StatusNames ?? new Dictionary<string, string>())
                AddWord(StatusCatalog.Get(pair.Key)?.Name, pair.Value);
            // 속성 이름은 "물", "불"처럼 짧아 다른 낱말에도 들어 있다. "물 속성"일 때만 바꾼다.
            foreach (var pair in Elements ?? new Dictionary<string, Names>())
                if (pair.Value?.Name != null) AddWord($"{Core.Elements.NameOf(pair.Key)} 속성", $"{pair.Value.Name} 속성");
            foreach (var term in (Terms ?? new List<string[]>()).Concat(UiTerms ?? new List<string[]>()))
                if (term?.Length == 2) AddWord(term[0], term[1]);

            // 긴 낱말을 먼저 찾아야 "방어막 관통"이 "방어막"으로 잘리지 않는다.
            string words = string.Join("|", _words.Keys.OrderByDescending(w => w.Length).Select(Regex.Escape));
            _pattern = new Regex($@"\[[^\]\n]*\]|(?<word>{words})(?<particle>(?:으로|[을를이가은는과와로])(?=[\s.,)]|$))?");
        }

        private void AddWord(string from, string to)
        {
            if (!string.IsNullOrEmpty(from) && to != null && !_words.ContainsKey(from)) _words.Add(from, to);
        }

        // ── 이름표 ───────────────────────────────────────────────

        public string ElementName(string element) => NameIn(Elements, element) ?? Core.Elements.NameOf(element);

        public string CardTypeName(string type, string original) => NameIn(CardTypes, type) ?? original;

        public string RarityName(string rarity, string original) => NameIn(Rarities, rarity) ?? original;

        private string NameIn(Dictionary<string, Names> table, string key) => Disabled ? null : Find(table, key)?.Name;

        private static Names Find(Dictionary<string, Names> table, string key) =>
            table != null && key != null && table.TryGetValue(key, out var names) ? names : null;

        /// <summary>보스의 이름과 대사를 바꾼다. 라이브러리를 새로 읽은 직후에 한 번만 부른다.</summary>
        public void Rename(IEnumerable<BossDefinition> bosses)
        {
            if (Disabled) return;
            foreach (var boss in bosses)
            {
                var names = Find(Bosses, boss.Id);
                boss.Name = names?.Name ?? boss.Name;
                boss.DialogueOnStart = names?.DialogueOnStart ?? boss.DialogueOnStart;
                boss.DialogueLowHp = names?.DialogueLowHp ?? boss.DialogueLowHp;
            }
        }
    }
}
