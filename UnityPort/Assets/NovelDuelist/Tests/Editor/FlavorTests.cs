using System;
using System.Collections.Generic;
using System.IO;
using System.Linq;
using NovelDuelist.Core;
using NovelDuelist.Data;
using NUnit.Framework;

namespace NovelDuelist.Tests
{
    public class FlavorTests
    {
        private static FlavorPack Pack() => new FlavorPack
        {
            Label = "바다 팩",
            StatusNames = new Dictionary<string, string> { ["burn"] = "햇볕" },
            Terms = new List<string[]> { new[] { "방어막", "조개껍데기" }, new[] { "방어막 관통", "조개 까기" }, new[] { "피해", "물살" } },
            Elements = new Dictionary<string, FlavorPack.Names> { ["water"] = new FlavorPack.Names { Name = "바다" } },
            Bosses = new Dictionary<string, FlavorPack.Names> { ["boss-1"] = new FlavorPack.Names { Name = "문어 대왕" } },
        };

        private const string RulePack = "{\"label\":\"바다 팩\",\"statusNames\":{\"charm\":\"인어의 노래\"},\"rules\":{"
            + "\"statusEffects\":{\"tide\":{\"name\":\"밀물\",\"defaultValue\":5,\"bonusOnHit\":true,\"damageTakenMultiplier\":1.3},"
            + "\"burn\":{\"name\":\"가짜\",\"defaultValue\":99},\"빈칸\":null},"
            + "\"statusTweaks\":{\"charm\":{\"forcedTarget\":\"oppositeRole\",\"defaultValue\":99,\"onHitGain\":{\"type\":\"tide\"}},\"없는것\":{}},"
            + "\"cycles\":{\"gestation\":{\"payoff\":{\"tokenName\":\"새끼 거북\",\"element\":\"water\",\"hp\":9}}}},"
            + "\"forge\":{\"directive\":\"바다 이야기로 짓는다.\",\"rating\":\"deep\",\"positive\":[\"underwater\"],\"negative\":[\"desert\"],"
            + "\"unsafePositive\":[\"rusty_anchor\",\"shark\"],\"races\":{\"human\":{\"name\":\"선원\",\"tags\":[\"sailor\"]}}}}";

        private static FlavorPack Rules() => CardJson.Parse<FlavorPack>(RulePack);

        [TearDown]
        public void DropPackRules() => StatusCatalog.Use(null);

        [TestCase("적 1체에 10 피해를 주고 방어막을 얻는다.", "적 1체에 10 물살을 주고 조개껍데기를 얻는다.")]
        [TestCase("방어막 관통", "조개 까기")]
        [TestCase("화상 3턴", "햇볕 3턴")]
        [TestCase("물 속성으로 변경, 결정타는 물론", "바다 속성으로 변경, 결정타는 물론")]
        [TestCase("[피해를 삼킨 자]에게 3 피해", "[피해를 삼킨 자]에게 3 물살")]
        [TestCase("드래곤이 방어막", "드래곤이 조개껍데기")]
        public void WordsAreSwappedWithTheRightParticle(string before, string after) => Assert.AreEqual(after, Pack().Text(before));

        [Test]
        public void DisabledOrEmptyPackChangesNothing()
        {
            var pack = Pack();
            pack.Disabled = true;
            Assert.AreEqual("방어막", pack.Text("방어막"));
            Assert.AreEqual("물", pack.ElementName("water"));
            Assert.AreEqual("방어막", FlavorPack.None.Text("방어막"));
        }

        [Test]
        public void BossIsRenamedButKeepsWhatThePackDoesNotSay()
        {
            var bosses = CardJson.ParseLibrary(File.ReadAllText(TestPaths.StarterLibrary)).Bosses;
            string line = bosses[0].DialogueOnStart;
            Pack().Rename(bosses);
            Assert.AreEqual("문어 대왕", bosses[0].Name);
            Assert.AreEqual(line, bosses[0].DialogueOnStart);
        }

        [Test]
        public void SwitchedOffPackStaysOffAfterSaving()
        {
            string folder = Path.Combine(Path.GetTempPath(), Path.GetRandomFileName());
            try
            {
                var store = new FlavorStore(folder);
                Assert.IsNull(store.Load());
                var pack = Pack();
                pack.Disabled = true;
                store.Save(pack);
                var loaded = store.Load();
                Assert.IsTrue(loaded.Disabled);
                loaded.Disabled = false;
                Assert.AreEqual("조개껍데기", loaded.Text("방어막"));
            }
            finally
            {
                Directory.Delete(folder, true);
            }
        }

