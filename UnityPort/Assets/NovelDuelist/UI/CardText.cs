using System.Collections.Generic;
using System.Linq;
using NovelDuelist.Core;

namespace NovelDuelist.UI
{
    /// <summary>카드와 전장의 몸을 화면에 적을 글로 바꾼다.</summary>
    internal static class CardText
    {
        public static string Kind(Card card) => $"{Elements.NameOf(card.Element)} · {TypeName(card.CardType)}";

        public static string Rules(Card card)
        {
            if (card.Skill == null) return "효과 없음";
            var lines = new List<string>();
            if (!string.IsNullOrEmpty(card.Skill.Description)) lines.Add(card.Skill.Description);
            else if (card.CardType == CardTypes.Trap) lines.Add(TrapRules.Describe(card));
            if (card.Skill.Activated != null)
                lines.Add($"기동: {card.Skill.Activated.Description ?? card.Skill.Activated.Name}");
            return lines.Count > 0 ? string.Join("\n", lines) : "효과 없음";
        }

        public static string Stats(Card card)
        {
            if (card.IsUnit) return $"공 {card.Attack}  방 {card.Defense}  체 {card.Hp}";
            return card.IsStructure ? $"방어막 {card.Defense}  내구 {card.Hp}" : "";
        }

        public static string State(Entity entity, int turn)
        {
            var parts = entity.Statuses.Items.Select(s => $"{s.Spec.Name} {s.Turns}턴").ToList();
            if (entity.BlockedBy != null) parts.Insert(0, $"{StatusCatalog.Get(entity.BlockedBy).Name}: 행동 불가");
            if (entity.Silenced) parts.Add("효과 무효");
            if (entity.Disabled) parts.Add("필드 정지");
            if (entity.IsUnit && entity.SummonedTurn >= turn) parts.Add("다음 턴부터 공격");
            return string.Join(" · ", parts);
        }

        public static IEnumerable<string> Tags(BattleSide side)
        {
            foreach (var status in side.Statuses.Items) yield return $"{status.Spec.Name} {status.Turns}턴";
            var buffs = side.Buffs;
            if (buffs.Invulnerable > 0) yield return $"무적 {buffs.Invulnerable}턴";
            if (buffs.DamageReductionTurns > 0) yield return $"피해 {buffs.DamageReduction}% 감소 {buffs.DamageReductionTurns}턴";
            if (buffs.ThornsTurns > 0) yield return $"가시 {buffs.Thorns * 100:0}% {buffs.ThornsTurns}턴";
            if (buffs.PierceShield) yield return "다음 타격 방어막 관통";
            if (buffs.DoubleCast) yield return "다음 카드 두 번 발동";
        }

        private static string TypeName(string cardType)
        {
            switch (cardType)
            {
                case CardTypes.Spell: return "주문";
                case CardTypes.Structure: return "건축물";
                case CardTypes.Trap: return "함정";
                default: return "소환수";
            }
        }
    }
}
