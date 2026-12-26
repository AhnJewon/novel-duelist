using System.Linq;

namespace NovelDuelist.Core
{
    /// <summary>
    /// 기생·공생이 깃들 수 있는 산 몸인가 (원본 card-sex.js + cycle-roles.js의 감염 관문).
    /// 카드에 sex가 적혀 있으면 그것이 이기고, 없으면 이름과 설명에서 추론한다.
    /// </summary>
    public static class LivingBody
    {
        private static readonly string[] LifelessHints =
        {
            "위습", "광구", "골렘", "기계", "기계장치", "자동인형", "포탑", "제단", "성벽", "요새", "망루",
            "비석", "토템", "결계석", "wisp", "will-o", "golem", "turret", "obelisk", "totem", "automaton", "machinery",
        };

        public static bool CanHostCycle(Card card)
        {
            if (card == null || card.HostImmune) return false;
            if (!string.IsNullOrEmpty(card.Sex)) return card.Sex != "neuter";
            if (!card.IsUnit) return false;
            if (card.Races != null && card.Races.Contains("construct")) return false;
            string text = string.Join(" ", card.Name, card.Title, card.ThemeName, card.Skill?.Name, card.Skill?.FlavorText)
                .ToLowerInvariant();
            return !LifelessHints.Any(text.Contains);
        }
    }
}
