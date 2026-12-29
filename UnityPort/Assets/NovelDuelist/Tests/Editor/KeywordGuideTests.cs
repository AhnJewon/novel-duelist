using System.Collections.Generic;
using System.IO;
using System.Linq;
using NovelDuelist.Core;
using NovelDuelist.Data;
using NUnit.Framework;

namespace NovelDuelist.Tests
{
    /// <summary>키워드 설명이 빠짐없이 있고, 적힌 말이 엔진이 실제로 하는 일과 같은가.</summary>
    public class KeywordGuideTests
    {
        private static CardLibrary Library() => CardJson.ParseLibrary(File.ReadAllText(TestPaths.StarterLibrary));

        private static BattleEngine NewBattle()
        {
            var library = Library();
            var battle = new BattleEngine(library, library.Cards.Take(8), library.Bosses[0], 7);
            battle.Player.Mana = BattleRules.MaxMana;
            battle.Player.Hand.Clear();
            battle.Boss.SetShield(0);
            return battle;
        }

        private static Entity Unit(string name, int hp = 40, int defense = 0) =>
            new Entity(new Card { Id = name, InstanceId = name, Name = name, Attack = 5, Defense = defense, Hp = hp, Element = "fire" }, 0) { CanAttack = true };

        private static void Cast(BattleEngine battle, Skill skill, params string[] targets)
        {
            var card = new Card { Id = "주문", InstanceId = "주문", Name = "주문", CardType = CardTypes.Spell, Element = "fire", Skill = skill };
            battle.Player.Hand.Add(card);
            Assert.IsTrue(battle.PlayCardFor(battle.Player, card, null, targets));
        }

        private static List<string> KeysOf(Card card, Archetype archetype = null) => KeywordGuide.Of(card, archetype).Select(n => n.Key).ToList();

        [TearDown]
        public void DropPackRules() => StatusCatalog.Use(null);

        // ── 빠진 설명이 없는가 ───────────────────────────────────

        [Test]
        public void EveryEffectAndStatusIsExplained()
        {
            // 피해와 치유는 글 그대로이고, 상태이상과 함정 조건은 저마다의 설명이 따로 있다.
            var plain = new[] { "damage", "heal", "statusEffect", EffectCatalog.TrapTrigger };
            var keys = EffectCatalog.All.Select(e => e.Key).Except(plain)
                .Concat(StatusCatalog.All.Select(s => s.Type))
                .Concat(new[] { CardTypes.Unit, CardTypes.Spell, CardTypes.Structure, CardTypes.Trap });
            CollectionAssert.IsEmpty(keys.Where(k => string.IsNullOrEmpty(KeywordGuide.Get(k)?.Text)));
        }

        [Test]
        public void PierceIsCalledWhatTheCardCallsIt()
        {
            var card = new Card { CardType = CardTypes.Spell, Skill = new Skill { Damage = 5, PierceShield = true } };
            StringAssert.Contains(KeywordGuide.Get("pierceShield").Name, SkillText.Describe(card));
        }

        [Test]
        public void CardListsEverythingWrittenOnIt()
        {
            var card = new Card
            {
                Name = "모두 가진 자", EvolvesTo = "어른", FusionMaterials = new List<string> { "재료" }, DirectAttack = true,
                Skill = new Skill
                {
                    TargetScope = "all", LifestealPercent = 0.5, Damage = 3, ActivationCost = "payHp",
                    StatusEffect = new SkillStatus { Type = "parasite", Duration = 2 },
                    Activated = new Skill { Name = "숨 고르기", Shield = 2 },
                },
            };
            CollectionAssert.AreEquivalent(new[]
            {
                "unit", "directAttack", "evolve", "fusionMaterials", "activationCost", "isAoeSpell", "lifestealPercent",
                "parasite", "gestation", "activated", "shield", "generic",
            }, KeysOf(card));
        }

        [Test]
        public void FieldBodyAlsoListsWhatHappenedToIt()
        {
            var entity = Unit("소환수");
            entity.Statuses.Apply("burn", 2, 0);
            entity.BlockedBy = "stun";
            entity.Silenced = entity.Ephemeral = entity.DirectAttackGranted = true;
            CollectionAssert.IsSubsetOf(new[] { "burn", "stun", "silence", "ephemeral", "directAttack" }, KeysOf(entity));
        }

        [Test]
        public void SideListsItsStatusesAndBuffs()
        {
            var side = new BattleSide(SideKey.Player) { MaxHp = 100, Hp = 100 };
            CollectionAssert.IsEmpty(KeywordGuide.Of(side));
            side.Statuses.Apply("shock", 2, 0);
            side.Buffs.Invulnerable = 1;
            side.Buffs.Charges["무리"] = 2;
            CollectionAssert.AreEqual(new[] { "shock", "invulnerableTurns", "charge" }, KeywordGuide.Of(side).Select(n => n.Key));
        }

