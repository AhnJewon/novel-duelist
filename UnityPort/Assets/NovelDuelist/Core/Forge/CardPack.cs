using System;
using System.Collections.Generic;
using System.Linq;

namespace NovelDuelist.Core
{
    /// <summary>카드군을 고르는 팩에서 사람이 고른 것.</summary>
    public enum PackFocus
    {
        /// <summary>고른 카드군. 고르지 않았으면 가장 많이 가진 카드군이다.</summary>
        Existing,
        New,
        None,
    }

    /// <summary>사람이 팩 화면에서 고른 것.</summary>
    public sealed class PackOrder
    {
        public const int MaxConceptLength = 400;

        public PackTheme Theme = PackTheme.Get(null);

        /// <summary>아래 셋은 Theme.PicksArchetype인 팩에서만 읽는다.</summary>
        public PackFocus Focus;
        public Archetype Archetype;

        /// <summary>새 카드군이 어떤 카드군인지 적은 글. 비우면 AI가 정한다.</summary>
        public string NewConcept;
        public ForgeFlavor Flavor = ForgeFlavor.None;
    }

    /// <summary>팩의 한 칸에서 무엇을 뽑을지. AI에게 묻기 전에 정해진다.</summary>
    public sealed class PackSlot
    {
        public int Index { get; internal set; }
        public string CardType { get; internal set; }
        public string Rarity { get; internal set; }

        /// <summary>null이면 AI가 정한다.</summary>
        public string Element { get; internal set; }
        public int? Cost { get; internal set; }

        /// <summary>null이면 어느 덱에나 넣는 카드이거나, 새 카드군을 만드는 칸이다.</summary>
        public Archetype Archetype { get; internal set; }
        public bool FoundsArchetype { get; internal set; }

        /// <summary>이 칸의 카드가 다음 칸의 카드로 진화하는 조건. 진화 짝이 아니면 null이다.</summary>
        public string EvolveCondition { get; internal set; }

        /// <summary>이 칸이 진화형이면 앞 칸의 카드.</summary>
        public ForgedCard EvolvesFrom { get; internal set; }

        /// <summary>이미 가진 카드가 또 나왔다. 이때는 AI에게 묻지 않는다.</summary>
        public Card Duplicate { get; internal set; }
        public ForgeRequest Request { get; internal set; }
    }

    /// <summary>
    /// 카드 다섯 장의 추첨 (원본 card-pack.js). 앞 칸의 결과가 뒤 칸을 바꾸므로 한 칸씩 뽑는다.
    /// 새 카드군은 그것을 만든 다음 칸부터 나오고, 진화형은 밑이 되는 카드를 보고 만든다.
    /// </summary>
    public sealed class CardPack
    {
        public const int Size = 5;

        private const double GenericChance = 0.35;
        private const double FoundingChance = 0.35;
        private const double EvolvePairChance = 0.35;

        /// <summary>가진 카드가 적을 때 중복이 나오면 새 카드를 볼 기회만 준다.</summary>
        private const int DuplicatesFrom = 6;

        private const int EvolveBaseMaxCost = 3;
        private const int EvolvedMinCost = 4;

        private static readonly (string, double)[] TypeWeights =
        {
            (CardTypes.Unit, 55), (CardTypes.Spell, 22), (CardTypes.Structure, 13), (CardTypes.Trap, 10),
        };

        private readonly PackOrder _order;
        private readonly CardCollection _collection;
        private readonly Random _random;
        private readonly PackFocus? _focus;
        private readonly Archetype _chosen;
        private readonly int _foundingSlot = -1;
        private readonly int _evolveSlot = -1;

        /// <summary>
        /// 게임에 없는 효과를 하나 제안할 칸. 적어도 된다고만 하면 AI는 늘 비워 두고, 모든 칸에 시키면 쓸모없는 제안이 쌓인다.
        /// </summary>
        private readonly int _ideaSlot;
        private readonly List<RaceSpec> _newRaces = new List<RaceSpec>();
        private readonly List<string> _usedInspirations = new List<string>();
        private readonly List<string> _duplicates = new List<string>();

        private Archetype _founded;
        private ForgedCard _evolveBase;
        private string _evolveCondition;
        private PackSlot _current;
        private int _done;

        public CardPack(PackOrder order, CardCollection collection, Random random)
        {
            _order = order;
            _collection = collection;
            _random = random;
            _ideaSlot = random.Next(Size);
            if (order.Theme.PicksArchetype)
            {
                _chosen = order.Archetype ?? FavoriteArchetype(collection);
                _focus = order.Focus == PackFocus.Existing && _chosen == null ? PackFocus.None : order.Focus;
            }
            if (_focus == PackFocus.New) _foundingSlot = 0;
            else if (_focus == null && random.NextDouble() < FoundingChance) _foundingSlot = random.Next(Size);
            if (random.NextDouble() >= EvolvePairChance) return;
            // 새 카드군을 만드는 칸은 할 일이 이미 있어 짝에 넣지 않는다.
            var starts = Enumerable.Range(0, Size - 1).Where(i => i != _foundingSlot && i + 1 != _foundingSlot).ToList();
            _evolveSlot = starts[random.Next(starts.Count)];
        }

