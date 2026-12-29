using System;
using System.Collections.Generic;
using System.IO;
using System.Linq;
using System.Net.Http;
using System.Threading;
using NovelDuelist.Core;
using NovelDuelist.Data;
using NUnit.Framework;

namespace NovelDuelist.Tests
{
    /// <summary>새 종족, 가루로 넘기는 예산, 미구현 효과 장부.</summary>
    public class ForgeExtrasTests
    {
        private const string LavaBrute = "{\"name\":\"용암 투사\",\"element\":\"fire\",\"visualSeeds\":\"molten brute\",\"place\":\"volcano\",\"pose\":\"full body\","
            + "\"attack\":12,\"defense\":5,\"hp\":24,\"newRace\":{\"key\":\"Magma Kin\",\"name\":\"용암족\",\"tags\":[\"molten_skin\",\"lava cracks\",\"1girl\",\"glowing veins\"]},"
            + "\"skill\":{\"name\":\"분출\",\"damage\":14}}";

        private string _folder;
        private CollectionStore _store;
        private CardCollection _collection;

        [SetUp]
        public void SetUp()
        {
            _folder = Path.Combine(Path.GetTempPath(), "nd-" + Guid.NewGuid().ToString("N"));
            _store = new CollectionStore(_folder);
            _collection = new CardCollection(Shipped());
        }

        [TearDown]
        public void TearDown()
        {
            if (Directory.Exists(_folder)) Directory.Delete(_folder, true);
        }

        private static CardLibrary Shipped() => CardJson.ParseLibrary(File.ReadAllText(TestPaths.StarterLibrary));

        private CardCollection Reload()
        {
            _store.Save(_collection.ToSave());
            return new CardCollection(Shipped(), _store.Load(out _));
        }

        private static ForgedCard Forge(ForgeRequest request, FakeAiServer server, int seed = 1) =>
            new CardPlanner(new HttpClient(server), new Random(seed))
                .Forge(request, new AiSettings(), new List<Archetype>(), null, CancellationToken.None).GetAwaiter().GetResult();

        private static ForgedCard Forge(ForgeRequest request, string answer, int seed = 1) => Forge(request, new FakeAiServer().AnswerAsOllama(answer), seed);

        private static RaceSpec Race(string key, string name, params string[] tags) => new RaceSpec { Key = key, Name = name, ArtTags = tags };

        // ── 새 종족 ──────────────────────────────────────────────

        [Test]
        public void A_named_race_is_founded_with_the_card_and_kept_with_it()
        {
            var server = new FakeAiServer().AnswerAsOllama(LavaBrute);
            var forged = Forge(new ForgeRequest { NewRace = "용암족", Concept = "화산의 싸움꾼" }, server);
            StringAssert.Contains("newRace", server.Bodies[0]);
            Assert.AreEqual("magma_kin", forged.NewRace.Key);
            Assert.AreEqual("용암족", forged.NewRace.Name);
            CollectionAssert.AreEqual(new[] { "molten skin", "lava cracks", "glowing veins" }, forged.NewRace.ArtTags);
            CollectionAssert.AreEqual(new[] { "magma_kin" }, forged.Card.Races);
            CollectionAssert.Contains(ArtPrompt.Scenery(forged, ForgeFlavor.None, new Random(1)), "lava cracks", "아직 저장하지 않은 종족도 그림에 나와야 한다");
            Assert.IsEmpty(_collection.CustomRaces);

            Assert.IsTrue(_collection.Keep(forged));
            var reloaded = Reload();
            Assert.AreEqual("용암족", reloaded.CustomRaces.Single().Name);
            CollectionAssert.AreEqual(forged.NewRace.ArtTags, reloaded.CustomRaces.Single().ArtTags);

            reloaded.Delete(reloaded.Find(forged.Card.Id));
            Assert.IsEmpty(reloaded.CustomRaces, "쓰는 카드가 없어진 종족은 자리를 비운다");
        }

