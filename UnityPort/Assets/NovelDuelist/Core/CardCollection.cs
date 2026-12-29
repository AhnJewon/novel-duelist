using System;
using System.Collections.Generic;
using System.Linq;

namespace NovelDuelist.Core
{
    /// <summary>
    /// 저장 파일에 남기는 것. 기본 카드는 넣지 않는다. 넣으면 게임이 기본 카드를 고쳐도 저장된 옛 값이 이긴다.
    /// </summary>
    public sealed class CollectionSave
    {
        public const int CurrentVersion = 1;

        public int Version = CurrentVersion;
        public List<Card> Cards = new List<Card>();
        public List<Archetype> Archetypes = new List<Archetype>();

        /// <summary>연성한 보스. 기본 보스는 넣지 않는다.</summary>
        public List<BossDefinition> Bosses = new List<BossDefinition>();

        /// <summary>출전 덱의 카드 id. null이면 아직 손대지 않은 것이라 시작 덱을 쓴다.</summary>
        public List<string> Deck;

        public int Dust;

        /// <summary>새로 만든 종족. 기본 종족은 넣지 않는다.</summary>
        public List<RaceSpec> Races = new List<RaceSpec>();
    }

    public sealed class ImportResult
    {
        public int Added;
        public int Updated;
        public bool DeckReplaced;
    }

    /// <summary>카드 한 장을 얻은 결과.</summary>
    public enum Acquired
    {
        New,

        /// <summary>이미 있는 카드라 매수가 늘었다.</summary>
        Copy,

        /// <summary>이미 가질 수 있는 만큼 가져서 가루가 됐다.</summary>
        Full,
    }

    /// <summary>보유 카드와 출전 덱 (원본 storage.js, card-copies.js, deck-builder.js).</summary>
    public sealed class CardCollection
    {
        public const int MaxDeckSize = 20;
        public const int RecommendedDeckSize = 16;
        public const int MaxCopies = 3;

        private readonly CardLibrary _shipped;
        private readonly List<string> _starterDeck;
        private List<Card> _imported;
        private List<Archetype> _importedArchetypes;
        private List<string> _deck;
        private readonly List<BossDefinition> _forgedBosses;
        private readonly List<RaceSpec> _customRaces;

        /// <summary>최근에 얻은 카드가 앞이고 기본 카드가 뒤다.</summary>
        public IReadOnlyList<Card> Cards { get; private set; }
        public IReadOnlyList<Archetype> Archetypes { get; private set; }

        /// <summary>출전 덱의 카드 id. 같은 카드를 여러 장 넣으면 id도 그만큼 들어 있다.</summary>
        public IReadOnlyList<string> Deck => _deck;

        /// <summary>연성한 보스. 최근에 만든 것이 앞이다. 기본 보스는 들어 있지 않다.</summary>
        public IReadOnlyList<BossDefinition> ForgedBosses => _forgedBosses;

        /// <summary>가진 가루. 더 가질 수 없는 카드가 나올 때 쌓이고, 예산을 넘긴 카드를 저장할 때 쓴다.</summary>
        public int Dust { get; private set; }

        /// <summary>새로 만든 종족. 기본 종족은 Races.All에 있다.</summary>
        public IReadOnlyList<RaceSpec> CustomRaces => _customRaces;

        public CardCollection(CardLibrary shipped, CollectionSave save = null)
        {
            _shipped = shipped;
            _imported = save?.Cards ?? new List<Card>();
            _importedArchetypes = save?.Archetypes ?? new List<Archetype>();
            _forgedBosses = (save?.Bosses ?? new List<BossDefinition>()).Select(BossForge.Admit).Where(b => b != null).ToList();
            _customRaces = (save?.Races ?? new List<RaceSpec>())
                .Where(r => !string.IsNullOrEmpty(r?.Key) && !string.IsNullOrEmpty(r.Name) && r.ArtTags != null && Races.Get(r.Key) == null)
                .GroupBy(r => r.Key).Select(same => same.First()).ToList();
            Dust = Math.Max(0, save?.Dust ?? 0);
            Merge();
            _starterDeck = Playable(shipped.StarterDeck);
            _deck = save?.Deck != null ? Playable(save.Deck) : _starterDeck.ToList();
        }

        private void Merge()
        {
            Cards = Overlay(_imported, _shipped.Cards, c => c.Id);
            Archetypes = Overlay(_importedArchetypes, _shipped.Archetypes, a => a.Id);
        }

        /// <summary>앞의 목록을 우선하고, 뒤의 목록에서는 같은 id가 없는 것만 더한다.</summary>
        private static List<T> Overlay<T>(IReadOnlyCollection<T> first, IEnumerable<T> rest, Func<T, string> idOf)
        {
            var taken = new HashSet<string>(first.Select(idOf));
            return first.Concat(rest.Where(item => !taken.Contains(idOf(item)))).ToList();
        }

