using System.Collections.Generic;
using System.Linq;

namespace NovelDuelist.Core
{
    /// <summary>
    /// 카드군 연계를 글로 옮긴다. 카드군에 적힌 소개글은 실제 규칙보다 많은 것을 약속하기도 해서,
    /// 화면에는 엔진이 읽는 값에서 만든 이 글을 보인다.
    /// </summary>
    public static class ComboText
    {
        private static readonly Dictionary<string, string> Conditions = new Dictionary<string, string>
        {
            ["always"] = "카드를 낼 때",
            ["archetypePair"] = "연계 대상이 전장에 있을 때",
            ["lowHp"] = "내 체력이 절반 이하일 때",
            ["bossShielded"] = "상대에게 방어막이 있을 때",
            ["handRich"] = "손패가 5장 이상일 때",
            ["lateGame"] = $"{BattleRules.LateGameTurn}턴부터",
            ["earlyGame"] = $"{BattleRules.EarlyGameTurn}턴까지",
            ["foeBoardFull"] = "상대 전장이 가득 찼을 때",
            ["deckLow"] = $"내 덱이 {BattleRules.DeckLow}장 이하일 때",
            ["statusOnBoard"] = "상대 전장에 상태이상이 있을 때",
            ["boardEmpty"] = "내 전장이 비었을 때",
            ["keywordVariety"] = "이름 키워드를 2종 이상 모았을 때",
            ["elementVariety"] = "속성을 2종 이상 모았을 때",
            ["keywordSynergy"] = "카드군의 효과 키워드를 가진 카드가 전장에 있을 때",
            ["charged"] = $"충전이 {BattleRules.ChargedThreshold} 이상일 때",
        };

        private static readonly Dictionary<string, string> Scalings = new Dictionary<string, string>
        {
            ["perAlly"] = "전장의 연계 대상이 많을수록",
            ["perTurn"] = "턴이 지날수록",
            ["perHand"] = "손패가 많을수록",
            ["perFoeMinion"] = "상대 전장이 찰수록",
            ["perStatus"] = "상대 전장에 상태이상이 많을수록",
            ["perKeywordKind"] = "모은 이름 키워드가 많을수록",
            ["perElementKind"] = "모은 속성이 많을수록",
            ["perThemeKeyword"] = "카드군의 효과 키워드를 가진 카드가 많을수록",
            ["perCharge"] = "충전이 많을수록",
        };

        public static IEnumerable<string> Describe(Archetype archetype) =>
            archetype.Combos.Where(c => ComboAction.Get(c.Action) != null).Select(c => Describe(archetype, c));

        public static IEnumerable<string> Triggers => Conditions.Keys;

        /// <summary>고정 위력(flat)은 증가하지 않으므로 여기에 없다.</summary>
        public static IEnumerable<string> ScalingKeys => Scalings.Keys;

        public static bool IsTrigger(string key) => key != null && Conditions.ContainsKey(key);

        public static bool IsScaling(string key) => key == "flat" || (key != null && Scalings.ContainsKey(key));

        public static string Condition(string trigger) =>
            trigger != null && Conditions.TryGetValue(trigger, out string text) ? text : Conditions["always"];

        /// <summary>연계 대상 카드를 부르는 말.</summary>
        public static string Scope(Archetype archetype)
        {
            switch (archetype.ComboScope)
            {
                case "element": return "같은 속성 카드";
                case "race": return "같은 종족 카드";
                case "any": return "아무 카드";
                case "cardType":
                    switch (archetype.ComboScopeValue)
                    {
                        case CardTypes.Spell: return "주문 카드";
                        case CardTypes.Structure: return "건축물 카드";
                        case CardTypes.Trap: return "함정 카드";
                        default: return "소환수 카드";
                    }
                default: return "같은 카드군 카드";
            }
        }

        private static string Describe(Archetype archetype, ArchetypeCombo combo)
        {
            var action = ComboAction.Get(combo.Action);
            string text = $"{Condition(combo.Trigger)} {action.Effect}";
            var statuses = action.StatusesOf(archetype, combo);
            if (statuses.Count > 0)
                text += $" [{string.Join(", ", statuses.Select(s => s.Name))}]";
            // 위력이 없는 연계(드로우, 서치)는 증가 방식이 적혀 있어도 달라지는 것이 없다.
            if (action.HasPower && Scalings.TryGetValue(combo.Scaling ?? "flat", out string scaling))
                text += $" ({scaling} 강해짐)";
            return $"{action.Label}: {text}";
        }
    }
}
