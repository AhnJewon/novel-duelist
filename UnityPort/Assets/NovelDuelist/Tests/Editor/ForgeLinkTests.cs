using System;
using System.Collections.Generic;
using System.Linq;
using System.Net.Http;
using System.Threading;
using NovelDuelist.Core;
using NovelDuelist.Data;
using NUnit.Framework;

namespace NovelDuelist.Tests
{
    /// <summary>연성한 카드를 보관함의 진화형과 합체 재료에 잇는 규칙.</summary>
    public class ForgeLinkTests
    {
        private const string Answer = "{\"name\":\"서리 새끼늑대\",\"element\":\"fire\",\"attack\":99,\"defense\":99,\"hp\":99,"
            + "\"evolvesTo\":\"없는 카드\",\"fusionMaterials\":[\"없는 재료\"],\"skill\":{\"name\":\"한파\",\"damage\":14}}";

        private static Card Unit(string name, string rarity = "rare", int cost = 4, int attack = 12, int defense = 5, int hp = 24) => new Card
        {
            Id = name, Name = name, Element = "water", Rarity = rarity, Cost = cost, Attack = attack, Defense = defense, Hp = hp,
            Races = new List<string> { "beast" }, Skill = new Skill { IsVanilla = true, Description = "눈보라 속에서 운다." },
        };

        private static ForgedCard Forge(ForgeRequest request, out string sent, string answer = Answer, int seed = 1, params Archetype[] archetypes)
        {
            var server = new FakeAiServer().AnswerAsOllama(answer).AnswerAsOllama(answer);
            var forged = new CardPlanner(new HttpClient(server), new Random(seed))
                .Forge(request, new AiSettings(), archetypes, null, CancellationToken.None).GetAwaiter().GetResult();
            sent = string.Join("\n", server.LastBody["messages"].Select(m => (string)m["content"]));
            return forged;
        }

        private static ForgedCard Forge(ForgeRequest request, int seed = 1) => Forge(request, out _, seed: seed);

        // ── 진화형 ───────────────────────────────────────────────

        [Test]
        public void Young_card_points_at_the_chosen_card_and_is_the_same_being()
        {
            var pack = new Archetype { Id = "wolves", Name = "눈늑대 무리", Keyword = "늑대", Element = "water", Elements = new List<string> { "water" } };
            var grown = Unit("눈보라 늑대왕");
            grown.ThemeId = pack.Id;
            var forged = Forge(new ForgeRequest { EvolvesTo = grown, EvolveCondition = "lowHp" }, out string sent, archetypes: pack);
            Assert.AreEqual(("눈보라 늑대왕", "lowHp"), (forged.Card.EvolvesTo, forged.Card.EvolveCondition));
            Assert.AreEqual(("water", "wolves"), (forged.Card.Element, forged.Card.ThemeId));
            CollectionAssert.AreEqual(grown.Races, forged.Card.Races);
            Assert.IsNull(forged.Card.FusionMaterials);
            StringAssert.Contains("눈보라 늑대왕", sent);
            StringAssert.Contains("눈보라 속에서 운다.", sent);
        }

        [Test]
        public void Choices_made_by_the_player_are_not_changed_by_the_link()
        {
            var request = new ForgeRequest { EvolvesTo = Unit("눈보라 늑대왕"), Element = "dark", Rarity = "epic", Cost = 5, Affiliation = Affiliation.None };
            var card = Forge(request).Card;
            Assert.AreEqual(("dark", "epic", 5, (string)null), (card.Element, card.Rarity, card.Cost, card.ThemeId));
            Assert.AreEqual("눈보라 늑대왕", card.EvolvesTo);
        }

        /// <summary>정산은 등급의 가장 작은 몸까지 능력치를 키우므로, 마나가 낮아 깎인 진화형보다 커질 수 있다.</summary>
        [Test]
        public void Young_card_is_never_bigger_or_rarer_than_what_it_becomes()
        {
            foreach (var grown in new[] { Unit("작은 왕", "common", 1, 3, 0, 8), Unit("왕"), Unit("큰 왕", "legendary", 6, 24, 12, 38) })
                for (int seed = 0; seed < 60; seed++)
                {
                    var card = Forge(new ForgeRequest { EvolvesTo = grown }, seed).Card;
                    Assert.LessOrEqual(card.Attack, grown.Attack);
                    Assert.LessOrEqual(card.Defense, grown.Defense);
                    Assert.LessOrEqual(card.Hp, grown.Hp);
                    Assert.LessOrEqual(RarityRules.Rank(card.Rarity), RarityRules.Rank(grown.Rarity));
                    Assert.LessOrEqual(card.Cost, Math.Max(1, grown.Cost - 1));
                    CollectionAssert.Contains(ForgeLinks.Conditions.Select(c => c.Key), card.EvolveCondition);
                }
        }

        [Test]
        public void Names_never_collide_with_a_partner()
        {
            Assert.AreNotEqual("왕", Forge(new ForgeRequest { Name = "왕", EvolvesTo = Unit("왕") }).Card.Name);
            Assert.AreNotEqual("왕", Forge(new ForgeRequest { Name = "왕", FusionMaterials = new[] { Unit("왕"), Unit("신하") } }).Card.Name);
        }

