using System;
using System.IO;
using System.Linq;
using System.Net.Http;
using System.Threading;
using NovelDuelist.Core;
using NovelDuelist.Data;
using NUnit.Framework;

namespace NovelDuelist.Tests
{
    public class BossForgeTests
    {
        private const string Good = "{\"name\":\"서리 마녀 엘리시아\",\"title\":\"Frost Witch\",\"element\":\"water\",\"sex\":\"female\","
            + "\"dialogueOnStart\":\"얼어붙어라.\",\"dialogueLowHp\":\"아직 끝나지 않았다!\","
            + "\"visualSeeds\":[\"towering witch\",\"ice crown\"],\"place\":\"frozen throne room\",\"pose\":\"from below\"}";

        private FakeAiServer _server;

        [SetUp]
        public void SetUp() => _server = new FakeAiServer();

        private ForgedBoss Forge(BossRequest request = null, int seed = 1) =>
            new BossPlanner(new HttpClient(_server), new Random(seed))
                .Forge(request ?? new BossRequest { Concept = "얼음 마녀" }, new AiSettings(), null, CancellationToken.None).GetAwaiter().GetResult();

        private ForgedBoss Blank(BossRequest request, int seed = 1) => new BossPlanner(new HttpClient(_server), new Random(seed)).WithoutAi(request);

        private static CardLibrary Shipped() => CardJson.ParseLibrary(File.ReadAllText(TestPaths.StarterLibrary));

        // ── 기획 ─────────────────────────────────────────────────

        [Test]
        public void The_answer_becomes_a_boss()
        {
            _server.AnswerAsOllama(Good);
            var forged = Forge(new BossRequest { Concept = "얼음 마녀", Style = BossStyle.Get("tactician") });
            var boss = forged.Boss;
            Assert.AreEqual("서리 마녀 엘리시아", boss.Name);
            Assert.AreEqual("Frost Witch", boss.Title);
            Assert.AreEqual("water", boss.Element);
            Assert.AreEqual("얼어붙어라.", boss.DialogueOnStart);
            Assert.AreEqual("아직 끝나지 않았다!", boss.DialogueLowHp);
            Assert.AreEqual(BossStyle.Get("tactician").Shield, boss.Shield);
            StringAssert.StartsWith("custom-boss-", boss.Id);
            Assert.AreEqual("towering witch, ice crown", forged.ArtSubject.ArtSeeds);
            Assert.AreEqual(BodySex.Female, forged.ArtSubject.Card.Sex);
            Assert.AreEqual(1, _server.Requests.Count);
        }

        [Test]
        public void Health_comes_from_the_style_and_not_from_the_ai()
        {
            foreach (var style in BossStyle.All)
                for (int seed = 0; seed < 30; seed++)
                {
                    _server.AnswerAsOllama(Good.Replace("\"title\"", "\"maxHp\":9999,\"shield\":999,\"title\""));
                    var boss = Forge(new BossRequest { Style = style }, seed).Boss;
                    Assert.That(boss.MaxHp, Is.InRange(style.Hp.Min, style.Hp.Max));
                    Assert.AreEqual(0, boss.MaxHp % BossForge.HpStep);
                    Assert.AreEqual(style.Shield, boss.Shield);
                }
        }

        [Test]
        public void An_empty_field_is_asked_for_once_more()
        {
            _server.AnswerAsOllama(Good.Replace("아직 끝나지 않았다!", "")).AnswerAsOllama(Good);
            Assert.AreEqual("아직 끝나지 않았다!", Forge().Boss.DialogueLowHp);
            Assert.AreEqual(2, _server.Requests.Count);
            StringAssert.Contains("dialogueLowHp가 비어 있다", (string)_server.LastBody.SelectToken("messages[1].content"));
        }

        [Test]
        public void A_worse_second_answer_is_dropped()
        {
            _server.AnswerAsOllama(Good.Replace("아직 끝나지 않았다!", "")).AnswerAsOllama("{\"name\":\"무명\"}");
            var boss = Forge().Boss;
            Assert.AreEqual("서리 마녀 엘리시아", boss.Name);
            Assert.IsNotEmpty(boss.DialogueLowHp);
        }