        public CollectionSave ToSave() => new CollectionSave
        {
            Cards = _imported,
            Archetypes = _importedArchetypes,
            Bosses = _forgedBosses,
            Deck = _deck.SequenceEqual(_starterDeck) ? null : _deck,
            Dust = Dust,
            Races = _customRaces,
        };

        public Card Find(string id) => Cards.FirstOrDefault(c => c.Id == id);

        public Archetype ArchetypeOf(Card card) => ArchetypeRules.Find(Archetypes, card);

        public bool IsImported(Card card) => _imported.Contains(card);

        // ── 출전 덱 ──────────────────────────────────────────────

        public static int Owned(Card card) => card.Copies > 0 ? Math.Min(MaxCopies, card.Copies) : 1;

        public int CountInDeck(string id) => _deck.Count(other => other == id);

        public PlayCheck CanAddToDeck(Card card)
        {
            if (_deck.Count >= MaxDeckSize) return PlayCheck.Denied($"덱이 가득 찼습니다. (최대 {MaxDeckSize}장)");
            return CountInDeck(card.Id) >= Owned(card)
                ? PlayCheck.Denied($"가진 {Owned(card)}장을 모두 넣었습니다.")
                : PlayCheck.Allowed;
        }

        public bool AddToDeck(Card card)
        {
            if (!CanAddToDeck(card).Ok) return false;
            _deck.Add(card.Id);
            return true;
        }

        /// <summary>한 장만 뺀다.</summary>
        public bool RemoveFromDeck(string id) => _deck.Remove(id);

        public void ClearDeck() => _deck.Clear();

        /// <summary>소환수 5, 주문 3, 건축물 2장을 앞에서부터 고르고 나머지는 보관함 순서로 채운다.</summary>
        public void FillRecommendedDeck()
        {
            // 합체 카드는 재료를 함께 넣어야 쓸 수 있어 권하지 않는다.
            var cards = Cards.Where(c => ForgeLinks.MaterialsOf(c).Count == 0).ToList();
            IEnumerable<Card> First(string type, int count) => cards.Where(c => c.CardType == type).Take(count);
            _deck = First(CardTypes.Unit, 5)
                .Concat(First(CardTypes.Spell, 3))
                .Concat(First(CardTypes.Structure, 2))
                .Concat(cards)
                .Select(c => c.Id).Distinct().Take(RecommendedDeckSize).ToList();
        }

        /// <summary>이 카드의 진화형이나 합체 재료 가운데 출전 덱에 없는 것의 이름. 없으면 진화하지 못하거나 낼 수 없다.</summary>
        public List<string> PartnersMissingFromDeck(Card card)
        {
            var names = DeckCards().Where(c => c.IsUnit).Select(c => c.Name?.Trim()).ToList();
            return ForgeLinks.PartnersOf(card).Where(name => !names.Contains(name)).ToList();
        }

        /// <summary>전투에 넘길 카드 묶음. 보스도 이 보관함에서 카드를 빌린다. 합체 카드는 재료까지 빌린다는 보장이 없어 뺀다.</summary>
        public CardLibrary ToBattleLibrary() => new CardLibrary
        {
            Cards = Cards.Where(c => ForgeLinks.MaterialsOf(c).Count == 0).ToList(),
            Archetypes = Archetypes.ToList(),
            Bosses = _shipped.Bosses,
            BossPowerCards = _shipped.BossPowerCards,
        };

        public List<Card> DeckCards() => _deck.Select(Find).ToList();

        /// <summary>없는 카드, 보유 매수나 덱 상한을 넘는 카드를 걷어낸다. 저장 파일과 가져온 덱은 그대로 믿을 수 없다.</summary>
        private List<string> Playable(IEnumerable<string> ids)
        {
            var kept = new List<string>();
            foreach (string id in ids)
            {
                var card = Find(id);
                if (card == null || kept.Count >= MaxDeckSize || kept.Count(k => k == id) >= Owned(card)) continue;
                kept.Add(id);
            }
            return kept;
        }

        // ── 연성한 보스 ──────────────────────────────────────────

        /// <summary>보스를 더한다. 같은 id면 새것으로 바꾼다. 사람이 고친 값은 여기서 범위에 맞춘다.</summary>
        /// <returns>이름이나 속성이 없어 더할 수 없으면 false.</returns>
        public bool AddBoss(BossDefinition boss)
        {
            if (BossForge.Admit(boss) == null) return false;
            _forgedBosses.RemoveAll(b => b.Id == boss.Id);
            _forgedBosses.Insert(0, boss);
            return true;
        }

        /// <summary>연성한 보스를 지운다. 기본 보스는 지울 수 없다.</summary>
        public bool DeleteBoss(BossDefinition boss) => _forgedBosses.Remove(boss);

        // ── 가져오기와 삭제 ──────────────────────────────────────

