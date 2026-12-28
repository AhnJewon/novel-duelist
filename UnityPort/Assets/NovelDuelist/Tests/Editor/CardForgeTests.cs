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
    public class CardForgeTests
    {
        private const string FrostKnight = "{\"name\":\"서리 기사\",\"element\":\"water\",\"visualSeeds\":\"frost knight, icy_sword\","
            + "\"attack\":12,\"defense\":5,\"hp\":24,\"skill\":{\"name\":\"한파\",\"damage\":14,\"description\":\"적 1체에 14 피해\"}}";

        private static readonly string[] Types = { CardTypes.Unit, CardTypes.Spell, CardTypes.Structure, CardTypes.Trap };

        private static readonly List<Archetype> NoArchetypes = new List<Archetype>();

        private static Archetype Frost() => new Archetype
        {
            Id = "frost", Name = "서리 마법결사", Keyword = "서리", Keywords = { "서리" }, Element = "water", Elements = new List<string> { "water" },
            Concept = "얼어붙은 호수를 지키는 마법사들.", Combos = { new ArchetypeCombo { Action = "freeze" } },
        };

        private static ForgedCard Forge(FakeAiServer server, ForgeRequest request, IReadOnlyList<Archetype> archetypes = null, int seed = 1) =>
            new CardPlanner(new HttpClient(server), new Random(seed))
                .Forge(request, new AiSettings(), archetypes ?? NoArchetypes, null, CancellationToken.None).GetAwaiter().GetResult();

        private static CardPlan Read(string answer) => PlanReader.Read(answer);

        // ── AI의 답 읽기 ─────────────────────────────────────────

        [TestCase("생각했습니다.\n```json\n{0}\n```\n끝.")]
        [TestCase("<think>{{\"name\":\"가짜\"}}</think>{0}")]
        [TestCase("{{\"note\":1}} {0}")]
        public void Card_is_found_inside_other_text(string wrapping) =>
            Assert.AreEqual("서리 기사", Read(string.Format(wrapping, FrostKnight)).Card.Name);

        [Test]
        public void Cut_answer_keeps_what_was_finished()
        {
            var plan = Read(FrostKnight.Substring(0, FrostKnight.IndexOf("\"description\"", StringComparison.Ordinal) + 18));
            Assert.AreEqual("서리 기사", plan.Card.Name);
            Assert.AreEqual(14, plan.Card.Skill.Damage);
        }

        [Test]
        public void Sloppy_values_are_understood()
        {
            var plan = Read("{\"name\":\"가\",\"attack\":\"12\",\"damage\":\"9 피해\",\"skill\":{\"critChance\":30,\"statusEffect\":\"burn\","
                + "\"pierceShield\":\"true\",\"drawCards\":null}}");
            Assert.AreEqual(12, plan.Card.Attack);
            Assert.AreEqual(9, plan.Card.Skill.Damage);
            Assert.AreEqual(0.3, plan.Card.Skill.CritChance);
            Assert.AreEqual("burn", plan.Card.Skill.StatusEffect.Type);
            Assert.IsTrue(plan.Card.Skill.PierceShield);
        }

        [Test]
        public void Answer_without_an_object_is_not_a_card() => Assert.IsNull(Read("죄송하지만 만들 수 없습니다."));

        // ── 한 장 만들기 ─────────────────────────────────────────

        [Test]
        public void Choices_made_by_the_player_win()
        {
            var card = Forge(new FakeAiServer().AnswerAsOllama(FrostKnight), new ForgeRequest
            {
                CardType = CardTypes.Spell, Element = "fire", Rarity = "epic", Cost = 6, Name = "내가 지은 이름", EffectRequest = "피해를 준다",
            }).Card;
            Assert.AreEqual((CardTypes.Spell, "fire", "epic", 6, "내가 지은 이름"), (card.CardType, card.Element, card.Rarity, card.Cost, card.Name));
            Assert.AreEqual(0, card.Attack + card.Defense + card.Hp);
            Assert.Greater(card.Skill.Damage, 0);
        }

        [Test]
        public void Card_joins_the_chosen_archetype_and_takes_its_element()
        {
            var frost = Frost();
            var forged = Forge(new FakeAiServer().AnswerAsOllama(FrostKnight.Replace("water", "fire")),
                new ForgeRequest { Affiliation = Affiliation.Existing, Archetype = frost }, new[] { frost });
            Assert.AreEqual(("frost", "water"), (forged.Card.ThemeId, forged.Card.Element));
            Assert.IsFalse(forged.IsNewArchetype);
        }

        [Test]
        public void Unknown_archetype_id_leaves_the_card_unaffiliated()
        {
            var forged = Forge(new FakeAiServer().AnswerAsOllama(FrostKnight.Replace("\"element\"", "\"themeId\":\"없음\",\"element\"")), new ForgeRequest());
            Assert.IsNull(forged.Archetype);
            Assert.IsNull(forged.Card.ThemeId);
        }

        [Test]
        public void New_archetype_is_founded_but_a_twin_joins_the_existing_one()
        {
            string answer = FrostKnight.Replace("\"element\"", "\"archetype\":{\"name\":\"[서리 순례단]\",\"keywords\":[\"서리의\"],"
                + "\"combos\":[{\"action\":\"discharge\",\"trigger\":\"charged\"}]},\"element\"");
            var request = new ForgeRequest { Affiliation = Affiliation.New };
            var founded = Forge(new FakeAiServer().AnswerAsOllama(answer), request);
            Assert.IsTrue(founded.IsNewArchetype);
            Assert.AreEqual(("서리 순례단", "서리", founded.Archetype.Id), (founded.Archetype.Name, founded.Archetype.Keyword, founded.Card.ThemeId));
            CollectionAssert.AreEqual(new[] { "stockpile", "discharge" }, founded.Archetype.Combos.Select(c => c.Action));

            var frost = Frost();
            var joined = Forge(new FakeAiServer().AnswerAsOllama(answer), request, new[] { frost });
            Assert.AreSame(frost, joined.Archetype);
            Assert.IsFalse(joined.IsNewArchetype);
        }

        [Test]
        public void Bad_plan_is_sent_back_once_with_the_reasons()
        {
            var server = new FakeAiServer().AnswerAsOllama("{\"name\":\"가\",\"skill\":{\"shield\":8}}")
                .AnswerAsOllama(FrostKnight);
            var forged = Forge(server, new ForgeRequest { EffectRequest = "피해" });
            Assert.AreEqual(2, server.Requests.Count);
            StringAssert.Contains("요청한 효과가 빠졌다: damage", (string)server.LastBody.SelectToken("messages[1].content"));
            Assert.AreEqual("서리 기사", forged.Card.Name);
        }

        [Test]
        public void First_plan_is_kept_when_the_second_question_fails()
        {
            var server = new FakeAiServer().AnswerAsOllama("{\"name\":\"서리 기사\",\"element\":\"water\",\"skill\":{}}");
            Assert.AreEqual("서리 기사", Forge(server, new ForgeRequest()).Card.Name);
        }

        [Test]
        public void Unreadable_answers_end_in_a_clear_error()
        {
            var server = new FakeAiServer().AnswerAsOllama("없음").AnswerAsOllama("없음");
            StringAssert.Contains("읽지 못했습니다", Assert.Throws<AiException>(() => Forge(server, new ForgeRequest())).Message);
        }

        /// <summary>AI가 무엇을 답하든 나온 카드는 규칙 안에 있고, 앞면의 글이 비지 않는다.</summary>
        [Test]
        public void Any_answer_becomes_a_playable_card()
        {
            var random = new Random(5);
            for (int i = 0; i < 3000; i++)
            {
                var request = new ForgeRequest
                {
                    CardType = Types[i % Types.Length],
                    Affiliation = (Affiliation)(i % 4),
                    Archetype = i % 4 == (int)Affiliation.Existing ? Frost() : null,
                    Concept = random.Next(2) == 0 ? "눈보라" : null,
                };
                var brief = DesignBrief.Roll(request, random.Next(2) == 0, random);
                Assert.IsNotEmpty(ForgePrompt.System(brief, new[] { Frost() }, true));
                var forged = CardForge.Assemble(RandomPlan(random), brief, new[] { Frost() }, "custom-1", random);
                var card = forged.Card;
                string about = $"{i}: {CardJson.Write(card)}";

                Assert.IsNotEmpty(card.Name, about);
                Assert.LessOrEqual(card.Name.Length, CardNaming.MaxLength, about);
                Assert.IsNotEmpty(card.Skill.Description + card.Skill.Activated?.Description, about);
                // 하나 남은 효과가 정해 둔 마나에 담기지 않을 때만 마나를 올리고, 올렸다고 적는다.
                if (card.Cost != brief.Cost)
                {
                    Assert.Greater(card.Cost, brief.Cost, about);
                    Assert.AreEqual(1, EffectCatalog.AbilitiesIn(card.Skill).Count(), about);
                    Assert.IsTrue(forged.Notes.Any(n => n.StartsWith("마나를 맞췄습니다", StringComparison.Ordinal)), about);
                }
                Assert.IsTrue(Elements.IsKnown(card.Element), about);
                Assert.AreEqual(card.CardType == CardTypes.Trap, card.Skill.TrapTrigger != null, about);
                if (!card.IsUnit) Assert.IsTrue(EffectCatalog.AbilitiesIn(card.Skill).Any(), about);
                if (card.IsStructure) Assert.IsNotNull(card.Skill.PassiveEffect, about);
                Assert.IsNotEmpty(ArtPrompt.Scenery(forged, ForgeFlavor.None, random), about);
                if (forged.IsNewArchetype) CheckCombos(forged.Archetype);
            }
        }

        [Test]
        public void Body_grows_back_when_an_effect_is_dropped()
        {
            var plan = new Card
            {
                Name = "시계탑 기사", CardType = CardTypes.Unit, Element = "lightning", Rarity = "rare", Cost = 2, Attack = 10, Defense = 4, Hp = 20,
                Skill = new Skill { DrawCards = 2, PierceShield = true, StatusEffect = new SkillStatus { Type = "stun", Value = 2, Duration = 1 } },
            };
            var notes = new List<string>();
            var card = CardSettlement.Settle(plan, true, notes);
            Assert.AreEqual(2, card.Cost);
            Assert.IsTrue(notes.Any(n => n.StartsWith("예산이 모자라")));
            Assert.Greater(card.Attack, 1);
            Assert.Greater(card.Hp, 4);
            StringAssert.Contains($"→ 공격 {card.Attack}, 방어 {card.Defense}, 체력 {card.Hp}", string.Join("\n", notes));
        }

        [Test]
        public void Rule_text_tells_how_long_and_what_is_pierced()
        {
            string Text(Skill skill) => CardSettlement.Settle(
                new Card { CardType = CardTypes.Spell, Rarity = "rare", Cost = 5, Skill = skill }, true).Skill.Description;
            StringAssert.Contains("3턴간 받는 피해 20% 감소", Text(new Skill { DamageReduction = 20, ReductionTurns = 99 }));
            StringAssert.Contains("2턴간 받는 피해 20% 감소", Text(new Skill { DamageReduction = 20 }));
            StringAssert.Contains("다음 본체 타격이 방어막을 무시", Text(new Skill { PierceShield = true }));
            StringAssert.Contains("피해 · 방어막 관통", Text(new Skill { PierceShield = true, Damage = 12 }));
        }

        [Test]
        public void Every_removed_effect_is_reported()
        {
            for (int seed = 0; seed < 200; seed++)
            {
                var brief = DesignBrief.Roll(new ForgeRequest { CardType = CardTypes.Unit, Affiliation = Affiliation.None }, false, new Random(seed));
                var plan = new CardPlan
                {
                    Card = new Card
                    {
                        Name = "서리 기사", Element = "water", Attack = 10, Defense = 4, Hp = 20,
                        Skill = new Skill { Damage = 12, Shield = 8, DrawCards = 1, Activated = new Skill { Damage = 5 }, StatusEffect = new SkillStatus { Type = "엉뚱" } },
                    },
                };
                var forged = CardForge.Assemble(plan, brief, NoArchetypes, "custom-1", new Random(seed));
                string notes = string.Join("\n", forged.Notes);
                StringAssert.Contains("기동", notes);
                StringAssert.Contains("엉뚱", notes);
                var kept = EffectCatalog.AbilitiesIn(forged.Card.Skill).Select(e => e.Key).ToList();
                foreach (string key in new[] { "damage", "shield", "drawCards" }.Except(kept))
                    StringAssert.Contains(EffectCatalog.All.First(e => e.Key == key).Label, notes, $"{seed}");
            }
        }

        [Test]
        public void Wrapped_activated_effect_is_understood()
        {
            Assert.AreEqual(8, Read("{\"name\":\"가\",\"skill\":{\"activated\":{\"name\":\"나\",\"effect\":{\"heal\":8}}}}").Card.Skill.Activated.Heal);
            Assert.AreEqual(6, Read("{\"name\":\"가\",\"skill\":{\"activated\":{\"effects\":[{\"damage\":6}]}}}").Card.Skill.Activated.Damage);
        }

        [Test]
        public void Empty_activated_effect_and_shrunken_passive_are_reported()
        {
            var plan = new Card
            {
                Name = "성소", CardType = CardTypes.Structure, Element = "dark", Rarity = "common", Cost = 1, Defense = 12, Hp = 32,
                Skill = new Skill { PassiveEffect = new PassiveEffect { Aura = new Aura { Scope = "all", DamageReduction = 25 } }, Activated = new Skill { Name = "빈 기동" } },
            };
            var notes = new List<string>();
            CardSettlement.Settle(plan, true, notes);
            Assert.IsTrue(notes.Any(n => n.StartsWith("기동 효과에 쓸 수 있는 수치가 없어")));
            Assert.IsTrue(notes.Any(n => n.StartsWith("지속 효과를") && n.Contains("25%")));
        }

        [TestCase("방어막을 관통하는 피해", 0)]
        [TestCase("실드 무시 피해", 0)]
        [TestCase("피해를 주고 방어막을 얻는다", 1)]
        public void Piercing_a_shield_is_not_asking_for_one(string request, int problems)
        {
            var brief = DesignBrief.Roll(new ForgeRequest { EffectRequest = request }, false, new Random(1));
            var plan = new CardPlan { Card = new Card { Name = "가", Skill = new Skill { Damage = 10, PierceShield = true } } };
            Assert.AreEqual(problems, PlanReview.FindProblems(plan, brief).Count);
        }

        [Test]
        public void Effects_named_in_the_concept_are_not_rolled_away()
        {
            for (int seed = 0; seed < 50; seed++)
                Assert.AreEqual(EffectRole.Free, DesignBrief.Roll(new ForgeRequest { Concept = "적을 기절시키는 태엽 기사" }, false, new Random(seed)).Role);
        }

        /// <summary>컨셉이 있으면 효과 없는 카드가 되지 않고, 큰 모델은 효과를 컨셉에서 고른다.</summary>
        [Test]
        public void Concept_decides_what_the_card_does()
        {
            EffectRole Role(string concept, bool large, int seed) => DesignBrief.Roll(new ForgeRequest { Concept = concept }, large, new Random(seed)).Role;
            for (int seed = 0; seed < 50; seed++)
            {
                Assert.AreEqual(EffectRole.Free, Role("눈보라를 두른 기사", true, seed));
                Assert.AreNotEqual(EffectRole.Vanilla, Role("눈보라를 두른 기사", false, seed));
            }
            Assert.IsTrue(Enumerable.Range(0, 50).Any(seed => Role(null, true, seed) == EffectRole.Vanilla));
        }

        [Test]
        public void Effect_written_by_the_player_outlives_the_ones_the_ai_added()
        {
            var request = new ForgeRequest { CardType = CardTypes.Spell, Rarity = "rare", Cost = 3, Concept = "적의 방어막을 관통하는 빛의 창" };
            var plan = new CardPlan { Card = new Card { Name = "빛의 창", Element = "holy", Skill = new Skill { Damage = 18, PierceShield = true, CritChance = 0.3 } } };
            var forged = Assembled(plan, request);
            Assert.IsTrue(forged.Card.Skill.PierceShield);
            Assert.Greater(forged.Card.Skill.Damage, 0);
            Assert.AreEqual((0.0, 3), (forged.Card.Skill.CritChance, forged.Card.Cost));
            StringAssert.Contains("치명타", string.Join("\n", forged.Notes));
        }

        [TestCase(null, 1)]
        [TestCase(1, 0)]
        public void Mana_goes_up_for_a_written_effect_unless_the_player_chose_it(int? cost, int raises)
        {
            var request = new ForgeRequest { CardType = CardTypes.Spell, Rarity = "epic", Cost = cost, Concept = "적 전체를 태우는 불길" };
            for (int seed = 0; seed < 30; seed++)
            {
                var brief = DesignBrief.Roll(request, true, new Random(seed));
                var plan = new CardPlan { Card = new Card { Name = "불길", Element = "fire", Skill = new Skill { Damage = 16, TargetScope = "all" } } };
                var card = CardForge.Assemble(plan, brief, NoArchetypes, "custom-1", new Random(seed)).Card;
                if (raises == 0) Assert.AreEqual(1, card.Cost);
                else Assert.AreEqual("all", card.Skill.TargetScope, $"{seed}: {card.Cost}");
            }
        }

        [Test]
        public void Written_effect_lifts_the_rarity_that_allows_it()
        {
            for (int seed = 0; seed < 50; seed++)
            {
                string Rarity(string concept, string effect) =>
                    DesignBrief.Roll(new ForgeRequest { Concept = concept, EffectRequest = effect }, true, new Random(seed)).Rarity;
                Assert.GreaterOrEqual(RarityRules.Rank(Rarity("방어막을 관통하는 창", null)), RarityRules.Rank("rare"));
                Assert.AreEqual("legendary", Rarity(null, "1턴 무적"));
            }
            Assert.IsTrue(Enumerable.Range(0, 50).Any(seed =>
                DesignBrief.Roll(new ForgeRequest { Concept = "무적함대의 선장" }, true, new Random(seed)).Rarity == "rare"));
        }

        /// <summary>지시문이 권한 수치대로 적은 몸은 정산이 고치지 않아야 한다.</summary>
        [Test]
        public void Body_offered_to_the_ai_fits_the_mana()
        {
            foreach (var rarity in RarityRules.All)
                for (int cost = 2; cost <= rarity.MaxCost; cost++)
                {
                    var brief = DesignBrief.Roll(new ForgeRequest { Concept = "기사", Rarity = rarity.Key, Cost = cost }, true, new Random(1));
                    var (attack, defense, hp) = brief.Body;
                    var card = new Card { CardType = CardTypes.Unit, Attack = attack.Max, Defense = defense.Max, Hp = hp.Max };
                    Assert.LessOrEqual(PowerBudget.StatPower(card), PowerBudget.Allowed(rarity.Key, cost, CardTypes.Unit), $"{rarity.Key} {cost}");
                    if (cost == rarity.MaxCost) Assert.Greater(attack.Max, attack.Min, rarity.Key);
                }
        }

        /// <summary>낮은 마나에서는 등급의 가장 작은 몸도 담기지 않는다. 그 수치를 권해 놓고 깎았다고 말하지 않는다.</summary>
        [Test]
        public void Body_the_ai_did_not_choose_is_not_reported_as_changed()
        {
            var request = new ForgeRequest { Rarity = "rare", Cost = 1, Concept = "점성술사" };
            string prompt = ForgePrompt.System(DesignBrief.Roll(request, true, new Random(1)), NoArchetypes, true);
            StringAssert.DoesNotContain("attack\"", prompt);
            StringAssert.Contains("\"shield\": 10  ", prompt);
            var plan = new CardPlan { Card = new Card { Name = "점성술사", Element = "holy", Skill = new Skill { Shield = 10 } } };
            var forged = Assembled(plan, request);
            Assert.Greater(forged.Card.Attack, 1);
            CollectionAssert.IsEmpty(forged.Notes);

            request.Cost = 5;
            request.Rarity = "common";
            StringAssert.Contains("\"attack\": 0", ForgePrompt.System(DesignBrief.Roll(request, true, new Random(1)), NoArchetypes, true));
        }

        [Test]
        public void Passive_written_next_to_the_wrapper_is_read()
        {
            var passive = Read("{\"name\":\"해시계\",\"skill\":{\"passiveEffect\":{\"aura\":{\"scope\":\"all\",\"attackBonus\":2}},\"manaPerTurn\":1}}").Card.Skill.PassiveEffect;
            Assert.AreEqual((1, 2), (passive.ManaPerTurn, passive.Aura.AttackBonus));
        }

        [Test]
        public void Stun_has_no_strength()
        {
            var plan = new CardPlan
            {
                Card = new Card { Name = "덫", Element = "dark", Skill = new Skill { StatusEffect = new SkillStatus { Type = "stun", Duration = 1, Value = 8 } } },
            };
            StringAssert.Contains("기절 (1턴)", Assembled(plan, new ForgeRequest { CardType = CardTypes.Spell, Rarity = "rare", Cost = 3, Concept = "덫" }).Card.Skill.Description);
        }

        [Test]
        public void Trap_names_the_effect_it_waits_for() => Assert.AreEqual("상대가 실드 관통 효과를 가진 카드를 낼 때", TrapRules.Describe(new Card
        {
            CardType = CardTypes.Trap, Skill = new Skill { TrapTrigger = "foePlaysKeyword", Condition = new TrapCondition { Keyword = "pierceShield" } },
        }));

        private static ForgedCard Assembled(CardPlan plan, ForgeRequest request) =>
            CardForge.Assemble(plan, DesignBrief.Roll(request, true, new Random(1)), NoArchetypes, "custom-1", new Random(1));

        [TestCase(6, null)]
        [TestCase(10, "payHp")]
        public void Paying_health_for_the_same_health_is_free(int heal, string cost)
        {
            var plan = new Card
            {
                Name = "가", CardType = CardTypes.Unit, Element = "holy", Rarity = "rare", Cost = 4, Attack = 10, Defense = 4, Hp = 20,
                Skill = new Skill { Shield = 10, Activated = new Skill { Heal = heal, ActivationCost = "payHp" } },
            };
            Assert.AreEqual(cost, CardSettlement.Settle(plan, true).Skill.Activated.ActivationCost);
            (plan.Skill.Activated.Shield, plan.Skill.Activated.Heal) = (heal, 0);
            Assert.AreEqual(cost, CardSettlement.Settle(plan, true).Skill.Activated.ActivationCost);
        }

        private static CardPlan RandomPlan(Random random)
        {
            T Any<T>(params T[] options) => options[random.Next(options.Length)];
            int Number() => random.Next(3) == 0 ? random.Next(-5, 60) : 0;
            string Trigger() => Any(ComboText.Triggers.Append("엉뚱").Append(null).ToArray());
            string Scaling() => Any(ComboText.ScalingKeys.Append("엉뚱").Append(null).ToArray());
            return new CardPlan
            {
                ArtSeeds = Any(null, "", "dragon (monster), flying_high"), ArtPlace = Any(null, "sea"), ArtPose = Any(null, "wide shot"),
                Card = new Card
                {
                    Name = Any(null, " ", "서리 기사", "아주 길고 길고 길고 긴 이름을 가진 불꽃의 첨탑", "[심연]"),
                    Element = Any(null, "엉뚱", "fire", "dark"), Attack = Number(), Defense = Number(), Hp = Number(), Cost = Number(),
                    Races = Any(null, new List<string> { "dragon", "엉뚱" }), Sex = Any(null, "엉뚱", "male"), ThemeId = Any(null, "frost", "엉뚱"),
                    Skill = new Skill
                    {
                        Damage = Number(), Shield = Number(), Heal = Number(), MultiHit = Number(), DrawCards = Number(), Destroy = Number(),
                        InvulnerableTurns = Number(), CritChance = Any(0, 0.5), TrapTrigger = Any(null, "엉뚱", "foeAttacks"),
                        StatusEffect = Any(null, new SkillStatus { Type = Any("엉뚱", "burn", "gestation", "symbiosis", "none"), Value = Number() }),
                        PassiveEffect = Any(null, new PassiveEffect { Aura = new Aura { Scope = Any(null, "archetype", "cardType"), AttackBonus = Number() } }),
                        Activated = Any(null, new Skill { Damage = Number() }),
                    },
                },
                NewArchetype = Any(null, new Archetype
                {
                    Name = Any(null, "잿불 순례단"), Keywords = Any(new List<string>(), new List<string> { "잿불", "순례자의" }),
                    ComboScope = Any("race", "cardType", "엉뚱"), ComboStatuses = Any(new List<string>(), new List<string> { "stun", "엉뚱" }),
                    Combos = Enumerable.Range(0, random.Next(5)).Select(_ => new ArchetypeCombo
                    {
                        Action = Any(ComboAction.All.Select(a => a.Key).Append("엉뚱").ToArray()), Trigger = Trigger(), Scaling = Scaling(),
                    }).ToList(),
                }),
            };
        }

        /// <summary>영영 이루어지지 않는 조건을 가진 연계가 남지 않아야 한다.</summary>
        private static void CheckCombos(Archetype a)
        {
            bool charges = a.Combos.Any(c => c.Action == "stockpile" || c.Action == "overload");
            Assert.That(a.Combos.Count, Is.InRange(1, ArchetypeFactory.MaxCombos));
            if (a.Combos.Any(c => c.Action == "stockpile"))
                Assert.IsTrue(a.Combos.Any(c => c.Action == "discharge" || c.Action == "overload" || c.Trigger == "charged" || c.Scaling == "perCharge"));
            foreach (var combo in a.Combos)
            {
                var action = ComboAction.Get(combo.Action);
                Assert.IsNotNull(action);
                if (combo.Action == "discharge" || combo.Trigger == "charged" || combo.Scaling == "perCharge") Assert.IsTrue(charges);
                if (combo.Trigger == "keywordVariety") Assert.Greater(Math.Max(a.Keywords.Count, a.SubKeywords.Count), 1);
                if (combo.Trigger == "elementVariety") Assert.Greater(a.Elements.Count, 1);
                if (action.UsesStatus) Assert.IsNotEmpty(action.StatusesOf(a, combo));
            }
        }

        // ── 지시문과 그림 ────────────────────────────────────────

        [Test]
        public void Prompt_carries_only_the_rules_of_this_card()
        {
            string Prompt(string type) => ForgePrompt.System(DesignBrief.Roll(new ForgeRequest { CardType = type, Rarity = "epic" }, false, new Random(3)), NoArchetypes, false);
            StringAssert.Contains("endTurnShield", Prompt(CardTypes.Structure));
            foreach (string type in Types.Where(t => t != CardTypes.Structure)) StringAssert.DoesNotContain("passiveEffect", Prompt(type));
            StringAssert.Contains("발동조건", Prompt(CardTypes.Trap));
            StringAssert.DoesNotContain("발동조건", Prompt(CardTypes.Spell));
            // 공생은 산 몸이 품으므로 소환수에게만 권한다.
            string Free(string type) => ForgePrompt.System(DesignBrief.Roll(new ForgeRequest { CardType = type, Rarity = "epic", Concept = "숲" }, true, new Random(3)), NoArchetypes, true);
            StringAssert.Contains("symbiosis", Free(CardTypes.Unit));
            StringAssert.DoesNotContain("symbiosis", Free(CardTypes.Spell));
        }

        [Test]
        public void Art_prompt_keeps_the_whole_scene_and_fills_the_rest_with_ideas()
        {
            var scenery = ArtPrompt.Scenery(Pictured("flame_sword (weapon), scarred face", null, null, 2), ForgeFlavor.None, new Random(1));
            Assert.AreEqual("2boys", scenery[0]);
            CollectionAssert.Contains(scenery, "flame sword (weapon)");
            CollectionAssert.DoesNotContain(scenery, "solo");

            var ideas = Enumerable.Range(0, 60).Select(i => "idea " + i);
            var tags = ArtPrompt.Compose(new[] { "artist:somebody" }, scenery, ideas, ForgeFlavor.None).Split(new[] { ", " }, StringSplitOptions.None);
            Assert.AreEqual("artist:somebody", tags[0]);
            CollectionAssert.IsSubsetOf(scenery, tags);
            Assert.AreEqual("absurdres", tags.Last());
            Assert.AreEqual(ArtPrompt.MaxTags, tags.Length);
        }

        [Test]
        public void Place_and_pose_from_the_concept_replace_the_tables()
        {
            for (int seed = 0; seed < 30; seed++)
            {
                var asked = ArtPrompt.Scenery(Pictured("old knight", "lighthouse, stormy sea", "cowboy shot, holding lantern"), ForgeFlavor.None, new Random(seed));
                // 사람, 종족 태그, 적힌 다섯 구절 말고는 속성의 효과와 빛 하나씩뿐이다.
                CollectionAssert.IsSubsetOf(new[] { "lighthouse", "stormy sea", "cowboy shot", "holding lantern" }, asked);
                var blank = ArtPrompt.Scenery(Pictured("old knight", null, null), ForgeFlavor.None, new Random(seed));
                Assert.AreEqual(asked.Count, blank.Count);
            }
        }

        private static ForgedCard Pictured(string seeds, string place, string pose, int subjects = 1) => new ForgedCard
        {
            Card = new Card { CardType = CardTypes.Unit, Element = "fire", Sex = BodySex.Male, Races = new List<string> { "dragon" } },
            ArtSeeds = seeds, ArtPlace = place, ArtPose = pose, Subjects = subjects,
        };

        [Test]
        public void Look_is_one_artist_or_one_style_but_never_both()
        {
            string Tags(string choice, string artists, string suggested, bool prefixed = true) =>
                string.Join(", ", ArtStyle.TagsFor(choice, artists, suggested, prefixed, new Random(1)));
            Assert.AreEqual("artist:kim", Tags(ArtStyle.ByTagModel, null, "kim"));
            Assert.AreEqual("kim", Tags(ArtStyle.ByTagModel, null, "kim", false));
            Assert.AreEqual("artist:lee", Tags(ArtStyle.ByName, " artist:lee , ", "kim"));
            StringAssert.StartsWith("oil painting", Tags("oil", "lee", "kim"));
            foreach (string choice in new[] { ArtStyle.ByTagModel, ArtStyle.AnyStyle, ArtStyle.ByName, "없는 화풍" })
                StringAssert.DoesNotContain("artist", Tags(choice, "", null));
        }

        [Test]
        public void Counted_effects_shrink_before_the_mana_goes_up()
        {
            var brief = DesignBrief.Roll(new ForgeRequest { CardType = CardTypes.Spell, Rarity = "epic", Cost = 3, EffectRequest = "파괴" }, true, new Random(1));
            var plan = new CardPlan { Card = new Card { Name = "심연의 심판", Element = "dark", Skill = new Skill { Destroy = 3 } } };
            var card = CardForge.Assemble(plan, brief, NoArchetypes, "custom-1", new Random(1)).Card;
            Assert.AreEqual(3, card.Cost);
            Assert.AreEqual(1, card.Skill.Destroy);
        }

        // ── 밸런스 ───────────────────────────────────────────────

        /// <summary>효과에 몸을 내주더라도 진화하기 전보다 약해지지 않는다. 대전에 들고 갈 때 다시 정산해도 그대로여야 한다.</summary>
        [Test]
        public void Evolved_body_never_shrinks()
        {
            var heavy = new Skill { Damage = 28, Shield = 26, Heal = 26, DrawCards = 3, Activated = new Skill { Name = "가", Damage = 28 } };
            foreach (var rarity in RarityRules.All)
                for (int cost = 1; cost <= 3; cost++)
                    for (int seed = 0; seed < 20; seed++)
                    {
                        var before = CardForge.Assemble(new CardPlan { Card = new Card { Name = "새끼", Attack = 99, Defense = 99, Hp = 99, Skill = new Skill() } },
                            DesignBrief.Roll(new ForgeRequest { Rarity = rarity.Key, Cost = cost }, true, new Random(seed)), NoArchetypes, "a", new Random(seed));
                        var request = new ForgeRequest { Rarity = rarity.Key, Cost = cost + 1, EvolvesFrom = before };
                        var plan = new CardPlan { Card = new Card { Name = "어미", Attack = 1, Defense = 0, Hp = 4, Skill = heavy.Clone() } };
                        var after = CardForge.Assemble(plan, DesignBrief.Roll(request, true, new Random(seed)), NoArchetypes, "b", new Random(seed)).Card;
                        foreach (var card in new[] { after, CardSettlement.Settle(after, costLocked: true) })
                        {
                            Assert.GreaterOrEqual(card.Attack, before.Card.Attack);
                            Assert.GreaterOrEqual(card.Defense, before.Card.Defense);
                            Assert.GreaterOrEqual(card.Hp, before.Card.Hp);
                        }
                    }
        }

        /// <summary>실제 팩에서 5마나 에픽 함정이 22씩 3연타로 66 피해를 주었다.</summary>
        [Test]
        public void Many_hits_do_not_multiply_past_the_cap()
        {
            foreach (string type in new[] { CardTypes.Spell, CardTypes.Trap })
                foreach (var rarity in RarityRules.All.Skip(1))
                    for (int cost = 1; cost <= rarity.MaxCost; cost++)
                    {
                        var plan = new CardPlan { Card = new Card { Name = "창", Skill = new Skill { Damage = 22, MultiHit = 3 } } };
                        var skill = Assembled(plan, new ForgeRequest { CardType = type, Rarity = rarity.Key, Cost = cost, EffectRequest = "연타 피해" }).Card.Skill;
                        Assert.LessOrEqual(skill.Damage * Math.Max(1, skill.MultiHit), CardForge.BurstCap(rarity.Key, cost), $"{type} {rarity.Key} {cost}");
                    }
        }

        [TestCase("foeAttacks", "field")]
        [TestCase("foePlaysUnit", "body")]
        public void Trap_says_whom_it_hits(string trigger, string target)
        {
            var request = new ForgeRequest { CardType = CardTypes.Trap, Rarity = "rare", Cost = 3, EffectRequest = "피해" };
            int seed = Enumerable.Range(0, 1000).First(s => DesignBrief.Roll(request, true, new Random(s)).TrapTrigger == trigger);
            var plan = new CardPlan { Card = new Card { Name = "덫", Skill = new Skill { Damage = 14 } } };
            var card = CardForge.Assemble(plan, DesignBrief.Roll(request, true, new Random(seed)), NoArchetypes, "a", new Random(1)).Card;
            Assert.AreEqual(target, card.Skill.DamageTarget);
        }

        /// <summary>남는 예산은 효과를 키우는 데 쓴다. 다만 사람이 적은 수치는 그대로 둔다.</summary>
        [Test]
        public void Expensive_cards_do_not_waste_their_mana()
        {
            Skill Forged(string type, string concept, Skill skill) => Assembled(new CardPlan { Card = new Card { Name = "가", Skill = skill } },
                new ForgeRequest { CardType = type, Rarity = "common", Cost = 5, Concept = concept }).Card.Skill;
            Skill Flag() => new Skill { PassiveEffect = new PassiveEffect { Aura = new Aura { Scope = "all", AttackBonus = 1 } } };

            var common = RarityRules.Get("common");
            Assert.Greater(Forged(CardTypes.Structure, "군기", Flag()).PassiveEffect.Aura.AttackBonus, common.Buff.Max);
            Assert.AreEqual(1, Forged(CardTypes.Structure, "공격력을 1 올리는 군기", Flag()).PassiveEffect.Aura.AttackBonus);
            Assert.AreEqual(common.Shield.Max, Forged(CardTypes.Spell, "방어막", new Skill { Shield = common.Shield.Min }).Shield);
        }

        /// <summary>효과를 키우다 멈춘 카드도 글, 수치, 예산이 서로 맞아야 한다.</summary>
        [Test]
        public void Grown_cards_say_what_they_do_and_stay_in_budget()
        {
            foreach (string type in new[] { CardTypes.Spell, CardTypes.Trap, CardTypes.Structure })
                for (int seed = 0; seed < 4000; seed++)
                {
                    var random = new Random(seed);
                    var rarity = RarityRules.All[random.Next(RarityRules.All.Length)];
                    var skill = new Skill
                    {
                        Damage = random.Next(3) == 0 ? 0 : random.Next(6, 30), Shield = random.Next(2) * random.Next(6, 27), Heal = random.Next(2) * random.Next(6, 27),
                        DrawCards = random.Next(3), ManaGain = random.Next(3), MultiHit = random.Next(1, 4),
                    };
                    if (type == CardTypes.Structure)
                        skill.PassiveEffect = new PassiveEffect { EndTurnShield = random.Next(2) * 20, Aura = new Aura { Scope = "all", AttackBonus = random.Next(1, 4) } };
                    if (type == CardTypes.Structure && random.Next(2) == 0) skill.Activated = new Skill { Name = "가", Shield = random.Next(6, 27) };
                    var request = new ForgeRequest { CardType = type, Rarity = rarity.Key, Cost = random.Next(1, rarity.MaxCost + 1) };
                    var plan = new CardPlan { Card = new Card { Name = "가", Defense = random.Next(4, 19), Hp = random.Next(16, 43), Skill = skill } };
                    var card = CardForge.Assemble(plan, DesignBrief.Roll(request, true, random), NoArchetypes, "a", random).Card;
                    Assert.AreEqual(SkillText.Describe(card), card.Skill.Description, $"{type} {seed}");
                    Assert.LessOrEqual(PowerBudget.Used(card), PowerBudget.Allowed(card.Rarity, card.Cost, card.CardType) + 0.001,
                        $"{type} {seed} {card.Rarity} {card.Cost}: {card.Skill.Description}");
                }
        }

        /// <summary>마나를 더 올릴 수 없는 카드도 예산을 넘지 않는다. 몸보다 기동을 먼저 내준다.</summary>
        [Test]
        public void Activated_effect_does_not_break_the_budget_at_the_highest_mana()
        {
            var skill = new Skill
            {
                PassiveEffect = new PassiveEffect { Aura = new Aura { Scope = "all", DefenseBonus = 1 } },
                Activated = new Skill { Name = "가", AttackDown = 9 },
            };
            var plan = new CardPlan { Card = new Card { Name = "성채", Defense = 6, Hp = 24, Skill = skill } };
            var card = Assembled(plan, new ForgeRequest { CardType = CardTypes.Structure, Rarity = "rare", Cost = RarityRules.Get("rare").MaxCost }).Card;
            Assert.LessOrEqual(PowerBudget.Used(card), PowerBudget.Allowed(card.Rarity, card.Cost, card.CardType));
            Assert.Greater(card.Hp, 4);
        }

        // ── 태그 모델의 답 ───────────────────────────────────────

        [Test]
        public void Tag_answers_lose_what_does_not_belong_to_the_card()
        {
            var scenery = new[] { "1boy", "red hair", "lighthouse" };
            var tags = TagModel.Clean("characters: jane doe\n<|sep|>1girl, blue hair, long_hair, short hair, Lighthouse, night, {{sword}}, blurry, highres, "
                + "jane doe, somebody (famous game), lantern (object), 12, storm<|end|>\nrating: general", scenery, "lantern을 든 기사", out var unwanted);
            CollectionAssert.AreEqual(new[] { "long hair", "night", "lantern (object)", "storm" }, tags);
            CollectionAssert.AreEqual(new[] { "blurry" }, unwanted);
        }

        [Test]
        public void Tag_answers_do_not_fight_the_scene()
        {
            var scenery = new[] { "three terrified sailors", "velvet purple cloak", "night market" };
            var tags = TagModel.Clean("sailor story (meme), black background, blue cloak, white robe, 3d, mask", scenery, "뱃사람", out _);
            CollectionAssert.AreEqual(new[] { "white robe", "mask" }, tags);
        }

        [TestCase("첫 제자", 2, 2)]
        [TestCase("첫 제자", null, 1)]
        [TestCase("첫 제자", 0, 1)]
        public void Concept_decides_how_many_are_drawn(string concept, int? answered, int drawn)
        {
            var brief = DesignBrief.Roll(new ForgeRequest { CardType = CardTypes.Unit, Concept = concept }, true, new Random(1));
            var plan = new CardPlan { Card = new Card { Name = "서리 제자", Skill = new Skill() }, Subjects = answered };
            Assert.AreEqual(drawn, CardForge.Assemble(plan, brief, NoArchetypes, "custom-1", new Random(1)).Subjects);
        }

        [Test]
        public void Combo_names_are_read_as_the_effects_they_mean()
        {
            var skill = PlanReader.Read("{\"name\":\"상인\",\"skill\":{\"draw\":1,\"manaCharge\":2}}").Card.Skill;
            Assert.AreEqual((1, 2), (skill.DrawCards, skill.ManaGain));
        }

        [TestCase(" some artist (123), other", "some artist")]
        [TestCase("some_artist\ntag: sea", "some artist")]
        [TestCase("<|empty|>", null)]
        [TestCase("banned artist", null)]
        [TestCase("x y z", null)]
        [TestCase("작가", null)]
        [TestCase(null, null)]
        public void Artist_must_look_like_a_name(string answer, string expected) => Assert.AreEqual(expected, TagModel.CleanArtist(answer));

        [TestCase("command post golem", BodySex.None)]
        [TestCase("human archer", BodySex.Female)]
        [TestCase("old king on a throne", BodySex.Male)]
        [TestCase("1girl, king", BodySex.Female)]
        public void Body_is_read_from_what_the_picture_shows(string seeds, string sex) => Assert.AreEqual(sex, BodySex.Infer(new Card(), seeds));

        // ── 이름 ─────────────────────────────────────────────────

        [TestCase("서리 첨탑", CardTypes.Structure, "water", "서리 첨탑")]
        [TestCase("불멸의 수호자", CardTypes.Unit, "dark", "불멸의 수호자")]
        [TestCase("화염 검사", CardTypes.Unit, "water", "빙결 검사")]
        [TestCase("대지를 태운 뇌염의 화신", CardTypes.Unit, "lightning", "대지를 태운 뇌염의 화신")]
        public void Names_change_only_when_they_contradict_the_card(string name, string type, string element, string expected) =>
            Assert.AreEqual(expected, CardNaming.Polish(name, type, element, null, new Random(1)));

        [Test]
        public void Name_of_another_card_type_is_replaced_at_the_end()
        {
            string name = CardNaming.Polish("심연의 암살자", CardTypes.Structure, "dark", null, new Random(1));
            StringAssert.StartsWith("심연 ", name);
            Assert.IsTrue(CardNaming.MatchesType(name, CardTypes.Structure));
        }

        [Test]
        public void Archetype_name_is_not_cut_in_the_middle_of_a_word()
        {
            var archetype = new Archetype { Name = "천계기둥" };
            Assert.AreEqual("천계기둥의 심판", CardNaming.Polish("천계기둥의 심판", CardTypes.Spell, "holy", archetype, new Random(1)));
        }

        [Test]
        public void Pose_tags_are_normalized_to_danbooru_and_deduped()
        {
            var unitFull = ArtPrompt.Scenery(Pictured("knight", "cliff", "full body shot, standing guard"), ForgeFlavor.None, new Random(1));
            CollectionAssert.Contains(unitFull, "full body");
            CollectionAssert.DoesNotContain(unitFull, "full body shot");

            var unitShort = ArtPrompt.Scenery(Pictured("dragon", "peak", "full shot, roaring"), ForgeFlavor.None, new Random(1));
            CollectionAssert.Contains(unitShort, "full body");

            var spellShort = new ForgedCard
            {
                Card = new Card { CardType = CardTypes.Spell, Element = "water" }, ArtPlace = "lake", ArtPose = "full shot, medium shot, low angle", Subjects = 1,
            };
            var spellScenery = ArtPrompt.Scenery(spellShort, ForgeFlavor.None, new Random(1));
            CollectionAssert.Contains(spellScenery, "wide shot");
            CollectionAssert.Contains(spellScenery, "cowboy shot");
            CollectionAssert.Contains(spellScenery, "from below");
            CollectionAssert.DoesNotContain(spellScenery, "medium shot");
            CollectionAssert.DoesNotContain(spellScenery, "low angle");

            var cleaned = TagModel.Clean("very wide shot, upper body, from above, dutch angle, lantern", new[] { "cowboy shot", "from below" }, "", out _);
            CollectionAssert.AreEqual(new[] { "lantern" }, cleaned);
        }

        [Test]
        public void Scenery_effects_and_lighting_respect_place_context()
        {
            for (int seed = 0; seed < 30; seed++)
            {
                var theater = new ForgedCard
                {
                    Card = new Card { CardType = CardTypes.Unit, Element = "nature", Sex = BodySex.Female },
                    ArtPlace = "theater, stage, velvet curtains", ArtPose = "full body", ArtSeeds = "clockwork doll", Subjects = 1,
                };
                var theaterTags = ArtPrompt.Scenery(theater, ForgeFlavor.None, new Random(seed));
                foreach (string bad in new[] { "forest light", "pollen particles", "floating spores", "glowing leaves", "green energy vines" })
                    CollectionAssert.DoesNotContain(theaterTags, bad, $"seed {seed}");

                var workshop = new ForgedCard
                {
                    Card = new Card { CardType = CardTypes.Unit, Element = "nature", Sex = BodySex.Male },
                    ArtPlace = "workshop, workbench", ArtPose = "cowboy shot", ArtSeeds = "craftsman", Subjects = 1,
                };
                var workshopTags = ArtPrompt.Scenery(workshop, ForgeFlavor.None, new Random(seed));
                foreach (string bad in new[] { "forest light", "pollen particles", "floating spores" })
                    CollectionAssert.DoesNotContain(workshopTags, bad, $"seed {seed}");

                var underwater = new ForgedCard
                {
                    Card = new Card { CardType = CardTypes.Unit, Element = "water", Sex = BodySex.Male },
                    ArtPlace = "sunken city, underwater ruins", ArtPose = "full body", ArtSeeds = "coral armor", Subjects = 1,
                };
                var waterTags = ArtPrompt.Scenery(underwater, ForgeFlavor.None, new Random(seed));
                foreach (string bad in new[] { "freezing aura", "ice crystals", "frost", "snowflakes", "ice particles" })
                    CollectionAssert.DoesNotContain(waterTags, bad, $"seed {seed}");

                var holy = new ForgedCard
                {
                    Card = new Card { CardType = CardTypes.Unit, Element = "holy", Sex = BodySex.Male },
                    ArtPlace = "lighthouse, stormy sea", ArtPose = "full body", ArtSeeds = "old knight", Subjects = 1,
                };
                var holyTags = ArtPrompt.Scenery(holy, ForgeFlavor.None, new Random(seed));
                CollectionAssert.DoesNotContain(holyTags, "halo glow", $"seed {seed}");
                CollectionAssert.DoesNotContain(holyTags, "feather particles", $"seed {seed}");
            }
        }

        [Test]
        public void Tag_answers_drop_scene_contradictions_and_anachronisms()
        {
            var knight = TagModel.Clean(
                "wings, angel, halo, glowing halo, blue sky, sunrise, sunlight, ambiguous gender, dark-skinned female, sword",
                new[] { "1boy", "solo", "human", "lighthouse", "stormy sea", "twilight", "elderly knight" }, "등대를 지키는 늙은 기사", out _);
            CollectionAssert.AreEqual(new[] { "sword" }, knight);

            var dragon = TagModel.Clean(
                "dragon wings, blue sky",
                new[] { "no humans", "solo", "dragon horns", "thunderstorm peak", "dark clouds", "baby dragon" }, "번개를 삼킨 아기 드래곤", out _);
            CollectionAssert.AreEqual(new[] { "dragon wings" }, dragon);

            var desert = TagModel.Clean(
                "night sky, starry sky, volcano, beach, solo, cloud, sand dune",
                new[] { "scenery", "no humans", "endless desert", "clear azure sky", "cloudless" }, "사막 해시계", out _);
            CollectionAssert.AreEqual(new[] { "sand dune" }, desert);

            var underwater = TagModel.Clean(
                "sky, sunset, floating hair, blue hair, no humans, bubble",
                new[] { "no humans", "sunken temple", "coral reef", "ocean floor" }, "가라앉은 왕국의 종", out _);
            CollectionAssert.AreEqual(new[] { "bubble" }, underwater);

            var indoor = TagModel.Clean(
                "tree, pollen, nature, science fiction, spacecraft, there is a large, greek text, chinese text, gears",
                new[] { "1girl", "solo", "workshop", "dimly lit stage" }, "태엽 극단", out var unwanted);
            CollectionAssert.AreEqual(new[] { "gears" }, indoor);
            CollectionAssert.AreEquivalent(new[] { "greek text", "chinese text" }, unwanted);

            var spell = TagModel.Clean(
                "no humans, solo, ice crack",
                new[] { "multiple characters", "frozen lake", "enemies falling" }, "얼어붙은 호수", out _);
            CollectionAssert.AreEqual(new[] { "ice crack" }, spell);
        }

        [TestCase("sundial, scenery, no humans", "사막의 해시계", "glowing eye, glowing mouth, giant monster, sun", "sun")]
        [TestCase("sunken cathedral, coral reefs, no humans", "종이 울린다", "no mouth, white eyes, animal, ocean, sky", "ocean")]
        [TestCase("deep ocean floor, solo, no humans", "바다 밑", "sunlight, glowing eyes, bubble", "glowing eyes, bubble")]
        [TestCase("multiple characters, forge, anvil", "갑옷을 고친다", "monster, hammer, spear", "hammer, spear")]
        [TestCase("multiple characters, dungeon", "보물상자인 척하는 괴물", "monster, sword", "monster, sword")]
        [TestCase("1boy, solo, human, rusted longsword", "늙은 기사", "spear, polearm, sword, armor", "sword, armor")]
        [TestCase("1girl, solo, starry flowing robes", "점성술사", "armor, shoulder armor, robe", "robe")]
        [TestCase("1boy, solo, human, clockwork atelier, mechanical parts", "태엽 인형을 고치는 장인", "mechanical arms, mechanical hands, gloves", "gloves")]
        [TestCase("1girl, solo, mechanical parts, joints", "태엽 인형", "mechanical arms", "mechanical arms")]
        [TestCase("library, floating islands", "", "starry sky, tree", "starry sky, tree")]
        [TestCase("crystal cave, holy knight, spear of light", "빛의 창", "dragon, claws, animal focus, armor", "armor")]
        [TestCase("1girl, solo, flowing navy robes, starry night", "점성술사", "white robe, star (sky), staff", "star (sky), staff")]
        public void Tag_answers_fit_who_and_what_the_scene_holds(string scenery, string concept, string answer, string kept) =>
            Assert.AreEqual(kept, string.Join(", ", TagModel.Clean(answer, ArtPrompt.Tags(scenery), concept, out _)));

        [TestCase("adult male warrior, spear of light", "1boy")]
        [TestCase("female knight", "1girl")]
        [TestCase("a man facing a woman", null)]
        [TestCase("holy knight", null)]
        public void Person_in_a_spell_scene_follows_the_description(string seeds, string person)
        {
            var forged = new ForgedCard { Card = new Card { CardType = CardTypes.Spell, Element = "holy" }, Subjects = 1, ArtSeeds = seeds };
            var tags = ArtPrompt.Scenery(forged, new ForgeFlavor(), new Random(1));
            Assert.AreEqual(person, tags.FirstOrDefault(t => t == "1boy" || t == "1girl"));
        }

        [Test]
        public void Status_written_under_its_own_name_is_read()
        {
            var skill = PlanReader.Read("{\"name\":\"인형\",\"skill\":{\"stun\":{\"type\":\"stun\",\"duration\":1},"
                + "\"activated\":{\"burn\":{\"value\":4,\"duration\":2}}}}").Card.Skill;
            Assert.AreEqual(("stun", 1), (skill.StatusEffect.Type, skill.StatusEffect.Duration));
            Assert.AreEqual(("burn", 2), (skill.Activated.StatusEffect.Type, skill.Activated.StatusEffect.Duration));
        }

        [Test]
        public void Prompt_guides_danbooru_pose_and_korean_name_shape()
        {
            var spellSample = CardNaming.For(CardTypes.Spell).Samples[0];
            Assert.AreEqual(("홑묶음", "별빛 일격"), spellSample);
            Assert.IsTrue(CardNaming.MatchesType(spellSample.Example, CardTypes.Spell));
            CollectionAssert.DoesNotContain(Races.Get("construct").ArtTags, "robot");

            for (int seed = 0; seed < 50; seed++)
            {
                var brief = DesignBrief.Roll(new ForgeRequest { CardType = CardTypes.Unit, Concept = "등대지기" }, true, new Random(seed));
                string prompt = ForgePrompt.System(brief, NoArchetypes, true);
                StringAssert.Contains("단부루 구도", prompt);
                StringAssert.Contains("full body shot 대신", prompt);
                if (brief.NameShape.Shape != "소유격")
                {
                    StringAssert.Contains("조사 \"의\"는 쓰지 않는다", prompt);
                    StringAssert.DoesNotContain("이름의 모양과 인물 수는 권장이다", prompt);
                }
            }
        }
    }
}