        [Test]
        public void Two_unreadable_answers_fail_with_a_reason()
        {
            _server.AnswerAsOllama("모르겠습니다").AnswerAsOllama("역시 모르겠습니다");
            StringAssert.Contains("보스를 읽지 못했습니다", Assert.Throws<AiException>(() => Forge()).Message);
        }

        [TestCase("기획했습니다.\n{0}\n마음에 드시나요, 아니면 바꿀까요?")]
        [TestCase("{{\"boss\":{0}}}")]
        public void Words_or_a_wrapper_around_the_boss_do_not_matter(string around)
        {
            _server.AnswerAsOllama(string.Format(around, Good));
            var boss = Forge().Boss;
            Assert.AreEqual("서리 마녀 엘리시아", boss.Name);
            Assert.AreEqual("아직 끝나지 않았다!", boss.DialogueLowHp);
            Assert.AreEqual(1, _server.Requests.Count);
        }

        [Test]
        public void What_the_player_chose_wins()
        {
            _server.AnswerAsOllama(Good);
            var boss = Forge(new BossRequest { Name = "백야의 여왕", Element = "holy" }).Boss;
            Assert.AreEqual("백야의 여왕", boss.Name);
            Assert.AreEqual("holy", boss.Element);
            string system = (string)_server.LastBody.SelectToken("messages[0].content");
            StringAssert.Contains("\"element\": \"holy\"", system);
            StringAssert.Contains("모두 성인이다", system);
        }

        [Test]
        public void A_flavor_directive_reaches_the_ai()
        {
            _server.AnswerAsOllama(Good);
            Forge(new BossRequest { Flavor = new ForgeFlavor { Directive = "바다 이야기로 꾸민다." } });
            StringAssert.Contains("바다 이야기로 꾸민다.", (string)_server.LastBody.SelectToken("messages[0].content"));
        }

        [Test]
        public void Markup_and_long_text_are_cleaned()
        {
            _server.AnswerAsOllama(Good.Replace("서리 마녀 엘리시아", "<b>끝없는 겨울을 부르는 서리 마녀 엘리시아</b>").Replace("얼어붙어라.", "<size=90>" + new string('가', 200)));
            var forged = Forge();
            Assert.LessOrEqual(forged.Boss.Name.Length, CardNaming.MaxLength);
            StringAssert.EndsWith("엘리시아", forged.Boss.Name);
            StringAssert.StartsWith("가", forged.Boss.DialogueOnStart);
            Assert.LessOrEqual(forged.Boss.DialogueOnStart.Length, BossForge.MaxDialogueLength);
            StringAssert.DoesNotContain("<", forged.Boss.Name + forged.Boss.DialogueOnStart);
            Assert.AreEqual(1, forged.Notes.Count);
        }

        // ── AI 없이, 카드군 ──────────────────────────────────────

        [Test]
        public void A_boss_can_be_made_without_the_ai()
        {
            var forged = Blank(new BossRequest { Element = "dark" });
            Assert.IsNotNull(BossForge.Admit(forged.Boss));
            Assert.IsNotEmpty(forged.Boss.DialogueOnStart);
            Assert.IsNotEmpty(forged.Boss.DialogueLowHp);
            Assert.AreEqual(BodySex.None, forged.ArtSubject.Card.Sex);
            Assert.AreEqual(0, _server.Requests.Count);
        }

        [Test]
        public void A_theme_sets_the_element_and_the_deck()
        {
            var library = Shipped();
            var theme = library.Archetypes.First(a => a.Id == "theme_crystal_beasts");
            foreach (var card in library.Cards.Where(c => string.IsNullOrEmpty(c.ThemeId)).Take(BattleRules.BossDeckMinThemeCards)) card.ThemeId = theme.Id;
            for (int seed = 0; seed < 20; seed++)
            {
                var boss = Blank(new BossRequest { Archetype = theme }, seed).Boss;
                Assert.AreEqual(theme.Id, boss.ThemeId);
                CollectionAssert.Contains(theme.Elements, boss.Element);
                var battle = new BattleEngine(library, library.Cards.Take(8), boss, (uint)seed + 1);
                var themed = battle.Boss.Deck.Concat(battle.Boss.Hand).Where(c => !string.IsNullOrEmpty(c.ThemeId)).ToList();
                Assert.IsNotEmpty(themed);
                Assert.IsTrue(themed.Where(c => library.Cards.Any(own => own.Id == c.Id)).All(c => c.ThemeId == theme.Id));
            }
        }