        public bool IsDone => _done == Size;

        /// <summary>기획에 알려 줄 카드군. 이 팩에서 만든 카드군은 아직 보관함에 없다.</summary>
        public IReadOnlyList<Archetype> Archetypes =>
            _founded == null || _collection.Archetypes.Any(a => a.Id == _founded.Id) ? _collection.Archetypes : _collection.Archetypes.Append(_founded).ToList();

        /// <summary>보관함의 종족과 이 팩에서 만든 종족.</summary>
        public IReadOnlyList<RaceSpec> CustomRaces => _collection.CustomRaces.Concat(_newRaces).ToList();

        /// <summary>고르지 않았을 때의 카드군. 카드를 가장 많이 가진 것이다.</summary>
        public static Archetype FavoriteArchetype(CardCollection collection) =>
            collection.Archetypes.OrderByDescending(a => collection.Cards.Count(c => c.ThemeId == a.Id)).FirstOrDefault();

        /// <summary>지금 채울 칸. Accept로 채우기 전에는 몇 번을 불러도 같은 칸이다. 그래서 AI가 실패해도 다시 뽑는 이득이 없다.</summary>
        public PackSlot Current => IsDone ? null : _current ??= Roll(_done);

        /// <summary>지금 칸을 채우고 다음 칸으로 넘어간다.</summary>
        /// <param name="forged">만든 카드. 중복이 나온 칸이면 null이다.</param>
        public void Accept(ForgedCard forged)
        {
            var slot = Current ?? throw new InvalidOperationException("팩의 칸을 모두 채웠습니다.");
            if ((forged == null) != (slot.Duplicate != null)) throw new ArgumentException("칸에 맞지 않는 카드입니다.", nameof(forged));
            if (slot.FoundsArchetype) _founded = forged.Archetype;
            if (slot.EvolveCondition != null) _evolveBase = forged;
            if (forged?.NewRace != null) _newRaces.Add(forged.NewRace);
            if (slot.EvolvesFrom != null)
            {
                // 이름은 만든 뒤에도 고쳐지므로, AI에게 맞추게 하지 않고 둘 다 끝난 여기서 잇는다.
                slot.EvolvesFrom.Card.EvolvesTo = forged.Card.Name;
                slot.EvolvesFrom.Card.EvolveCondition = _evolveCondition;
            }
            if (slot.Duplicate != null) _duplicates.Add(slot.Duplicate.Id);
            _current = null;
            _done++;
        }

        // ── 추첨 ─────────────────────────────────────────────────

        private PackSlot Roll(int index)
        {
            var slot = new PackSlot { Index = index, FoundsArchetype = index == _foundingSlot };
            // 마지막 칸은 레어 이상이다.
            slot.Rarity = DesignBrief.RollRarity(_random, rareOrBetter: index == Size - 1);
            if (_evolveSlot >= 0 && index == _evolveSlot + 1) RollEvolved(slot);
            else
            {
                slot.Element = Any(_order.Theme.Elements);
                if (!slot.FoundsArchetype) slot.Archetype = RollArchetype(slot.Element);
                if (slot.Archetype != null && !ArchetypeRules.ElementsOf(slot.Archetype).Contains(slot.Element))
                    slot.Element = Any(ArchetypeRules.ElementsOf(slot.Archetype));
                // 사람이 "얼음 무녀들"이라고 적었는데 불 속성이 뽑히면 안 된다.
                if (slot.FoundsArchetype && NewConcept != null) slot.Element = null;
                if (index == _evolveSlot) RollEvolveBase(slot);
                else slot.CardType = RollType(slot.Archetype);
            }
            if (!slot.FoundsArchetype && slot.EvolveCondition == null && slot.EvolvesFrom == null) slot.Duplicate = RollDuplicate(slot);
            if (slot.Duplicate == null) slot.Request = ToRequest(slot);
            return slot;
        }

        private void RollEvolveBase(PackSlot slot)
        {
            slot.CardType = CardTypes.Unit;
            slot.EvolveCondition = _evolveCondition = DesignBrief.Pick(_random, ForgeLinks.ConditionWeights);
            slot.Cost = Math.Min(EvolveBaseMaxCost, DesignBrief.RollCost(slot.Rarity, slot.Archetype, _random));
        }