        [Test]
        public void ArchetypeNoteShowsEveryComboAndOwnedCards()
        {
            var archetype = new Archetype
            {
                Id = "herd", Name = "무리", Description = "세상을 끝내는 힘", ComboStatuses = new List<string> { "shock" },
                Combos = new List<ArchetypeCombo> { new ArchetypeCombo { Action = "stockpile" }, new ArchetypeCombo { Action = "discharge" } },
            };
            var card = new Card { Name = "새끼", ThemeId = "herd" };
            var notes = KeywordGuide.Of(card, archetype, new[] { card, new Card { Name = "남", ThemeId = "other" } });
            string text = notes.Single(n => n.Key == "herd").Text;
            StringAssert.Contains("충전 축적", text);
            StringAssert.Contains("충전 방출", text);
            StringAssert.Contains("[새끼]", text);
            StringAssert.DoesNotContain("[남]", text);
            StringAssert.DoesNotContain(archetype.Description, text, "소개글은 실제 규칙이 아니다.");
            Assert.IsTrue(notes.Any(n => n.Key == "charge"));
            Assert.IsFalse(notes.Any(n => n.Key == "shock"), "두 연계 모두 상태이상을 쓰지 않는다.");
        }

        [Test]
        public void StatusAddedByAPackIsExplainedFromItsRules()
        {
            StatusCatalog.Use(new StatusRules
            {
                StatusEffects = new Dictionary<string, StatusSpec>
                {
                    ["tide"] = new StatusSpec { Name = "밀물", DefaultValue = 5, BonusOnHit = true, DamageTakenMultiplier = 1.3 },
                },
            });
            var note = KeywordGuide.Get("tide");
            Assert.AreEqual("밀물", note.Name);
            StringAssert.Contains("5", note.Text);
            StringAssert.Contains("30%", note.Text);
        }

        // ── 적힌 말이 실제와 같은가. 웹의 설명과 다른 것들이다 ───

        [Test]
        public void MultiHitLosesDefenseOnlyOnce()
        {
            var battle = NewBattle();
            var target = Unit("벽", hp: 40, defense: 3);
            battle.Boss.Board.Add(target);
            Cast(battle, new Skill { Damage = 5, MultiHit = 3 }, "foe:0");
            Assert.AreEqual(40 - (15 - 3), target.CurrentHp);
        }

        [Test]
        public void PierceSkipsBodyShieldOnTheNextHitNotThisOne()
        {
            var battle = NewBattle();
            battle.Boss.SetShield(20);
            int hp = battle.Boss.Hp;
            Cast(battle, new Skill { Damage = 5, PierceShield = true }, "face");
            Assert.AreEqual((hp, 15), (battle.Boss.Hp, battle.Boss.Shield));
            Cast(battle, new Skill { Damage = 5 }, "face");
            Assert.AreEqual((hp - 5, 15), (battle.Boss.Hp, battle.Boss.Shield));
        }

        [Test]
        public void PierceSkipsDefenseOfAUnitRightAway()
        {
            var battle = NewBattle();
            var target = Unit("벽", hp: 40, defense: 4);
            battle.Boss.Board.Add(target);
            Cast(battle, new Skill { Damage = 5, PierceShield = true }, "foe:0");
            Assert.AreEqual(35, target.CurrentHp);
        }

        [Test]
        public void DoubleCastAlsoRepeatsItsOwnCard()
        {
            var battle = NewBattle();
            int hp = battle.Boss.Hp;
            Cast(battle, new Skill { Damage = 5, DoubleCastNext = true }, "face");
            Assert.AreEqual(hp - 10, battle.Boss.Hp);
            Assert.IsTrue(battle.Player.Buffs.DoubleCast);
            Cast(battle, new Skill { Damage = 5 }, "face");
            Assert.AreEqual(hp - 20, battle.Boss.Hp);
        }

        [Test]
        public void ExecuteReadsTheBodyEvenWhenAUnitIsHit()
        {
            var battle = NewBattle();
            var target = Unit("벽");
            battle.Boss.Board.Add(target);
            battle.Boss.Hp = 1;
            Cast(battle, new Skill { Damage = 5, ExecuteThreshold = 0.3 }, "foe:0");
            Assert.AreEqual(30, target.CurrentHp);
        }

        [Test]
        public void InvulnerableBodyStillTakesDamageOverTime()
        {
            var battle = NewBattle();
            var side = battle.Player;
            side.Buffs.Invulnerable = 3;
            side.Statuses.Apply("poison", 3, 8);
            battle.StartTurn(side);
            Assert.AreEqual(side.MaxHp - 8, side.Hp);
        }

        [Test]
        public void RepeatedStatusKeepsTheLargerInsteadOfAdding()
        {
            var statuses = new StatusSet();
            statuses.Apply("poison", 3, 4);
            statuses.Apply("poison", 2, 9);
            Assert.AreEqual((3, 9), (statuses.Find("poison").Turns, statuses.Find("poison").Value));
        }

        [Test]
        public void UnpaidCostSpendsTheCardWithoutItsEffect()
        {
            var battle = NewBattle();
            int hp = battle.Boss.Hp;
            Cast(battle, new Skill { Damage = 5, ActivationCost = "sacrificeMinion" }, "face");
            Assert.AreEqual(hp, battle.Boss.Hp);
            CollectionAssert.IsEmpty(battle.Player.Hand);
        }
    }
}
