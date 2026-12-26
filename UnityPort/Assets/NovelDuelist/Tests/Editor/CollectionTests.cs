using System;
using System.IO;
using System.Linq;
using NovelDuelist.Core;
using NovelDuelist.Data;
using NUnit.Framework;

namespace NovelDuelist.Tests
{
    public class CollectionTests
    {
        private string _folder;
        private CollectionStore _store;

        [SetUp]
        public void MakeFolder()
        {
            _folder = Path.Combine(Path.GetTempPath(), "nd-" + Guid.NewGuid().ToString("N"));
            _store = new CollectionStore(_folder);
        }

        [TearDown]
        public void RemoveFolder()
        {
            if (Directory.Exists(_folder)) Directory.Delete(_folder, true);
        }

        private static CardLibrary Shipped() => CardJson.ParseLibrary(File.ReadAllText(TestPaths.StarterLibrary));

        private static Card WebCard(string id, int copies = 1) => new Card
        {
            Id = id, Name = id, CardType = CardTypes.Unit, Element = "fire", Rarity = "epic", Cost = 9, Attack = 5, Hp = 10, Copies = copies,
        };

        private static string ExportJson(string cards, string rest = "") =>
            "{\"format\":\"novel-duelist-unity\",\"version\":1,\"cards\":[" + cards + "]" + rest + "}";

        private CardCollection Reload()
        {
            var save = _store.Load(out string warning);
            Assert.IsNull(warning);
            return new CardCollection(Shipped(), save);
        }

        // ── 덱 편성 ──────────────────────────────────────────────

        [Test]
        public void DeckTakesOnlyAsManyCopiesAsOwned()
        {
            var collection = new CardCollection(Shipped());
            collection.ClearDeck();
            var starter = collection.Cards[0];
            for (int i = 0; i < CardCollection.MaxCopies; i++) Assert.IsTrue(collection.AddToDeck(starter));
            Assert.IsFalse(collection.AddToDeck(starter));

            var single = WebCard("한 장");
            collection.Import(new[] { single }, new Archetype[0], new string[0]);
            Assert.IsTrue(collection.AddToDeck(single));
            StringAssert.Contains("1장", collection.CanAddToDeck(single).Reason);
        }

        [Test]
        public void DeckStopsAtTwentyCards()
        {
            var collection = new CardCollection(Shipped());
            foreach (var card in collection.Cards)
                while (collection.AddToDeck(card)) { }
            Assert.AreEqual(CardCollection.MaxDeckSize, collection.Deck.Count);
        }

        [Test]
        public void RecommendedDeckStartsWithABalancedMix()
        {
            var collection = new CardCollection(Shipped());
            collection.FillRecommendedDeck();
            var types = collection.DeckCards().Take(10).GroupBy(c => c.CardType).ToDictionary(g => g.Key, g => g.Count());
            Assert.AreEqual(CardCollection.RecommendedDeckSize, collection.Deck.Count);
            Assert.AreEqual(5, types[CardTypes.Unit]);
            Assert.AreEqual(3, types[CardTypes.Spell]);
            Assert.AreEqual(2, types[CardTypes.Structure]);
        }

        [Test]
        public void EveryBossFightsWithTheCollection([Range(0, 5)] int boss)
        {
            var collection = new CardCollection(Shipped());
            var library = collection.ToBattleLibrary();
            var battle = new BattleEngine(library, collection.DeckCards(), library.Bosses[boss], 3);
            Assert.AreEqual(BattleRules.OpeningHand, battle.Player.Hand.Count);
        }

        // ── 필터 ─────────────────────────────────────────────────

        [Test]
        public void FiltersCombineAndSortIsStable()
        {
            var collection = new CardCollection(Shipped());
            var units = new CollectionFilter { CardType = CardTypes.Unit, Sort = CardSort.Cost }.Apply(collection);
            Assert.IsNotEmpty(units);
            CollectionAssert.IsOrdered(units.Select(c => c.Cost));

            var raven = new CollectionFilter { Text = "그림자단", CardType = CardTypes.Unit }.Apply(collection);
            CollectionAssert.AreEqual(new[] { "심연의 암살자 레이븐" }, raven.Select(c => c.Name));
            Assert.AreEqual(13, new CollectionFilter { ArchetypeId = CollectionFilter.NoArchetype }.Apply(collection).Count);

            collection.ClearDeck();
            Assert.IsEmpty(new CollectionFilter { InDeck = true }.Apply(collection));
        }

        // ── 저장 ─────────────────────────────────────────────────

        [Test]
        public void SavedDeckAndCardsComeBack()
        {
            var collection = new CardCollection(Shipped());
            var card = WebCard("web/1", copies: 2);
            card.Skill = new Skill { Damage = 7, TargetCount = 0, StatusEffect = new SkillStatus { Type = "burn", Duration = 2 } };
            collection.Import(new[] { card }, new[] { new Archetype { Id = "a", Name = "가" } }, new string[0]);
            collection.ClearDeck();
            collection.AddToDeck(card);
            _store.Save(collection.ToSave());

            var again = Reload();
            CollectionAssert.AreEqual(new[] { "web/1" }, again.Deck);
            var loaded = again.Find("web/1");
            Assert.AreEqual(2, CardCollection.Owned(loaded));
            Assert.AreEqual(7, loaded.Skill.Damage);
            Assert.AreEqual(0, loaded.Skill.TargetCount);
            Assert.AreEqual("burn", loaded.Skill.StatusEffect.Type);
            Assert.AreEqual(9, again.Archetypes.Count);
        }

