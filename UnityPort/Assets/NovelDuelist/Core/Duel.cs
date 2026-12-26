using System;
using System.Collections.Generic;
using System.Linq;

namespace NovelDuelist.Core
{
    public enum ActionKind { Play, Attack, Activate, EndTurn, Surrender }

    /// <summary>사람이 한 행동 하나. 대전에서는 결과가 아니라 이것을 보내고, 두 게임이 각자 계산한다.</summary>
    public sealed class BattleAction
    {
        public ActionKind Kind;

        /// <summary>낼 카드의 InstanceId.</summary>
        public string Card;

        /// <summary>공격하거나 기동할 몸의 자리.</summary>
        public int Slot;

        /// <summary>고른 대상. 행동하는 사람 쪽에서 본 키다.</summary>
        public List<string> Targets;
    }

    /// <summary>대전에 나온 한 사람.</summary>
    public sealed class Duelist
    {
        public const int MinDeckSize = 4;
        public const int MaxNameLength = 12;

        public string Name = "";
        public List<Card> Deck = new List<Card>();
        public List<Archetype> Archetypes = new List<Archetype>();

        /// <summary>
        /// 대전에 쓸 수 있는 모습으로 맞춘다. 상대의 덱은 고친 파일일 수 있어 그대로 믿지 않는다.
        /// 내 덱도 같은 과정을 지나야 두 게임의 카드가 같아진다.
        /// </summary>
        /// <exception cref="FormatException">쓸 수 없는 덱이다. 메시지는 화면에 그대로 보인다.</exception>
        public Duelist Admit(string seat)
        {
            if (Deck == null || Archetypes == null || Deck.Any(c => c == null || string.IsNullOrEmpty(c.Id) || string.IsNullOrEmpty(c.Name)))
                throw new FormatException("덱을 읽을 수 없습니다.");
            if (Deck.Count < MinDeckSize || Deck.Count > CardCollection.MaxDeckSize)
                throw new FormatException($"대전 덱은 {MinDeckSize}장에서 {CardCollection.MaxDeckSize}장이어야 합니다. (지금 {Deck.Count}장)");
            if (Deck.GroupBy(c => c.Id).Any(same => same.Count() > CardCollection.MaxCopies))
                throw new FormatException($"같은 카드는 {CardCollection.MaxCopies}장까지 넣을 수 있습니다.");
            if (Deck.Any(c => !CardNaming.IsCardType(c.CardType) || !Elements.IsKnown(c.Element)))
                throw new FormatException("모르는 종류나 속성의 카드가 들어 있습니다.");

            string name = new string((Name ?? "").Where(c => !char.IsControl(c)).ToArray()).Trim();
            var owned = Archetypes.Where(a => !string.IsNullOrEmpty(a?.Id) && !string.IsNullOrEmpty(a.Name))
                .GroupBy(a => a.Id).ToDictionary(same => same.Key, same => same.First());
            return new Duelist
            {
                Name = name.Length == 0 ? "이름 없는 듀얼리스트" : name.Substring(0, Math.Min(MaxNameLength, name.Length)),
                Deck = Deck.Select(c => Admit(c, seat, owned.Values)).ToList(),
                Archetypes = owned.Values.Select(a => Admit(a, seat)).ToList(),
            };
        }

        private static Card Admit(Card card, string seat, IEnumerable<Archetype> owned)
        {
            var admitted = CardSettlement.Settle(card, costLocked: true);
            // 두 사람의 카드군은 id가 같아도 내용이 다를 수 있다. 자리를 붙여 자기 것을 찾게 한다.
            var archetype = ArchetypeRules.Find(owned, card);
            admitted.ThemeId = archetype == null ? null : SeatId(archetype.Id, seat);
            admitted.ThemeName = archetype?.Name;
            admitted.ThemeKeyword = archetype?.Keyword;
            return admitted;
        }

        private static Archetype Admit(Archetype source, string seat)
        {
            var archetype = source.Clone();
            archetype.Id = SeatId(source.Id, seat);
            archetype.Combos = (source.Combos ?? new List<ArchetypeCombo>())
                .Where(c => ComboAction.Get(c?.Action) != null).Take(ArchetypeFactory.MaxCombos).ToList();
            return archetype;
        }

        private static string SeatId(string id, string seat) => $"{seat}:{id}";
    }
}