        [Test]
        public void A_later_pack_card_brings_the_race_of_a_card_left_behind()
        {
            var lava = Race("magma_kin", "용암족", "molten skin");
            var card = new Card { Id = "grown", Name = "다 자란 용암", Races = new List<string> { "magma_kin" }, Skill = new Skill() };
            _collection.Acquire(card, null, out _, new[] { null, lava, Race("coral", "산호족", "coral skin") });
            CollectionAssert.AreEqual(new[] { "magma_kin" }, _collection.CustomRaces.Select(r => r.Key));
        }

        [Test]
        public void A_known_custom_race_is_offered_and_accepted()
        {
            var server = new FakeAiServer().AnswerAsOllama(LavaBrute.Replace("\"newRace\"", "\"races\":[\"magma_kin\"],\"ignored\""));
            var forged = Forge(new ForgeRequest { Concept = "화산의 싸움꾼", CustomRaces = new[] { Race("magma_kin", "용암족", "molten skin") } }, server);
            StringAssert.Contains("magma_kin(용암족)", server.Bodies[0]);
            CollectionAssert.AreEqual(new[] { "magma_kin" }, forged.Card.Races);
            Assert.IsNull(forged.NewRace);
        }

        [Test]
        public void A_race_that_already_exists_is_used_instead()
        {
            var notes = new List<string>();
            var scales = Race("drake", "비늘 무리", "dragon horns", "dragon tail", "scales", "wings");
            Assert.AreEqual("dragon", Races.Create(scales, null, null, notes).Key);
            Assert.AreEqual("human", Races.Create(Race("people", "인간족", "crown"), null, null, notes).Key);
            Assert.AreEqual(2, notes.Count);
            Assert.AreEqual("drake", Races.Create(scales, "비늘 무리", null, notes).Key, "사람이 이름을 적었으면 생김새가 비슷해도 만든다");
            Assert.AreEqual("dragon_2", Races.Create(Race("dragon", "?", "coral skin"), "산호족", null, notes).Key);
            Assert.AreEqual("race", Races.Create(Race("산호", "산호족", "coral skin"), null, null, notes).Key);
            Assert.IsNull(Races.Create(Race("coral", "산호족", "산호 피부", "1girl"), null, null, notes));
            Assert.IsNull(Races.Create(null, "산호족", null, notes));
        }

        [Test]
        public void Races_stop_growing_at_the_limit()
        {
            var custom = Enumerable.Range(0, Races.MaxKinds - Races.All.Count).Select(i => Race("kin" + i, "무리" + (char)('가' + i * 28), "tag" + i)).ToList();
            var notes = new List<string>();
            var made = Races.Create(Race("coral", "산호족", "coral skin", "tag3"), "산호족", custom, notes);
            Assert.AreEqual("kin3", made.Key);
            Assert.AreEqual(1, notes.Count);
            for (int seed = 0; seed < 300; seed++)
                Assert.IsFalse(DesignBrief.Roll(new ForgeRequest { CustomRaces = custom }, false, new Random(seed)).FoundsRace);
        }

        [Test]
        public void New_races_are_rolled_sometimes_and_only_for_units_without_a_concept()
        {
            int Founded(ForgeRequest request) => Enumerable.Range(0, 2000).Count(seed => DesignBrief.Roll(request, false, new Random(seed)).FoundsRace);
            Assert.That(Founded(new ForgeRequest()), Is.InRange(220, 380));
            Assert.AreEqual(0, Founded(new ForgeRequest { Concept = "늙은 드래곤" }));
            Assert.AreEqual(0, Founded(new ForgeRequest { CardType = CardTypes.Structure, NewRace = "용암족" }));
            Assert.AreEqual(0, Founded(new ForgeRequest { EvolvesTo = new Card { Name = "왕", Rarity = "rare", Cost = 4, Races = new List<string> { "beast" }, Skill = new Skill() } }));
        }