        /// <summary>
        /// 웹에서 온 카드를 더한다. 같은 id는 새것으로 바꾼다.
        /// 덱은 아직 시작 덱 그대로일 때만 가져온 덱으로 바꾼다. 여기서 짠 덱을 말없이 지우지 않기 위해서다.
        /// </summary>
        public ImportResult Import(IReadOnlyCollection<Card> cards, IReadOnlyCollection<Archetype> archetypes, IEnumerable<string> deck)
        {
            var result = new ImportResult { Updated = cards.Count(c => Find(c.Id) != null) };
            result.Added = cards.Count - result.Updated;
            bool deckUntouched = _deck.SequenceEqual(_starterDeck);

            _imported = Overlay(cards, _imported, c => c.Id);
            _importedArchetypes = Overlay(archetypes, _importedArchetypes, a => a.Id);
            Merge();

            var incoming = Playable(deck);
            result.DeckReplaced = deckUntouched && incoming.Count > 0 && !incoming.SequenceEqual(_starterDeck);
            _deck = result.DeckReplaced ? incoming : Playable(_deck);
            return result;
        }

        /// <summary>연성한 카드를 저장할 수 있는가. 예산을 넘긴 카드는 그만큼 가루가 있어야 한다.</summary>
        public PlayCheck CanKeep(ForgedCard forged)
        {
            int price = Core.Dust.PriceOf(forged.Card);
            return price <= Dust ? PlayCheck.Allowed
                : PlayCheck.Denied($"가루가 모자랍니다. 예산을 넘긴 만큼 가루 {price}개가 드는데 {Dust}개만 있습니다.");
        }

        /// <summary>연성한 카드를 보관함에 넣고 가루를 낸다. 함께 만든 카드군과 종족도 더한다.</summary>
        /// <returns>가루가 모자라면 아무것도 바꾸지 않고 false.</returns>
        public bool Keep(ForgedCard forged)
        {
            if (!CanKeep(forged).Ok) return false;
            Dust -= Core.Dust.PriceOf(forged.Card);
            AddRacesOf(forged.Card, new[] { forged.NewRace });
            Import(new[] { forged.Card }, forged.IsNewArchetype ? new[] { forged.Archetype } : new Archetype[0], new string[0]);
            return true;
        }

        /// <summary>카드의 종족 가운데 보관함이 아직 모르는 것을 더한다.</summary>
        /// <param name="created">함께 만든 종족들. null이 섞여 있어도 된다.</param>
        internal void AddRacesOf(Card card, IEnumerable<RaceSpec> created) => _customRaces.AddRange(created
            .Where(r => r != null && card.Races?.Contains(r.Key) == true && Races.Find(r.Key, _customRaces) == null).ToList());

        /// <summary>카드 한 장을 얻는다. 더 가질 수 없으면 가루가 된다. 같은 카드군에 같은 이름이 이미 있으면 그 카드가 한 장 는다 (원본 card-copies.js).</summary>
        /// <param name="archetype">카드의 카드군. 보관함에 없으면 함께 더한다.</param>
        /// <param name="races">함께 만든 종족들. 카드가 쓰는 것만 더한다.</param>
        /// <param name="owned">보관함에 있는 카드. 이미 있던 카드면 넘긴 것과 다를 수 있다.</param>
        public Acquired Acquire(Card card, Archetype archetype, out Card owned, IEnumerable<RaceSpec> races = null)
        {
            string theme = card.ThemeId ?? "";
            owned = Find(card.Id) ?? Cards.FirstOrDefault(c => c.Name == card.Name && (c.ThemeId ?? "") == theme);
            if (owned == null)
            {
                owned = card;
                var archetypes = archetype == null || Archetypes.Any(a => a.Id == archetype.Id) ? new Archetype[0] : new[] { archetype };
                AddRacesOf(card, races ?? new RaceSpec[0]);
                Import(new[] { card }, archetypes, new string[0]);
                return Acquired.New;
            }
            if (Owned(owned) >= MaxCopies)
            {
                Dust += Core.Dust.ValueOf(owned.Rarity);
                return Acquired.Full;
            }
            int copies = Owned(owned) + 1;
            if (!IsImported(owned))
            {
                // 기본 카드의 원래 값은 건드리지 않는다.
                owned = owned.Clone();
                Import(new[] { owned }, new Archetype[0], new string[0]);
            }
            owned.Copies = copies;
            return Acquired.Copy;
        }

        /// <summary>가져온 카드를 지운다. 기본 카드를 덮어쓴 것이면 원래 기본 카드로 돌아간다.</summary>
        public bool Delete(Card card)
        {
            if (!_imported.Remove(card)) return false;
            Merge();
            // 아무도 쓰지 않는 종족이 자리를 차지하면 언젠가 새 종족을 만들 수 없게 된다.
            _customRaces.RemoveAll(r => !Cards.Any(c => c.Races?.Contains(r.Key) == true) && !Archetypes.Any(a => a.Races.Contains(r.Key)));
            _deck = Playable(_deck);
            return true;
        }
    }
}
