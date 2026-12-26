using System;
using System.Collections.Generic;
using System.Linq;
using System.Text.RegularExpressions;

namespace NovelDuelist.Core
{
    /// <summary>
    /// 카드 이름 규칙과 교정 (원본 card-naming.js, archetype-service.js의 enforceKeywordInName).
    /// 이름에 카드군 키워드를 끼워 넣지 않는다. 소속은 ThemeId가 정한다.
    /// </summary>
    public static class CardNaming
    {
        public const int MaxLength = 16;

        public sealed class TypeNaming
        {
            /// <summary>이 종류임을 알려 주는 끝 낱말.</summary>
            internal string[] Heads;

            /// <summary>다른 종류로 읽히는 끝 낱말.</summary>
            internal string[] Foreign;
            public string Guide;
            public (string Shape, string Example)[] Samples;
        }

        private const string People = "검사 검성 암살자 마도사 사제 기사 용병 전사 발키리 드래곤 골렘 마녀 군주 마왕";
        private const string Traps = "함정 올가미 매복";

        private static readonly Dictionary<string, TypeNaming> ByType = new Dictionary<string, TypeNaming>
        {
            [CardTypes.Unit] = new TypeNaming
            {
                Heads = Words("검사 검성 암살자 마도사 대마도사 사제 수호사제 기사 성기사 용병 전사 무투가 궁수 대궁수 마왕 군주 여왕 왕 사도 "
                    + "발키리 드래곤 흑염룡 비룡 골렘 슬라임 해골 망령 뱀파이어 엘프 요정 정령 수호자 파수꾼 추적자 사냥꾼 광전사 술사 "
                    + "마녀 무녀 성녀 신관 집행자 처형자 수확자 방랑자 순례자"),
                Foreign = new string[0],
                Guide = "살아 있는 것의 이름. 끝 낱말이 누구인지를 말하게 하라. 직책, 종족, 고유명 무엇이든 좋다.",
                Samples = new[] { ("홑묶음", "무쇠 파수꾼"), ("관형절", "이름을 잃은 검성"), ("서술형", "별을 삼킨 드래곤"), ("고유명", "잿불 사냥개 카엘"), ("소유격", "심연의 암살자 레이븐") },
            },
            [CardTypes.Spell] = new TypeNaming
            {
                Heads = Words("술 주술 마술 비술 격 일격 타격 파 폭발 폭격 강림 의식 주문 선언 각인 봉인술 수확술 연성 해방 개방 "
                    + "스트라이크 버스트 노바 레이 블래스트 웨이브 스톰 리프"),
                Foreign = Words($"{People} 수호자 제단 첨탑 요새 성벽 결계 신전 포탑 {Traps}"),
                Guide = "한순간 일어나는 일의 이름. 끝 낱말이 그 현상을 가리키게 하라. 사람도 건물도 아니다.",
                Samples = new[] { ("홑묶음", "메테오 스트라이크"), ("관형절", "별이 지는 밤"), ("서술형", "숨결 하나로 태우다"), ("수량", "천 개의 칼날"), ("소유격", "칠흑의 영혼 수확술") },
            },
            [CardTypes.Structure] = new TypeNaming
            {
                Heads = Words("제단 첨탑 수정탑 탑 요새 철옹성 성 성벽 결계 신전 사원 분수대 포탑 방벽 관문 문 보루 주둔지 거점 유적 묘소 무덤 "
                    + "심장부 중추 코어 기지 설원 화산 숲 늪 협곡 황야 폐허 성역 낙원 벌판 대지 지대 바다 호수 동굴 터 땅 섬"),
                Foreign = Words($"{People} 뱀파이어 엘프 궁수 술 격 일격 스트라이크 폭발 {Traps}"),
                Guide = "판에 깔리는 장소의 이름. 끝 낱말이 지형이나 구조물을 가리키게 하라. 사람이 아니다.",
                Samples = new[] { ("홑묶음", "잿빛 성벽"), ("관형절", "해가 들지 않는 협곡"), ("서술형", "아무도 없는 신전"), ("고유명", "카르낙 관문"), ("소유격", "심연의 마왕 제단") },
            },
            [CardTypes.Trap] = new TypeNaming
            {
                Heads = Words("함정 올가미 매복 역습 반격 봉인 계략 술책 덫 족쇄 사슬 결계진 역전 차단 무효화 응수 보복 저주"),
                Foreign = Words($"{People} 제단 첨탑 요새 성벽 신전 포탑"),
                Guide = "숨어 있다가 되받아치는 것의 이름. 끝 낱말이 덫이나 되갚음을 가리키게 하라.",
                Samples = new[] { ("홑묶음", "무저갱 족쇄"), ("관형절", "되돌아오는 칼날"), ("서술형", "약속된 보복"), ("수량", "세 번째 응수"), ("소유격", "심연의 그림자 올가미") },
            },
        };

        /// <summary>속성을 가리키는 낱말. 한 글자 낱말은 넣지 않는다. "불멸"이나 "물결"까지 걸린다.</summary>
        private static readonly Dictionary<string, string[]> ElementWords = new Dictionary<string, string[]>
        {
            ["fire"] = Words("화염 작열 홍련 염화 업화 불꽃 화룡 적염"),
            ["water"] = Words("빙결 심해 서리 한파 결빙 수룡 창해"),
            ["lightning"] = Words("뇌명 전격 번개 뇌전 천둥 뇌룡 섬광"),
            ["holy"] = Words("성광 신성 성역 광휘 천상 축복"),
            ["dark"] = Words("암흑 심연 흑야 어둠 암야 흑염 나락"),
            ["nature"] = Words("녹야 자연 수풀 대지 삼림 녹음 야생"),
        };