        /// <summary>팩은 사람이 손으로 적는 파일이다. 빈칸이나 엉뚱한 모양이 섞여도 나머지는 써야 한다.</summary>
        [Test]
        public void MalformedEntriesAreSkipped()
        {
            var pack = CardJson.Parse<FlavorPack>(
                "{\"terms\":[[\"피해\"],null,[\"\",\"빈칸\"],[\"마나\",\"물방울\"]],\"statusNames\":{\"없는것\":\"무엇\"},\"elements\":{\"water\":null}}");
            Assert.AreEqual("피해 물방울", pack.Text("피해 마나"));
            Assert.AreEqual("물", pack.ElementName("water"));
        }

        [Test]
        public void ExportCarriesThePack()
        {
            var file = WebExport.Parse("{\"format\":\"novel-duelist-unity\",\"version\":1,\"flavor\":{\"label\":\"바다 팩\",\"terms\":[[\"마나\",\"물방울\"]]}}");
            Assert.AreEqual("물방울 3", file.Flavor.Text("마나 3"));
        }

        // ── 상태이상 규칙 ────────────────────────────────────────

        [Test]
        public void PackAddsAndChangesStatusesUntilItIsDropped()
        {
            StatusCatalog.Use(Rules().ActiveRules);
            Assert.AreEqual(1.3, StatusCatalog.Get("tide").DamageTakenMultiplier);
            Assert.AreEqual(StatusSpec.ToOtherSex, StatusCatalog.Get("charm").ForcedTarget);
            Assert.AreEqual("tide", StatusCatalog.Get("charm").OnHitGain.Type);
            var birth = StatusCycle.Get("gestation");
            Assert.AreEqual(("새끼 거북", "water", 6, 9), (birth.TokenName, birth.Element, birth.Attack, birth.Hp));

            StatusCatalog.Use(null);
            Assert.IsNull(StatusCatalog.Get("tide"));
            Assert.AreEqual(StatusSpec.ToSource, StatusCatalog.Get("charm").ForcedTarget);
            Assert.AreEqual("기생체", StatusCycle.Get("gestation").TokenName);
        }

        [Test]
        public void PackCannotChangeTheNumbersOfTheBaseGame()
        {
            StatusCatalog.Use(Rules().ActiveRules);
            Assert.AreEqual(6, StatusCatalog.Get("burn").DefaultValue);
            Assert.AreEqual(2, StatusCatalog.Get("charm").DefaultValue);
        }

        [Test]
        public void SwitchedOffPackHasNoRulesAndNoForgeSettings()
        {
            var pack = Rules();
            pack.Disabled = true;
            Assert.IsNull(pack.ActiveRules);
            Assert.AreSame(ForgeFlavor.None, pack.ActiveForge);
        }

        [TestCase("\"flavor\":" + RulePack + ",", true)]
        [TestCase("", false)]
        public void ImportKeepsPackStatusesOnlyWithTheirPack(string flavor, bool kept)
        {
            var file = WebExport.Parse("{\"format\":\"novel-duelist-unity\",\"version\":1," + flavor
                + "\"cards\":[{\"id\":\"a\",\"name\":\"해일\",\"cardType\":\"spell\",\"skill\":{\"statusEffect\":{\"type\":\"tide\",\"duration\":2}}}]}");
            Assert.AreEqual(kept, file.Cards[0].Skill.HasStatus);
            Assert.AreEqual(kept ? 0 : 1, file.TrimmedCards.Count);
        }

        /// <summary>팩을 끄면 그 팩의 상태이상을 가진 카드가 남는다. 이름 없는 상태이상을 적지 않는다.</summary>
        [Test]
        public void CardTextSkipsStatusesOfAPackThatIsOff()
        {
            var card = new Card { Skill = new Skill { Damage = 5, StatusEffect = new SkillStatus { Type = "tide", Duration = 2 } } };
            StringAssert.DoesNotContain("턴", SkillText.Describe(card));
            StatusCatalog.Use(Rules().ActiveRules);
            StringAssert.Contains("밀물", SkillText.Describe(card));
        }

        // ── 카드 연성 ────────────────────────────────────────────

        [Test]
        public void PackSpeaksToTheCardDesigner()
        {
            var pack = Rules();
            StatusCatalog.Use(pack.ActiveRules);
            var request = new ForgeRequest { CardType = CardTypes.Spell, Rarity = "epic", Flavor = pack.ActiveForge };
            var prompts = Enumerable.Range(0, 20)
                .Select(seed => ForgePrompt.System(DesignBrief.Roll(request, true, new Random(seed)), new Archetype[0], true)).ToList();
            Assert.IsTrue(prompts.All(p => p.TrimEnd().EndsWith("바다 이야기로 짓는다.", StringComparison.Ordinal)));
            Assert.IsTrue(prompts.Any(p => p.Contains("tide(밀물)") && p.Contains("charm(인어의 노래)")));
        }

