using System.Linq;
using System.Text.RegularExpressions;

namespace NovelDuelist.Core
{
    /// <summary>
    /// 소환수의 몸 (원본 card-sex.js). 그림의 인물 태그와 기생·공생이 깃들 수 있는지를 정한다.
    /// </summary>
    public static class BodySex
    {
        public const string Female = "female";
        public const string Male = "male";
        public const string Both = "futa";
        public const string None = "neuter";

        public static readonly string[] All = { Female, Male, Both, None };

        private static readonly (string Sex, string[] Hints)[] Hints =
        {
            (None, Words("위습 광구 골렘 기계 자동인형 포탑 제단 성벽 요새 망루 비석 토템 결계석 wisp golem turret obelisk totem automaton machinery no_humans")),
            (Both, Words("양성 자웅동체 androgynous")),
            (Female, Words("여왕 무녀 마녀 성녀 소녀 처녀 여신 여제 발키리 자매 어머니 모체 여기사 여사제 여전사 공주 왕녀 아가씨 female girl woman lady "
                + "priestess witch valkyrie queen princess maiden heroine sorceress enchantress huntress nun miko")),
            (Male, Words("남작 군주 대공 황제 왕자 사내 노인 형제 남성 수컷 검성 무사 기사단장 대장군 족장 교주 male boy man lord king prince knight "
                + "warrior paladin samurai monk berserker assassin hero emperor")),
        };

        /// <summary>적혀 있으면 그것을, 아니면 이름에서 읽은 것을 쓴다. 토큰은 성별이 적혀 있지 않다.</summary>
        public static string Read(Card card) => All.Contains(card.Sex) ? card.Sex : Infer(card, null);

        /// <summary>AI가 적지 않았을 때 이름과 그림 묘사에서 읽는다. 종족이 아니라 생김새가 정한다.</summary>
        public static string Infer(Card card, string artSeeds)
        {
            string text = string.Join(" ", card.Name, card.Title, card.Skill?.Name, card.Skill?.FlavorText, artSeeds).ToLowerInvariant();
            bool girl = Regex.IsMatch(text, @"\b(1girl|\dgirls)\b");
            bool boy = Regex.IsMatch(text, @"\b(1boy|\dboys)\b");
            if (girl != boy) return girl ? Female : Male;
            foreach (var (sex, hints) in Hints)
                if (hints.Any(h => Mentions(text, h))) return sex;
            return card.Races != null && card.Races.Contains("construct") ? None : Female;
        }

        /// <summary>
        /// 🐛 수정: 원본은 글자가 들어 있기만 하면 찾은 것으로 쳐서 "human"과 "command"도 남성(man)으로 읽었다.
        /// </summary>
        private static bool Mentions(string text, string hint) =>
            hint[0] < 128 ? Regex.IsMatch(text, $@"\b{hint}\b") : text.Contains(hint);

        private static string[] Words(string list) => list.Split(' ');
    }
}