        /// <summary>고를 수 있는 조건은 모두 한 번은 참이 될 수 있어야 한다. 아니면 영영 진화하지 못하는 카드가 나온다.</summary>
        [Test]
        public void Every_condition_on_offer_can_come_true()
        {
            foreach (var (key, _) in ForgeLinks.Conditions)
            {
                var young = Unit("새끼", "common", 1);
                (young.EvolvesTo, young.EvolveCondition) = ("어미", key);
                var other = Unit("이웃", "common", 1);
                other.Element = "fire";
                var battle = Battle(young, other, Unit("어미", "common", 6));
                var (mine, foe) = (battle.Player, battle.Boss);
                Put(battle, mine, young, other);
                if (key == "lowHp") mine.Hp = mine.MaxHp / 3;
                if (key == "bossShielded") foe.SetShield(30);
                if (key == "handRich") mine.Hand.AddRange(Enumerable.Range(0, 6).Select(i => Unit("손패" + i, cost: 6)));
                if (key == "foeBoardFull") Put(battle, foe, Enumerable.Range(0, BattleRules.SlotCap).Select(i => Unit("적" + i)).ToArray());
                if (key == "statusOnBoard")
                {
                    Put(battle, foe, Unit("적", hp: 90));
                    foe.Board[0].Statuses.Apply("vulnerable", 9, 0);
                }
                int turns = key == "lateGame" ? BattleRules.LateGameTurn : 1;
                for (int i = 0; i < turns && mine.Board.All(e => e.Name != "어미"); i++)
                {
                    // 보스가 늑대를 치우면 조건을 잴 수 없다.
                    foe.Hand.Clear();
                    foe.Deck.Clear();
                    foreach (var body in foe.Board) body.Attack = 0;
                    // 진화형을 손에 뽑아 버리면 덱에서 찾지 못한다.
                    mine.Deck.Clear();
                    mine.Deck.AddRange(new[] { Unit("어미", "common", 6), Unit("뽑을 카드", cost: 6) });
                    foreach (var _2 in battle.EndPlayerTurn()) { }
                }
                Assert.IsTrue(mine.Board.Any(e => e.Name == "어미"), key);
            }
        }

        // ── 합체 재료 ────────────────────────────────────────────

        [Test]
        public void Fusion_card_lists_its_materials_and_tells_the_ai_about_them()
        {
            var materials = new[] { Unit("화염 사자"), Unit("독사"), Unit("독사"), Unit("산양"), Unit("넷째") };
            var card = Forge(new ForgeRequest { FusionMaterials = materials }, out string sent).Card;
            CollectionAssert.AreEqual(new[] { "화염 사자", "독사", "산양" }, card.FusionMaterials);
            Assert.AreEqual("water", card.Element);
            Assert.AreEqual("epic", card.Rarity, "레어 재료를 합치면 에픽부터 나온다");
            foreach (string name in card.FusionMaterials) StringAssert.Contains(name, sent);
            StringAssert.Contains("[화염 사자] + [독사] + [산양]", ForgeLinks.DescribeFusion(card));
        }

        [Test]
        public void Fused_body_is_never_smaller_than_its_strongest_material()
        {
            foreach (var rarity in RarityRules.All)
                for (int seed = 0; seed < 40; seed++)
                {
                    var plain = CardForge.Assemble(PlanReader.Read(Answer), DesignBrief.Roll(new ForgeRequest { Rarity = rarity.Key }, true, new Random(seed)),
                        new Archetype[0], "a", new Random(seed)).Card;
                    plain.Name = "재료";
                    var fused = Forge(new ForgeRequest { FusionMaterials = new[] { plain, Unit("덤", "common", 1, 1, 0, 4) } }, seed).Card;
                    foreach (var card in new[] { fused, CardSettlement.Settle(fused, costLocked: true) })
                    {
                        Assert.GreaterOrEqual(card.Attack, plain.Attack);
                        Assert.GreaterOrEqual(card.Defense, plain.Defense);
                        Assert.GreaterOrEqual(card.Hp, plain.Hp);
                        Assert.LessOrEqual(PowerBudget.Used(card), PowerBudget.Allowed(card.Rarity, card.Cost, card.CardType));
                    }
                }
        }

        [Test]
        public void Materials_buy_a_stronger_card()
        {
            var plan = Unit("키메라", "rare", 3, 15, 8, 28);
            plan.Skill = new Skill { Damage = 18, Shield = 16 };
            var alone = CardSettlement.Settle(plan, costLocked: true);
            plan.FusionMaterials = new List<string> { "가", "나" };
            var fused = CardSettlement.Settle(plan, costLocked: true);
            Assert.Greater(PowerBudget.StatPower(fused) + PowerBudget.EffectPower(fused.Skill), PowerBudget.StatPower(alone) + PowerBudget.EffectPower(alone.Skill));
        }

