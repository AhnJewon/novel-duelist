using System;
using System.Collections.Generic;
using System.Linq;

namespace NovelDuelist.Core
{
    /// <summary>
    /// 카드와 카드를 잇는 두 가지: 진화형과 합체 재료 (원본 custom-overrides.js, card-keywords.js의 readFusionMaterials).
    /// 전투는 덱과 전장에서 이름으로 짝을 찾는다. 그래서 AI에게 이름을 적게 하지 않고, 사람이 보관함에서 고른 카드를 코드가 잇는다.
    /// </summary>
    public static class ForgeLinks
    {
        public const int MaxMaterials = 3;

        /// <summary>
        /// 저절로 진화하는 조건과, 고르지 않았을 때의 추첨 비율. 원본에 있던 charged는 뺐다.
        /// 저절로 진화할 때는 카드군을 보지 않아 충전 조건이 늘 거짓이고, 영영 진화하지 못한다.
        /// </summary>
        internal static readonly (string, double)[] ConditionWeights =
        {
            ("always", 22), ("lateGame", 20), ("lowHp", 12), ("foeBoardFull", 10), ("handRich", 10), ("deckLow", 8), ("statusOnBoard", 8), ("earlyGame", 5),
        };

        /// <summary>카드군을 알아야 하거나 진화할 몸이 있으면 성립하지 않아, 저절로 진화할 때는 늘 거짓인 조건.</summary>
        private static readonly string[] NeverMet = { "archetypePair", "boardEmpty", "keywordVariety", "keywordSynergy", "charged" };

        /// <summary>사람이 고를 수 있는 진화 조건과 그 설명.</summary>
        public static IReadOnlyList<(string Key, string Text)> Conditions { get; } =
            ComboText.Triggers.Except(NeverMet).Select(key => (key, ConditionText(key))).ToList();

        /// <summary>진화형으로 고를 수 있는 카드. 합체 카드로 진화하면 재료 없이 나오게 되므로 뺀다.</summary>
        public static List<Card> EvolveTargets(IEnumerable<Card> cards) => Units(cards).Where(c => MaterialsOf(c).Count == 0).ToList();

        /// <summary>합체 재료로 고를 수 있는 카드.</summary>
        public static List<Card> MaterialChoices(IEnumerable<Card> cards) => Units(cards).ToList();

        /// <summary>짝은 이름으로 찾으므로, 이름이 같은 카드는 하나만 보인다.</summary>
        private static IEnumerable<Card> Units(IEnumerable<Card> cards) =>
            cards.Where(c => c.IsUnit && !string.IsNullOrWhiteSpace(c.Name)).GroupBy(c => c.Name.Trim()).Select(same => same.First());

        /// <summary>카드에 적힌 합체 재료의 이름. 빈 것과 겹친 것을 걷어낸다.</summary>
        public static List<string> MaterialsOf(Card card) =>
            (card?.FusionMaterials ?? Enumerable.Empty<string>())
                .Select(m => m?.Trim())
                .Where(m => !string.IsNullOrEmpty(m))
                .Distinct()
                .Take(MaxMaterials)
                .ToList();

        /// <summary>이 카드가 제 일을 하려면 덱에 함께 있어야 하는 카드의 이름.</summary>
        public static IEnumerable<string> PartnersOf(Card card) =>
            string.IsNullOrWhiteSpace(card.EvolvesTo) ? MaterialsOf(card) : MaterialsOf(card).Append(card.EvolvesTo.Trim());

        /// <summary>진화 조건과 진화형을 적은 글. 진화하지 않는 카드면 빈 글이다.</summary>
        public static string DescribeEvolution(Card card) =>
            string.IsNullOrEmpty(card?.EvolvesTo) ? "" : $"{ConditionText(card.EvolveCondition)} {Josa.Ro(card.EvolvesTo)} 진화";

        /// <summary>합체 재료를 적은 글. 합체 카드가 아니면 빈 글이다.</summary>
        public static string DescribeFusion(Card card)
        {
            string materials = ListFusion(card);
            return materials.Length == 0 ? "" : $"{materials} (내 전장에 모두 있어야 낼 수 있고, 내면 사라진다)";
        }

        /// <summary>합체 재료의 이름만 적은 글.</summary>
        public static string ListFusion(Card card)
        {
            var materials = MaterialsOf(card);
            return materials.Count == 0 ? "" : $"합체 재료: {string.Join(" + ", materials.Select(m => $"[{m}]"))}";
        }

        /// <summary>저절로 하는 진화는 턴 시작에 일어난다.</summary>
        private static string ConditionText(string key) =>
            string.IsNullOrEmpty(key) || key == "always" ? "턴이 시작될 때" : ComboText.Condition(key);

        /// <summary>
        /// 이어질 카드를 보고 빈 칸을 채운 사본을 만든다. 사람이 고른 것은 바꾸지 않는다.
        /// 진화는 같은 존재가 자라는 것이라 속성과 카드군이 같고, 합체는 재료가 모두 같을 때만 따라간다.
        /// </summary>
        public static ForgeRequest Complete(ForgeRequest request, IReadOnlyList<Archetype> archetypes)
        {
            if (request.EvolvesTo == null && !request.IsFusion) return request;
            var filled = request.Clone();
            if (request.CardType != CardTypes.Unit)
            {
                (filled.EvolvesTo, filled.EvolveCondition, filled.FusionMaterials) = (null, null, null);
                return filled;
            }
            filled.FusionMaterials = MaterialChoices(request.FusionMaterials ?? new Card[0]).Take(MaxMaterials).ToList();
            var kin = request.EvolvesTo != null ? new List<Card> { request.EvolvesTo } : filled.FusionMaterials;
            string theme = Shared(kin, c => c.ThemeId), element = Shared(kin, c => c.Element);
            var archetype = theme == null ? null : archetypes.FirstOrDefault(a => a.Id == theme);
            if (filled.Affiliation == Affiliation.Auto && archetype != null
                && (filled.Element == null || ArchetypeRules.ElementsOf(archetype).Contains(filled.Element)))
                (filled.Affiliation, filled.Archetype) = (Affiliation.Existing, archetype);
            if (filled.Element == null && Elements.IsKnown(element)
                && (filled.Affiliation != Affiliation.Existing || ArchetypeRules.ElementsOf(filled.Archetype).Contains(element)))
                filled.Element = element;
            return filled;
        }

        private static string Shared(IReadOnlyList<Card> cards, Func<Card, string> read)
        {
            var values = cards.Select(read).Distinct().ToList();
            return values.Count == 1 && !string.IsNullOrEmpty(values[0]) ? values[0] : null;
        }
    }
}