        [Test]
        public void An_empty_race_is_asked_for_again_and_then_given_up()
        {
            var server = new FakeAiServer().AnswerAsOllama("{\"name\":\"용암 투사\",\"element\":\"fire\",\"races\":[\"beast\"],\"attack\":8,\"skill\":{\"damage\":9}}")
                .AnswerAsOllama("{\"name\":\"용암 투사\",\"element\":\"fire\",\"races\":[\"beast\"],\"attack\":8,\"skill\":{\"damage\":9}}");
            var forged = Forge(new ForgeRequest { NewRace = "용암족" }, server);
            Assert.AreEqual(2, server.Bodies.Count);
            Assert.IsNull(forged.NewRace);
            CollectionAssert.AreEqual(new[] { "beast" }, forged.Card.Races);
            Assert.IsTrue(forged.Notes.Any(n => n.Contains("새 종족")));
        }

        // ── 가루 ─────────────────────────────────────────────────

        private const string Greedy = "{\"name\":\"탐욕의 창\",\"element\":\"fire\",\"visualSeeds\":\"spear\",\"skill\":{\"name\":\"꿰뚫기\",\"damage\":22,\"targetScope\":\"all\","
            + "\"drawCards\":2,\"shield\":14,\"pierceShield\":true}}";

        private static ForgeRequest GreedyRequest(bool over, int? cost = 1) => new ForgeRequest
        {
            CardType = CardTypes.Spell, Rarity = "epic", Cost = cost, AllowOverBudget = over, Concept = "모두 꿰뚫는 창",
        };

        [Test]
        public void Over_budget_cards_keep_everything_and_owe_dust()
        {
            var trimmed = Forge(GreedyRequest(over: false), Greedy).Card;
            Assert.AreEqual(0, Dust.PriceOf(trimmed));
            var card = Forge(GreedyRequest(over: true), Greedy).Card;
            Assert.AreEqual((1, 22, 14, 2, true, "all"), (card.Cost, card.Skill.Damage, card.Skill.Shield, card.Skill.DrawCards, card.Skill.PierceShield, card.Skill.TargetScope));
            Assert.AreEqual(PowerBudget.Used(card) - PowerBudget.Allowed(card.Rarity, card.Cost, card.CardType), card.PowerDebt, 0.01);
            Assert.AreEqual((int)Math.Ceiling(card.PowerDebt * 4), Dust.PriceOf(card));
            Assert.Greater(Dust.PriceOf(card), 0);
            Assert.AreEqual(SkillText.Describe(card), card.Skill.Description);
        }

        [Test]
        public void Free_mana_is_raised_before_dust_is_owed()
        {
            var locked = Forge(GreedyRequest(over: true), Greedy).Card;
            var free = Forge(GreedyRequest(over: true, cost: null), Greedy).Card;
            Assert.Greater(free.Cost, locked.Cost);
            Assert.Less(free.PowerDebt, locked.PowerDebt);
        }

        [Test]
        public void Over_budget_does_not_open_effects_above_the_rarity()
        {
            var request = GreedyRequest(over: true);
            request.Rarity = "common";
            var card = Forge(request, Greedy).Card;
            Assert.AreEqual((0, false), (card.Skill.DrawCards, card.Skill.PierceShield));
            Assert.LessOrEqual(card.Skill.Damage, RarityRules.Get("common").Damage.Max);
        }

        [Test]
        public void A_modest_card_costs_no_dust_even_when_allowed()
        {
            var request = new ForgeRequest { CardType = CardTypes.Spell, Rarity = "rare", Cost = 5, AllowOverBudget = true, EffectRequest = "피해" };
            Assert.AreEqual(0, Forge(request, "{\"name\":\"작은 불씨\",\"element\":\"fire\",\"skill\":{\"damage\":10}}").Card.PowerDebt);
        }