        [Test]
        public void AnEmptiedDeckStaysEmpty()
        {
            var collection = new CardCollection(Shipped());
            collection.ClearDeck();
            _store.Save(collection.ToSave());
            Assert.IsEmpty(Reload().Deck);
        }

        [Test]
        public void UntouchedCollectionSavesNoStarterData()
        {
            var save = new CardCollection(Shipped()).ToSave();
            Assert.IsEmpty(save.Cards);
            Assert.IsNull(save.Deck);
        }

        [Test]
        public void BrokenSaveIsKeptAside()
        {
            Directory.CreateDirectory(_folder);
            File.WriteAllText(Path.Combine(_folder, "collection.json"), "{\"cards\":[{");
            Assert.IsNull(_store.Load(out string warning));
            Assert.IsNotNull(warning);
            Assert.AreEqual("{\"cards\":[{", File.ReadAllText(Directory.GetFiles(_folder, "*.broken").Single()));
        }

        // ── 가져오기 ─────────────────────────────────────────────

        [Test]
        public void ImportBringsDeckOnlyWhileTheStarterDeckIsUntouched()
        {
            var collection = new CardCollection(Shipped());
            var first = collection.Import(new[] { WebCard("a") }, new Archetype[0], new[] { "a", "a", "없는 카드" });
            Assert.IsTrue(first.DeckReplaced);
            CollectionAssert.AreEqual(new[] { "a" }, collection.Deck, "한 장뿐인 카드는 한 장만 들어간다.");

            var second = collection.Import(new[] { WebCard("a", copies: 3), WebCard("b") }, new Archetype[0], new[] { "b" });
            Assert.IsFalse(second.DeckReplaced);
            Assert.AreEqual((1, 1), (second.Added, second.Updated));
            CollectionAssert.AreEqual(new[] { "a" }, collection.Deck);
            Assert.AreEqual(3, collection.Find("a").Copies);
        }

        [Test]
        public void DeletingAnImportedCardRemovesItFromTheDeck()
        {
            var collection = new CardCollection(Shipped());
            var starter = collection.Cards[0];
            var renamed = WebCard(starter.Id);
            collection.Import(new[] { WebCard("a"), renamed }, new Archetype[0], new[] { "a", starter.Id });

            Assert.IsTrue(collection.Delete(collection.Find("a")));
            Assert.IsTrue(collection.Delete(renamed));
            CollectionAssert.AreEqual(new[] { starter.Id }, collection.Deck);
            Assert.AreSame(starter, collection.Find(starter.Id));
            Assert.IsFalse(collection.Delete(starter));
        }

        [Test]
        public void UnchangedStarterCardsAreNotImported()
        {
            var file = WebExport.Parse(ExportJson(
                File.ReadAllText(TestPaths.StarterLibrary).Split(new[] { "\"cards\": [" }, StringSplitOptions.None)[1]
                    .Split(new[] { "\"starterDeck\"" }, StringSplitOptions.None)[0].TrimEnd().TrimEnd(',').TrimEnd(']')));
            Assert.AreEqual(18, file.Cards.Count);
            var collection = new CardCollection(Shipped());
            var result = _store.Import(collection, file);
            Assert.AreEqual((0, 0), (result.Added, result.Updated));
        }

        [Test]
        public void ImportSavesArtUnderASafeName()
        {
            var file = WebExport.Parse(ExportJson("{\"id\":\"../x\",\"name\":\"그림\"}", ",\"art\":{\"../x\":\"AQID\"}"));
            _store.Import(new CardCollection(Shipped()), file);
            CollectionAssert.AreEqual(new byte[] { 1, 2, 3 }, _store.LoadArt("../x"));
            Assert.AreEqual(1, Directory.GetFiles(Path.Combine(_folder, "art")).Length);
        }

        [Test]
        public void EffectsThisVersionDoesNotKnowAreTrimmed()
        {
            var file = WebExport.Parse(ExportJson(
                "{\"id\":\"a\",\"name\":\"가\",\"skill\":{\"damage\":3,\"statusEffect\":{\"type\":\"mystery\",\"duration\":2}}},{\"id\":\"b\"}",
                ",\"archetypes\":[{\"id\":\"t\",\"name\":\"단\",\"combos\":[{\"action\":\"draw\"},{\"action\":\"mystery\"}],\"comboStatuses\":[\"mystery\",\"burn\"]}]"));
            Assert.AreEqual(3, file.Cards.Single().Skill.Damage);
            Assert.IsNull(file.Cards.Single().Skill.StatusEffect);
            CollectionAssert.AreEqual(new[] { "가" }, file.TrimmedCards);
            Assert.AreEqual("draw", file.Archetypes.Single().Combos.Single().Action);
            CollectionAssert.AreEqual(new[] { "burn" }, file.Archetypes.Single().ComboStatuses);
        }

        [TestCase("{\"version\":\"2.0\",\"cardsCollection\":[]}")]
        [TestCase("[]")]
        [TestCase("not json")]
        [TestCase("")]
        public void OtherFilesAreRefused(string json) => Assert.Throws<FormatException>(() => WebExport.Parse(json));

        [Test]
        public void LatestExportIsFoundByDate()
        {
            Assert.IsNull(CollectionStore.FindLatestWebExport(_folder));
            Directory.CreateDirectory(_folder);
            string old = Path.Combine(_folder, "novel_duelist_unity_2026-12-02.json");
            string recent = Path.Combine(_folder, "novel_duelist_unity_2026-12-02 (1).json");
            File.WriteAllText(old, "");
            File.WriteAllText(recent, "");
            File.SetLastWriteTimeUtc(old, new DateTime(2026, 12, 1));
            Assert.AreEqual(recent, CollectionStore.FindLatestWebExport(_folder));
        }
    }
}
