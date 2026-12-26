using System;
using System.Collections.Generic;
using System.Linq;

namespace NovelDuelist.Core
{
    public enum CardSort { Newest, Name, Cost, Rarity, Attack, Hp }

    /// <summary>보관함 목록의 검색, 필터, 정렬. 값이 null인 조건은 걸지 않는다.</summary>
    public sealed class CollectionFilter
    {
        /// <summary>ArchetypeId에 넣으면 어느 카드군에도 속하지 않은 카드만 남긴다.</summary>
        public const string NoArchetype = "";

        private static readonly string[] RarityOrder = { "common", "rare", "epic", "legendary" };

        public string Text;
        public string CardType;
        public string Element;
        public string Rarity;
        public string ArchetypeId;
        public bool? InDeck;
        public CardSort Sort;

        public List<Card> Apply(CardCollection collection)
        {
            var found = collection.Cards.Where(card => Matches(card, collection));
            switch (Sort)
            {
                // 한글은 코드 순서가 가나다순이다.
                case CardSort.Name: found = found.OrderBy(c => c.Name, StringComparer.Ordinal); break;
                case CardSort.Cost: found = found.OrderBy(c => c.Cost).ThenBy(c => c.Name, StringComparer.Ordinal); break;
                case CardSort.Rarity: found = found.OrderByDescending(c => Array.IndexOf(RarityOrder, c.Rarity)).ThenByDescending(c => c.Cost); break;
                case CardSort.Attack: found = found.OrderByDescending(c => c.Attack); break;
                case CardSort.Hp: found = found.OrderByDescending(c => c.Hp); break;
            }
            return found.ToList();
        }

        private bool Matches(Card card, CardCollection collection)
        {
            if (CardType != null && card.CardType != CardType) return false;
            if (Element != null && card.Element != Element) return false;
            if (Rarity != null && card.Rarity != Rarity) return false;
            if (InDeck != null && InDeck != collection.CountInDeck(card.Id) > 0) return false;
            var archetype = collection.ArchetypeOf(card);
            if (ArchetypeId != null && ArchetypeId != (archetype?.Id ?? NoArchetype)) return false;
            string text = Text?.Trim();
            return string.IsNullOrEmpty(text)
                || Contains(card.Name, text) || Contains(archetype?.Name ?? card.ThemeName, text)
                || Contains(card.Skill?.Name, text) || Contains(card.Skill?.Description, text);
        }

        private static bool Contains(string source, string text) =>
            source != null && source.IndexOf(text, StringComparison.OrdinalIgnoreCase) >= 0;
    }
}