        [Test]
        public void Only_units_are_linked()
        {
            foreach (string type in new[] { CardTypes.Spell, CardTypes.Trap, CardTypes.Structure })
            {
                var card = Forge(new ForgeRequest { CardType = type, EvolvesTo = Unit("왕"), FusionMaterials = new[] { Unit("가") } }).Card;
                Assert.IsNull(card.EvolvesTo);
                Assert.IsNull(card.EvolveCondition);
                Assert.IsNull(card.FusionMaterials);
            }
        }

        [Test]
        public void Fusion_card_is_played_by_giving_up_its_materials()
        {
            var lion = Unit("화염 사자");
            var snake = Unit("독사");
            var fused = Forge(new ForgeRequest { FusionMaterials = new[] { lion, snake } }).Card;
            var battle = Battle(lion, snake, fused);
            battle.Player.Hand.Clear();
            fused.InstanceId = "fused#1";
            battle.Player.Hand.Add(fused);
            battle.Player.Mana = 10;
            Put(battle, battle.Player, lion);
            Assert.IsFalse(battle.CanPlay(battle.Player, fused).Ok);
            Put(battle, battle.Player, snake);
            Assert.IsTrue(battle.CanPlay(battle.Player, fused).Ok);
        }

        /// <summary>웹에서 가져온 카드는 이름이 길 수 있다. 링크만 자르면 덱에 넣어도 짝을 찾지 못한다.</summary>
        [Test]
        public void Long_names_stay_linked()
        {
            var grown = Unit("천 개의 달을 삼킨 심연의 늑대 군주");
            Assert.Greater(grown.Name.Length, CardNaming.MaxLength);
            var young = Forge(new ForgeRequest { EvolvesTo = grown, EvolveCondition = "always" }).Card;
            Assert.AreEqual(grown.Name, young.EvolvesTo);
            var fused = Forge(new ForgeRequest { FusionMaterials = new[] { grown } }).Card;
            CollectionAssert.AreEqual(new[] { grown.Name }, fused.FusionMaterials);
        }

        // ── 효과로 부르기 ────────────────────────────────────────

        [TestCase("내 소환수를 진화시킨다", "evolve")]
        [TestCase("융합 소환을 한다", "fuseSummon")]
        public void Linking_effects_are_offered_only_when_asked_for(string wish, string field)
        {
            string answer = Answer.Replace("\"damage\":14", $"\"{field}\":1");
            var asked = Forge(new ForgeRequest { CardType = CardTypes.Spell, EffectRequest = wish }, out string sent, answer);
            StringAssert.Contains($"\"{field}\": 1", sent);
            Assert.IsTrue(EffectCatalog.AbilitiesIn(asked.Card.Skill).Any(e => e.Key == field));
            Forge(new ForgeRequest { CardType = CardTypes.Spell, Rarity = "legendary", Concept = "진화하는 벌레의 합체" }, out string other);
            StringAssert.DoesNotContain($"\"{field}\"", other);
        }

        // ── 보관함 ───────────────────────────────────────────────

        [Test]
        public void Choices_leave_out_what_cannot_be_linked()
        {
            var fused = Unit("키메라");
            fused.FusionMaterials = new List<string> { "가" };
            var spell = Unit("주문");
            spell.CardType = CardTypes.Spell;
            var cards = new[] { Unit("가"), Unit("가"), fused, spell };
            CollectionAssert.AreEqual(new[] { "가" }, ForgeLinks.EvolveTargets(cards).Select(c => c.Name));
            CollectionAssert.AreEqual(new[] { "가", "키메라" }, ForgeLinks.MaterialChoices(cards).Select(c => c.Name));
        }

        [Test]
        public void Links_survive_saving_and_missing_partners_are_named()
        {
            var fused = Unit("키메라");
            (fused.FusionMaterials, fused.EvolvesTo, fused.EvolveCondition) = (new List<string> { "사자", "독사" }, "큰 키메라", "always");
            var library = new CardLibrary();
            var collection = new CardCollection(library);
            collection.Import(new[] { fused, Unit("사자") }, new Archetype[0], new string[0]);
            collection = new CardCollection(library, CardJson.Parse<CollectionSave>(CardJson.Write(collection.ToSave())));
            var saved = collection.Find("키메라");
            CollectionAssert.AreEqual(new[] { "사자", "독사", "큰 키메라" }, collection.PartnersMissingFromDeck(saved));
            collection.AddToDeck(collection.Find("사자"));
            CollectionAssert.AreEqual(new[] { "독사", "큰 키메라" }, collection.PartnersMissingFromDeck(saved));

            collection.FillRecommendedDeck();
            CollectionAssert.AreEqual(new[] { "사자" }, collection.Deck);
            CollectionAssert.AreEqual(new[] { "사자" }, collection.ToBattleLibrary().Cards.Select(c => c.Name));
        }

        private static BattleEngine Battle(params Card[] deck) =>
            new BattleEngine(new CardLibrary(), deck, new BossDefinition { Id = "boss", Name = "보스", Element = "dark", MaxHp = 300 }, 1);

        private static void Put(BattleEngine battle, BattleSide side, params Card[] cards) =>
            side.Board.AddRange(cards.Select(c => new Entity(c, 0)));
    }
}