        [Test]
        public void The_art_prompt_shows_one_boss()
        {
            _server.AnswerAsOllama(Good);
            var forged = Forge();
            // 이제부터 서버에 답이 없으므로 TIPO 없이 정해 둔 태그로 짓는다.
            var draft = new ArtPlanner(new HttpClient(_server), new Random(1))
                .Write(forged.ArtSubject, "얼음 마녀", new AiSettings { ArtStyle = "oil" }, ForgeFlavor.None, CancellationToken.None).GetAwaiter().GetResult();
            StringAssert.Contains("1girl, solo, frozen throne room, from below, towering witch, ice crown", draft.Prompt);
        }

        // ── 저장 ─────────────────────────────────────────────────

        [Test]
        public void Forged_bosses_survive_saving_and_can_be_deleted()
        {
            string folder = Path.Combine(Path.GetTempPath(), "nd-" + Guid.NewGuid().ToString("N"));
            try
            {
                var store = new CollectionStore(folder);
                var collection = new CardCollection(Shipped());
                BossDefinition first = Blank(new BossRequest { Name = "첫째" }).Boss, second = Blank(new BossRequest { Name = "둘째" }).Boss;
                Assert.IsTrue(collection.AddBoss(first));
                Assert.IsTrue(collection.AddBoss(second));
                store.Save(collection.ToSave());

                var loaded = new CardCollection(Shipped(), store.Load(out _));
                CollectionAssert.AreEqual(new[] { "둘째", "첫째" }, loaded.ForgedBosses.Select(b => b.Name));
                Assert.AreEqual(second.MaxHp, loaded.ForgedBosses[0].MaxHp);
                Assert.AreEqual(second.DialogueLowHp, loaded.ForgedBosses[0].DialogueLowHp);

                Assert.IsTrue(loaded.DeleteBoss(loaded.ForgedBosses[0]));
                Assert.AreEqual("첫째", loaded.ForgedBosses.Single().Name);
                Assert.IsFalse(loaded.DeleteBoss(Shipped().Bosses[0]));
            }
            finally
            {
                if (Directory.Exists(folder)) Directory.Delete(folder, true);
            }
        }

        [Test]
        public void Values_the_player_edited_stay_in_range()
        {
            var collection = new CardCollection(Shipped());
            var boss = Blank(new BossRequest()).Boss;
            boss.MaxHp = 99999;
            boss.Shield = -5;
            Assert.IsTrue(collection.AddBoss(boss));
            Assert.AreEqual(BossForge.MaxHp, boss.MaxHp);
            Assert.AreEqual(0, boss.Shield);

            boss.Name = "바뀐 이름";
            Assert.IsTrue(collection.AddBoss(boss));
            Assert.AreEqual("바뀐 이름", collection.ForgedBosses.Single().Name);

            var nameless = Blank(new BossRequest()).Boss;
            nameless.Name = " ";
            Assert.IsFalse(collection.AddBoss(nameless));
            Assert.AreEqual(1, collection.ForgedBosses.Count);
        }

        [Test]
        public void Broken_bosses_in_a_save_are_left_out()
        {
            var save = new CollectionSave
            {
                Bosses = { null, new BossDefinition { Id = "a", Name = "속성 없음" }, new BossDefinition { Id = "b", Name = "멀쩡함", Element = "fire", MaxHp = 100 } },
            };
            Assert.AreEqual("멀쩡함", new CardCollection(Shipped(), save).ForgedBosses.Single().Name);
        }
    }
}