        [Test]
        public void Keeping_an_over_budget_card_spends_dust()
        {
            var forged = Forge(GreedyRequest(over: true), Greedy);
            int price = Dust.PriceOf(forged.Card), before = _collection.Cards.Count;
            Assert.IsFalse(_collection.Keep(forged));
            StringAssert.Contains(price.ToString(), _collection.CanKeep(forged).Reason);
            Assert.AreEqual((before, 0), (_collection.Cards.Count, _collection.Dust));

            var full = _collection.Cards.First();
            while (_collection.Acquire(full, null, out full) != Acquired.Full) { }
            Assert.AreEqual(Dust.ValueOf(full.Rarity), _collection.Dust);
            while (_collection.Dust < price) _collection.Acquire(full, null, out _);
            int had = _collection.Dust;
            Assert.IsTrue(_collection.Keep(forged));
            var reloaded = Reload();
            Assert.AreEqual(had - price, reloaded.Dust);
            Assert.AreEqual(forged.Card.PowerDebt, reloaded.Find(forged.Card.Id).PowerDebt);
            Assert.AreEqual(22, reloaded.Find(forged.Card.Id).Skill.Damage);
        }

        [Test]
        public void Duels_bring_over_budget_cards_back_to_the_budget()
        {
            var card = Forge(GreedyRequest(over: true), Greedy).Card;
            var admitted = new Duelist { Deck = Enumerable.Range(0, Duelist.MinDeckSize).Select(i => { var c = card.Clone(); c.Id += i; return c; }).ToList() }.Admit("a");
            foreach (var c in admitted.Deck)
            {
                Assert.AreEqual(0, c.PowerDebt);
                Assert.LessOrEqual(PowerBudget.Used(c), PowerBudget.Allowed(c.Rarity, c.Cost, c.CardType));
            }
            Assert.AreEqual(22, card.Skill.Damage, "내 보관함의 카드는 그대로다");
        }

        // ── 미구현 효과 장부 ─────────────────────────────────────

        private const string Dreamer = "{\"name\":\"꿈꾸는 자\",\"element\":\"dark\",\"visualSeeds\":\"dreamer\",\"attack\":8,\"defense\":4,\"hp\":16,"
            + "\"proposedEffects\":[{\"name\":\"stealCard\",\"description\":\"상대 손패를 한 장 가져온다\"},{\"name\":\"damage\",\"description\":\"이미 있다\"}],"
            + "\"skill\":{\"name\":\"악몽\",\"damage\":9,\"mindControl\":1,\"banish\":0,\"duration\":2,\"type\":\"attack\",\"burn\":{\"duration\":2},"
            + "\"activated\":{\"name\":\"속삭임\",\"foeSleep\":true}}}";

        [Test]
        public void Effects_the_game_lacks_are_collected_and_left_off_the_card()
        {
            var forged = Forge(new ForgeRequest { Concept = "악몽을 먹는 자", EffectRequest = "피해" }, Dreamer);
            CollectionAssert.AreEquivalent(new[] { "stealCard", "mindControl", "foeSleep" }, forged.Ideas.Select(i => i.Name));
            var stolen = forged.Ideas.Single(i => i.Name == "stealCard");
            Assert.AreEqual((EffectIdea.Proposed, "상대 손패를 한 장 가져온다"), (stolen.Source, stolen.Note));
            var control = forged.Ideas.Single(i => i.Name == "mindControl");
            Assert.AreEqual((EffectIdea.UnknownField, "1"), (control.Source, control.Value));
            Assert.Greater(forged.Card.Skill.Damage, 0);
        }

        [Test]
        public void The_first_answer_keeps_its_ideas_when_asked_again()
        {
            var server = new FakeAiServer().AnswerAsOllama("{\"name\":\"꿈\",\"element\":\"dark\",\"skill\":{\"mindControl\":1}}").AnswerAsOllama(LavaBrute);
            CollectionAssert.Contains(Forge(new ForgeRequest { Concept = "꿈" }, server).Ideas.Select(i => i.Name).ToList(), "mindControl");
        }