        /// <summary>진화형은 밑이 되는 카드와 같은 무리이고, 등급이 더 낮을 수 없다. 자랐는데 약해지면 함정이다.</summary>
        private void RollEvolved(PackSlot slot)
        {
            slot.CardType = CardTypes.Unit;
            slot.EvolvesFrom = _evolveBase;
            slot.Element = _evolveBase.Card.Element;
            slot.Archetype = _evolveBase.Archetype;
            slot.Rarity = RarityRules.All[Math.Max(RarityRules.Rank(slot.Rarity), RarityRules.Rank(_evolveBase.Card.Rarity))].Key;
            slot.Cost = Math.Max(EvolvedMinCost, DesignBrief.RollCost(slot.Rarity, slot.Archetype, _random));
        }

        private string RollType(Archetype archetype)
        {
            var tilt = archetype == null ? null : DeckStyle.Of(archetype).TypeTilt;
            return DesignBrief.Pick(_random, TypeWeights.Select((t, i) => (t.Item1, t.Item2 * (tilt?[i] ?? 1))).ToArray());
        }

        private Archetype RollArchetype(string element)
        {
            if (_focus == PackFocus.None || _random.NextDouble() < GenericChance) return null;
            if (_focus == PackFocus.Existing) return _chosen;
            // 새 카드군을 만들지 못했으면 나머지는 어느 덱에나 넣는 카드다. 고르지 않은 카드군을 대신 주지 않는다.
            if (_focus == PackFocus.New) return _founded;
            // 속성이 여럿인 카드군은 어느 속성이 뽑혀도 후보에 들어서, 그 수만큼 덜 나오게 한다.
            var options = Archetypes.Where(a => ArchetypeRules.ElementsOf(a).Contains(element))
                .Select(a => (a, 1.0 / ArchetypeRules.ElementsOf(a).Count)).ToArray();
            return options.Length == 0 ? null : DesignBrief.Pick(_random, options);
        }

        /// <summary>
        /// 중복은 그 칸에서 나올 수 있던 카드여야 한다. 카드군과 등급을 보지 않고 고르면,
        /// 고른 카드군의 비율이 무너지고 마지막 칸의 레어 이상도 지켜지지 않는다.
        /// </summary>
        private Card RollDuplicate(PackSlot slot)
        {
            int owned = _collection.Cards.Count;
            if (owned < DuplicatesFrom || _random.NextDouble() >= Math.Min(0.45, 0.1 + owned * 0.01)) return null;
            var options = _collection.Cards.Where(c => (string.IsNullOrEmpty(c.ThemeId) ? null : c.ThemeId) == slot.Archetype?.Id
                && RarityRules.Get(c.Rarity).Key == slot.Rarity && _order.Theme.Elements.Contains(c.Element)
                && CardCollection.Owned(c) + _duplicates.Count(id => id == c.Id) < CardCollection.MaxCopies).ToList();
            return options.Count == 0 ? null : options[_random.Next(options.Count)];
        }

        private string NewConcept
        {
            get
            {
                string concept = _focus == PackFocus.New ? _order.NewConcept?.Trim() : null;
                if (string.IsNullOrEmpty(concept)) return null;
                return concept.Length <= PackOrder.MaxConceptLength ? concept : concept.Substring(0, PackOrder.MaxConceptLength);
            }
        }

        private ForgeRequest ToRequest(PackSlot slot) => new ForgeRequest
        {
            CardType = slot.CardType, Element = slot.Element, Rarity = slot.Rarity, Cost = slot.Cost, Archetype = slot.Archetype,
            Affiliation = slot.FoundsArchetype ? Affiliation.New : slot.Archetype != null ? Affiliation.Existing : Affiliation.None,
            ArchetypeConcept = slot.FoundsArchetype ? NewConcept : null,
            IsStaple = !slot.FoundsArchetype && slot.Archetype == null && slot.EvolveCondition == null && slot.EvolvesFrom == null,
            GrowsLater = slot.EvolveCondition != null, EvolvesFrom = slot.EvolvesFrom,
            Inspiration = slot.Archetype != null || slot.EvolvesFrom != null ? null : NextInspiration(slot.CardType),
            Flavor = _order.Flavor, CustomRaces = CustomRaces, AsksForIdea = slot.Index == _ideaSlot,
        };

        /// <summary>한 팩에서 같은 소재를 두 번 주지 않는다. 다 썼으면 AI에게 맡긴다.</summary>
        private string NextInspiration(string cardType)
        {
            if (!_order.Theme.Inspirations.TryGetValue(cardType, out var all)) return null;
            var fresh = all.Except(_usedInspirations).ToList();
            if (fresh.Count == 0) return null;
            string next = Any(fresh);
            _usedInspirations.Add(next);
            return next;
        }

        private T Any<T>(IReadOnlyList<T> options) => options[_random.Next(options.Count)];
    }
}