        public static bool IsCardType(string key) => key != null && ByType.ContainsKey(key);

        public static TypeNaming For(string cardType) => ByType[cardType];

        /// <summary>링크가 가리키는 이름을 카드 이름과 같은 길이로 자른다. 빈 이름은 null이다.</summary>
        public static string Clip(string name)
        {
            name = name?.Trim();
            if (string.IsNullOrEmpty(name)) return null;
            return name.Length > MaxLength ? name.Substring(0, MaxLength) : name;
        }

        /// <summary>AI가 지은 이름을 카드 종류, 카드군, 속성에 맞춘다. 사람이 직접 쓴 이름에는 쓰지 않는다.</summary>
        public static string Polish(string name, string cardType, string element, Archetype archetype, Random random)
        {
            name = StripDecorations(name);
            if (!MatchesType(name, cardType)) name = Retype(name, cardType, random);
            if (archetype != null) name = StripArchetype(name, archetype, cardType, random);
            return RetuneElement(Shorten(name), element);
        }

        internal static bool MatchesType(string name, string cardType)
        {
            if (name.Length == 0) return false;
            if (cardType == CardTypes.Unit)
                return !ByType.Where(t => t.Key != CardTypes.Unit).SelectMany(t => t.Value.Heads).Any(w => EndsWith(name, w));
            var naming = For(cardType);
            return naming.Heads.Any(w => EndsWith(name, w)) || !naming.Foreign.Any(w => EndsWith(name, w));
        }

        /// <summary>끝 낱말을 떼고 이 종류의 낱말로 바꾼다.</summary>
        private static string Retype(string name, string cardType, Random random)
        {
            string stem = name;
            string head = ByType.Where(t => t.Key != cardType).SelectMany(t => t.Value.Heads)
                .OrderByDescending(w => w.Length).FirstOrDefault(w => EndsWith(name, w));
            if (head != null) stem = name.Substring(0, name.Length - head.Length);
            else if (name.Contains(" ")) stem = name.Substring(0, name.LastIndexOf(' '));
            return WithHead(stem, cardType, random);
        }

        private static string WithHead(string stem, string cardType, Random random)
        {
            stem = Regex.Replace(stem, @"[의,\s]+$", "");
            var heads = For(cardType).Heads.Where(w => w.Length >= 2).ToList();
            string head = heads[random.Next(heads.Count)];
            return stem.Length == 0 ? head : $"{stem} {head}";
        }

        /// <summary>카드군 이름이 통째로 앞에 붙은 것만 뗀다. 소속은 카드에 따로 적히므로 군더더기다.</summary>
        private static string StripArchetype(string name, Archetype archetype, string cardType, Random random)
        {
            string full = archetype.Name.Trim();
            if (name == full) return WithHead(Regex.Replace(full, "(기사단|결사|사단|단|군|대|회)$", ""), cardType, random);
            // 어절 중간에서 자르면 조사만 남는다. "천계기둥의 심판"에서 "천계기둥"을 떼면 "의 심판"이 된다.
            if (!name.StartsWith(full + " ", StringComparison.Ordinal)) return name;
            string rest = name.Substring(full.Length).Trim();
            return rest.Length >= 2 ? rest : name;
        }

        /// <summary>긴 이름은 앞 어절부터 버린다. 한국어 이름은 뒤쪽이 정체를 담는다.</summary>
        private static string Shorten(string name)
        {
            if (name.Length <= MaxLength) return name;
            string kept = "";
            foreach (string word in name.Split(new[] { ' ' }, StringSplitOptions.RemoveEmptyEntries).Reverse())
            {
                string longer = kept.Length == 0 ? word : $"{word} {kept}";
                if (longer.Length > MaxLength) break;
                kept = longer;
            }
            return kept.Length > 0 ? kept : name.Substring(name.Length - MaxLength);
        }

        /// <summary>이름이 다른 속성을 말하면 그 낱말만 바꾼다. 이미 제 속성으로 읽히면 손대지 않는다.</summary>
        internal static string RetuneElement(string name, string element)
        {
            var own = ElementWords[element];
            // 목록에 없는 말도 앞 글자가 같으면 제 속성으로 본다. "뇌염"은 번개다.
            if (own.Any(w => name.Contains(w) || name.IndexOf(w[0]) >= 0)) return name;
            string wrong = ElementWords.Where(e => e.Key != element).SelectMany(e => e.Value).FirstOrDefault(name.Contains);
            return wrong == null ? name : KoreanGrammar.FixParticles(name.Replace(wrong, own[0]));
        }

        internal static string StripDecorations(string text) =>
            Regex.Replace(Regex.Replace(text ?? "", "[\\[\\]()（）【】〔〕「」『』<>《》\"'“”‘’*]", ""), @"\s+", " ").Trim();

        private static bool EndsWith(string name, string word) => name.EndsWith(word, StringComparison.Ordinal);

        private static string[] Words(string list) => list.Split(' ');
    }
}