        [Test]
        public void The_ledger_counts_repeats_and_survives_a_restart()
        {
            var steal = new EffectIdea { Name = "stealCard", Note = "가져온다" };
            Assert.IsTrue(_store.RecordIdeas(new[] { steal, new EffectIdea { Name = "banish", Source = EffectIdea.UnknownField, Value = "1" } }, "꿈꾸는 자"));
            Assert.IsTrue(_store.RecordIdeas(new[] { new EffectIdea { Name = "Steal Card", Source = EffectIdea.UnknownField } }, "도둑"));
            var entries = _store.LoadLedger().Entries;
            CollectionAssert.AreEqual(new[] { ("stealcard", 2), ("banish", 1) }, entries.Select(e => (e.Key, e.Count)));
            Assert.AreEqual("stealCard", entries[0].Label);
            CollectionAssert.AreEqual(new[] { "꿈꾸는 자", "도둑" }, entries[0].Samples.Select(s => s.Card));
            CollectionAssert.AreEqual(new[] { "proposed", "unknownField" }, entries[0].Sources);
            StringAssert.IsMatch(@"^\d{4}-\d\d-\d\dT\d\d:\d\d:\d\d\.\d{3}Z$", entries[0].LastSeen);

            var ledger = _store.LoadLedger();
            ledger.Remove("stealcard");
            _store.SaveLedger(ledger);
            Assert.AreEqual("banish", _store.LoadLedger().Entries.Single().Key);
        }

        [Test]
        public void The_ledger_reads_the_web_file()
        {
            Directory.CreateDirectory(_folder);
            File.Copy(TestPaths.WebEffectRequests, Path.Combine(_folder, "effect-requests.json"));
            var entries = _store.LoadLedger().Entries;
            Assert.IsNotEmpty(entries);
            Assert.IsTrue(entries.All(e => e.Count > 0 && e.Label.Length > 0 && e.LastSeen.EndsWith("Z")));
        }

        [Test]
        public void A_broken_ledger_is_set_aside()
        {
            Directory.CreateDirectory(_folder);
            File.WriteAllText(Path.Combine(_folder, "effect-requests.json"), "{ 깨짐");
            Assert.IsTrue(_store.RecordIdeas(new[] { new EffectIdea { Name = "banish" } }, "카드"));
            Assert.AreEqual(1, _store.LoadLedger().Entries.Count);
            Assert.AreEqual(1, Directory.GetFiles(_folder, "*.broken").Length);
        }

        [Test]
        public void LongIdeasEndWithAnEllipsis()
        {
            var ledger = new EffectLedger();
            ledger.Record(new EffectIdea { Name = new string('a', 80), Note = new string('b', 200) }, "카드", DateTime.UtcNow);
            var entry = ledger.Entries.Single();
            Assert.AreEqual(new string('a', 59) + "…", entry.Label);
            Assert.AreEqual(new string('b', 159) + "…", entry.Samples.Single().Note);
        }

        [Test]
        public void A_full_ledger_drops_the_least_wanted()
        {
            var ledger = new EffectLedger();
            var now = new DateTime(2026, 1, 1, 0, 0, 0, DateTimeKind.Utc);
            ledger.Record(new EffectIdea { Name = "popular" }, "", now);
            ledger.Record(new EffectIdea { Name = "popular" }, "", now);
            for (int i = 0; i < EffectLedger.MaxEntries; i++) ledger.Record(new EffectIdea { Name = "idea" + i }, "", now.AddMinutes(i));
            var keys = ledger.Entries.Select(e => e.Key).ToList();
            Assert.AreEqual(EffectLedger.MaxEntries, keys.Count);
            CollectionAssert.Contains(keys, "popular");
            CollectionAssert.DoesNotContain(keys, "idea0");
            CollectionAssert.Contains(keys, "idea" + (EffectLedger.MaxEntries - 1));
        }

        [Test]
        public void Only_large_models_are_asked_for_ideas()
        {
            string Sent(ForgeRequest request, bool large) => ForgePrompt.System(DesignBrief.Roll(request, large, new Random(1)), new Archetype[0], large);
            StringAssert.DoesNotContain("proposedEffects", Sent(new ForgeRequest { AsksForIdea = true, Concept = "꿈" }, false));
            StringAssert.Contains("효과를 하나 적는다", Sent(new ForgeRequest { AsksForIdea = true }, true));
            StringAssert.Contains("proposedEffects", Sent(new ForgeRequest { EffectRequest = "상대 카드를 훔친다" }, true));
            StringAssert.DoesNotContain("proposedEffects", Sent(new ForgeRequest(), true));
        }
    }
}
