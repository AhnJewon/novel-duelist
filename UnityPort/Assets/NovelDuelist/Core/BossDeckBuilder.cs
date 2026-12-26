using System.Collections.Generic;
using System.Linq;

namespace NovelDuelist.Core
{
    /// <summary>
    /// 보스 덱 짜기 (원본 buildBossTacticalDeck). 플레이어 보관함에서 보스 속성에 맞는 카드군 하나를 빌리고,
    /// 모자라면 소속 없는 카드, 그래도 모자라면 보스 전용 카드로 채운다.
    /// </summary>
    internal static class BossDeckBuilder
    {
        private const string ExcludedIdPrefix = "starter-spell-2";
        private const int ElementCount = 6;

        public static List<Card> Build(CardLibrary library, BossDefinition boss, SeededRng rng)
        {
            string element = boss.Element ?? "fire";
            var collection = library.Cards
                .Where(c => c.Id == null || !c.Id.StartsWith(ExcludedIdPrefix, System.StringComparison.Ordinal)).ToList();
            var deck = new List<Card>();
            var perRarity = new Dictionary<string, int>();

            void Borrow(IEnumerable<Card> cards)
            {
                foreach (var card in cards)
                {
                    if (deck.Count >= BattleRules.BossDeckSize) return;
                    string rarity = card.Rarity ?? "";
                    perRarity.TryGetValue(rarity, out int count);
                    if (count >= BattleRules.BossDeckRarityCap(rarity)) continue;
                    perRarity[rarity] = count + 1;
                    var borrowed = card.Clone();
                    borrowed.IsUserCard = true;
                    deck.Add(borrowed);
                }
            }

            string themeId = boss.ThemeId;
            if (string.IsNullOrEmpty(themeId))
            {
                // 카드가 한두 장뿐인 카드군으로 짜면 같은 카드군이 전장에 둘 이상 서지 못한다.
                var stocked = library.Archetypes
                    .Where(a => collection.Count(c => c.ThemeId == a.Id) >= BattleRules.BossDeckMinThemeCards).ToList();
                themeId = (PickArchetype(stocked, element, rng) ?? PickArchetype(library.Archetypes, element, rng))?.Id;
            }
            Borrow(rng.Shuffle(collection.Where(c => themeId != null && c.ThemeId == themeId)));
            Borrow(rng.Shuffle(collection.Where(c => string.IsNullOrEmpty(c.ThemeId)
                && (c.Element == element || string.IsNullOrEmpty(c.Element)))));

            if (deck.Count < BattleRules.BossDeckSize)
            {
                var pool = library.BossPowerCards.Where(c => c.Element == element || c.Element == "dark").ToList();
                deck.AddRange(rng.Shuffle(pool.Count > 0 ? pool : library.BossPowerCards)
                    .Take(BattleRules.BossDeckSize - deck.Count));
            }
            while (deck.Count < BattleRules.BossDeckSize && library.BossPowerCards.Count > 0)
                deck.Add(rng.Pick(library.BossPowerCards));
            return rng.Shuffle(deck);
        }

        /// <summary>
        /// 여러 속성을 쓰는 카드군은 어떤 속성에서도 후보가 되므로, 허용 속성 수로 나눠 가중한다.
        /// </summary>
        private static Archetype PickArchetype(IEnumerable<Archetype> from, string element, SeededRng rng)
        {
            var list = from.Where(a => AllowedElements(a).Count == 0 || AllowedElements(a).Contains(element)).ToList();
            if (list.Count == 0) return null;
            double WeightOf(Archetype a) => 1.0 / (AllowedElements(a).Count > 0 ? AllowedElements(a).Count : ElementCount);

            double roll = rng.Next() * list.Sum(WeightOf);
            foreach (var archetype in list)
            {
                roll -= WeightOf(archetype);
                if (roll < 0) return archetype;
            }
            return list[list.Count - 1];
        }

        private static List<string> AllowedElements(Archetype a)
        {
            if (a.Elements != null && a.Elements.Count > 0) return a.Elements;
            return string.IsNullOrEmpty(a.Element) ? new List<string>() : new List<string> { a.Element };
        }
    }
}