        [Test]
        public void EffectAskedByItsNewNameMustBeInThePlan()
        {
            var pack = Rules();
            StatusCatalog.Use(pack.ActiveRules);
            var brief = DesignBrief.Roll(new ForgeRequest { EffectRequest = "인어의 노래와 밀물", Flavor = pack.ActiveForge }, true, new Random(1));
            string problem = PlanReview.FindProblems(new CardPlan { Card = new Card { Name = "가", Skill = new Skill() } }, brief).Single();
            StringAssert.Contains("charm", problem);
            StringAssert.Contains("tide", problem);
        }

        [Test]
        public void PackTagsComeRightAfterTheStyle()
        {
            var card = new Card { CardType = CardTypes.Unit, Element = "water", Sex = BodySex.Male, Races = new List<string> { "human" } };
            var flavor = Rules().ActiveForge;
            var scenery = ArtPrompt.Scenery(new ForgedCard { Card = card, ArtSeeds = "old captain", Subjects = 1 }, flavor, new Random(1));
            StringAssert.StartsWith("artist:somebody, underwater, 1boy, solo, sailor, ",
                ArtPrompt.Compose(new[] { "artist:somebody" }, scenery, new[] { "wave" }, flavor));
            StringAssert.EndsWith(", desert, sketch", ArtPrompt.NegativeWith(flavor, new[] { "sketch" }));
        }

        [TestCase("1boy, rusty anchor, sea", "1boy, sea", "rusty anchor")]
        [TestCase("1boy, {{Rusty_Anchor}}, (big shark:1.2)", "1boy", "{{Rusty_Anchor}}|(big shark:1.2)")]
        [TestCase("sharkskin, trusty anchor, , sword (weapon)", "sharkskin, trusty anchor, sword (weapon)", "")]
        public void FilterDropsWholeTagsAndTellsWhich(string prompt, string sent, string dropped)
        {
            Assert.AreEqual(sent, Rules().ActiveForge.Filter(prompt, out var removed));
            Assert.AreEqual(dropped, string.Join("|", removed));
        }

        [TestCase("\"unsafePositive\":[\"rusty_anchor\",\"shark\"],", "")]
        [TestCase("[\"rusty_anchor\",\"shark\"]", "[\" \",\"_\"]")]
        public void RaisedRatingWithoutAFilterListIsNeverDrawn(string before, string after)
        {
            var forge = CardJson.Parse<FlavorPack>(RulePack.Replace(before, after)).ActiveForge;
            Assert.IsTrue(forge.LacksFilter);
            Assert.Throws<InvalidOperationException>(() => forge.Filter("sea", out _));
        }

        [Test]
        public void GameWithoutAPackSendsThePromptAsWritten()
        {
            Assert.AreEqual("shark, , sea", ForgeFlavor.None.Filter("shark, , sea", out var removed));
            Assert.IsEmpty(removed);
        }

        [Test]
        public void Open_race_prompt_shows_renamed_pack_races()
        {
            var withPack = DesignBrief.Roll(new ForgeRequest { CardType = CardTypes.Unit, Concept = "항해를 떠나는 선원", Flavor = Rules().ActiveForge }, true, new Random(1));
            Assert.IsTrue(withPack.RaceIsOpen);
            StringAssert.Contains("human(선원)", ForgePrompt.System(withPack, new Archetype[0], true));

            var plain = DesignBrief.Roll(new ForgeRequest { CardType = CardTypes.Unit, Concept = "항해를 떠나는 선원" }, true, new Random(1));
            StringAssert.DoesNotContain("종족 이름:", ForgePrompt.System(plain, new Archetype[0], true));
        }

        [Test]
        public void Pack_status_effects_are_described_in_prompt()
        {
            var pack = Rules();
            StatusCatalog.Use(pack.ActiveRules);
            var withPack = DesignBrief.Roll(new ForgeRequest { CardType = CardTypes.Unit, Rarity = "epic", Concept = "밀물과 인어의 노래", Flavor = pack.ActiveForge }, true, new Random(1));
            string packPrompt = ForgePrompt.System(withPack, new Archetype[0], true);
            StringAssert.Contains("추가/변경 상태이상 효과:", packPrompt);
            StringAssert.Contains("tide(밀물)=피격 추가 피해·받는 피해 1.3배", packPrompt);
            StringAssert.Contains("charm(인어의 노래)=이성 대상 공격 강제·공격 시 밀물 부여", packPrompt);

            StatusCatalog.Use(null);
            var plain = DesignBrief.Roll(new ForgeRequest { CardType = CardTypes.Unit, Rarity = "epic", Concept = "바다 기사" }, true, new Random(1));
            StringAssert.DoesNotContain("추가/변경 상태이상 효과:", ForgePrompt.System(plain, new Archetype[0], true));
        }
    }
}
