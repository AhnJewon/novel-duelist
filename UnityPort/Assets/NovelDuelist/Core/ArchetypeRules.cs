using System;
using System.Collections.Generic;
using System.Linq;

namespace NovelDuelist.Core
{
    /// <summary>카드군이 무엇을 자기 것으로 세는지와 연계 위력의 배수 (원본 archetype-identity.js).</summary>
    public static class ArchetypeRules
    {
        private const int StatusTotalTurns = 2;

        /// <summary>카드군이 다룬다고 선언할 수 있는 효과 키워드.</summary>
        public static readonly string[] KnownConceptKeywords =
        {
            "directAttack", "multiHit", "lifesteal", "pierceShield", "crit", "drawCards", "manaGain",
            "doubleCast", "invulnerable", "execute", "destroy", "searchDeck", "summonToken",
        };

        public static Archetype Find(IEnumerable<Archetype> archetypes, Card card)
        {
            if (string.IsNullOrEmpty(card.ThemeId) && string.IsNullOrEmpty(card.ThemeName)) return null;
            return archetypes.FirstOrDefault(a => a.Id == card.ThemeId || a.Name == card.ThemeName
                || (!string.IsNullOrEmpty(card.ThemeKeyword) && a.Keyword == card.ThemeKeyword));
        }

        /// <summary>카드군이 쓰는 속성. 속성이 하나뿐인 카드군은 목록 없이 대표 속성만 적혀 있기도 하다.</summary>
        internal static IReadOnlyList<string> ElementsOf(Archetype archetype) =>
            archetype.Elements != null && archetype.Elements.Count > 0 ? archetype.Elements : new List<string> { archetype.Element };

        /// <summary>이 카드가 카드군의 연계에 기여하는가.</summary>
        public static bool Matches(Archetype archetype, Card card)
        {
            switch (archetype.ComboScope)
            {
                case "element":
                    return archetype.Elements != null && archetype.Elements.Count > 0
                        ? archetype.Elements.Contains(card.Element)
                        : archetype.Element == card.Element;
                case "race":
                    if (card.Races == null || card.Races.Count == 0) return false;
                    return archetype.Races.Count == 0 || card.Races.Any(archetype.Races.Contains);
                case "cardType":
                    return card.CardType == (archetype.ComboScopeValue ?? CardTypes.Unit);
                case "any":
                    return true;
                default:
                    if (string.IsNullOrEmpty(card.ThemeId))
                        return card.ThemeName == archetype.Name || archetype.Keywords.Any(k => (card.Name ?? "").Contains(k));
                    return card.ThemeId == archetype.Id || card.ThemeName == archetype.Name;
            }
        }

        /// <summary>기여하는 카드가 많은 범위일수록 위력이 낮다.</summary>
        public static double ScopeMultiplier(string scope)
        {
            switch (scope)
            {
                case "element": return 0.8;
                case "race": return 0.85;
                case "cardType": return 0.8;
                case "any": return 0.6;
                default: return 1;
            }
        }

        public static double TierMultiplier(int tier)
        {
            switch (tier)
            {
                case 2: return 0.85;
                case 3: return 0.7;
                case 4: return 0.55;
                default: return 1;
            }
        }

        /// <summary>조건이 맞는 연계는 모두 터지므로, 연계가 많은 카드군은 하나하나가 약해진다.</summary>
        public static double ComboCountMultiplier(int count)
        {
            if (count <= 1) return 1;
            return count == 2 ? 0.8 : 0.65;
        }

        /// <summary>상태이상을 여러 개 거는 연계는 하나하나가 짧고 약하다. 많이 거는 쪽이 그냥 더 세지지 않게 한다.</summary>
        public static int StatusTurns(int count) => Math.Max(1, Round(StatusTotalTurns / (double)count));

        public static double StatusValueMultiplier(int count) =>
            Math.Min(1, StatusTotalTurns / (double)(count * StatusTurns(count)));

        /// <summary>방출에 상태이상을 얹을수록 피해가 준다.</summary>
        public static double DischargeMultiplier(int statusCount) => 1 / (1 + 0.25 * statusCount);

        /// <summary>전장에 모인 이름 키워드가 몇 종류인가. 하위 키워드가 있으면 그것을 센다.</summary>
        public static int KeywordKinds(Archetype archetype, BattleSide side)
        {
            var keywords = archetype.SubKeywords.Count > 0 ? archetype.SubKeywords : archetype.Keywords;
            return keywords.Count(k => side.Board.Any(e => (e.Name ?? "").Contains(k)));
        }

        public static int ElementKinds(BattleSide side) =>
            side.Board.Select(e => e.Element).Where(e => !string.IsNullOrEmpty(e)).Distinct().Count();

        /// <summary>카드군이 다루는 효과 키워드를 실제로 가진 몸의 수.</summary>
        public static int ConceptHolders(Archetype archetype, BattleSide side) =>
            side.Board.Count(e => archetype.ConceptKeywords.Any(k => HasConceptKeyword(e, k)));

        public static int StatusCount(BattleSide side) => side.Board.Sum(e => e.Statuses.Items.Count);

        /// <summary>자바스크립트의 Math.round. 기본 반올림(짝수 쪽)을 쓰면 원본과 1씩 어긋난다.</summary>
        internal static int Round(double value) => (int)Math.Floor(value + 0.5);

        private static bool HasConceptKeyword(Card card, string keyword)
        {
            if (keyword == "directAttack") return card.CanAttackDirectly;
            var s = card.Skill;
            if (s == null) return false;
            switch (keyword)
            {
                case "multiHit": return s.MultiHit > 1;
                case "lifesteal": return s.LifestealPercent > 0;
                case "pierceShield": return s.PierceShield;
                case "crit": return s.CritChance > 0;
                case "drawCards": return s.DrawCards > 0;
                case "manaGain": return s.ManaGain > 0;
                case "doubleCast": return s.DoubleCastNext;
                case "invulnerable": return s.InvulnerableTurns > 0;
                case "execute": return s.ExecuteThreshold > 0;
                case "destroy": return s.Destroy > 0;
                case "searchDeck": return s.SearchDeck > 0;
                case "summonToken": return s.SummonToken > 0;
                default: return false;
            }
        }
    }
}
