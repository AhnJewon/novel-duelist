using System.Collections.Generic;
using System.IO;
using System.Linq;
using NovelDuelist.Core;
using NovelDuelist.Data;
using NUnit.Framework;

namespace NovelDuelist.Tests
{
    /// <summary>웹 기록 재생이 다루지 않는 자리: 화면이 쓰는 조회 함수와 시작 데이터.</summary>
    public class BattleRulesTests
    {
        private static CardLibrary StarterLibrary() => CardJson.ParseLibrary(File.ReadAllText(TestPaths.StarterLibrary));

        private static BattleEngine NewBattle(uint seed = 7, int boss = 0)
        {
            var library = StarterLibrary();
            var deck = library.StarterDeck.Select(id => library.Cards.Single(c => c.Id == id));
            return new BattleEngine(library, deck, library.Bosses[boss], seed);
        }

        private static Card Unit(string name, int attack = 5, int hp = 10) =>
            new Card { Id = name, InstanceId = name, Name = name, Attack = attack, Hp = hp };

        private static Entity Ready(Card card) => new Entity(card, 0) { CanAttack = true };

        [Test]
        public void EveryBossCanFinishAGameAgainstTheStarterDeck([Range(0, 5)] int boss)
        {
            var battle = NewBattle(seed: 11, boss: boss);
            for (int turn = 0; turn < 200 && !battle.IsOver; turn++)
                foreach (var _ in battle.EndPlayerTurn()) { }
            Assert.AreEqual(BattleResult.Defeat, battle.Result, "아무것도 하지 않으면 보스가 이겨야 한다.");
        }

        [Test]
        public void AttackTargetsHideTheFaceWhileFoeUnitsStand()
        {
            var battle = NewBattle();
            battle.Player.Board.Add(Ready(Unit("공격수")));
            battle.Boss.Board.Add(Ready(Unit("벽")));
            battle.Boss.Board.Add(Ready(new Card { Id = "s", Name = "필드", CardType = CardTypes.Structure, Hp = 10 }));

            CollectionAssert.AreEqual(new[] { "foe:0" }, battle.AttackTargets(0));
            battle.Boss.Board.RemoveAt(0);
            CollectionAssert.AreEqual(new[] { "face" }, battle.AttackTargets(0));
        }

        [Test]
        public void CharmedUnitCanOnlyTargetItsCharmer()
        {
            var battle = NewBattle();
            var attacker = Ready(Unit("공격수"));
            attacker.Statuses.Apply("charm", 2, 0, sourceId: "매혹술사");
            battle.Player.Board.Add(attacker);
            battle.Boss.Board.Add(Ready(Unit("벽")));
            battle.Boss.Board.Add(Ready(Unit("매혹술사")));

            CollectionAssert.AreEqual(new[] { "foe:1" }, battle.AttackTargets(0));
        }

        [Test]
        public void PickableTargetsAskForNoMoreThanTheBoardHas()
        {
            var battle = NewBattle();
            battle.Boss.Board.Add(Ready(Unit("하나")));
            var card = new Card
            {
                Name = "셋을 치는 주문",
                CardType = CardTypes.Spell,
                Skill = new Skill { Damage = 3, TargetScope = "multi", TargetCount = 3 },
            };

            CollectionAssert.AreEqual(new[] { "foe:0", "face" }, battle.PickableTargets(card, out int need));
            Assert.AreEqual(2, need);
        }

        [TestCase(CardTypes.Unit)]
        [TestCase(CardTypes.Structure)]
        public void EntryEffectOnEveryFoeReachesEveryFoe(string cardType)
        {
            var battle = NewBattle();
            battle.Boss.Board.Add(Ready(Unit("하나", hp: 30)));
            battle.Boss.Board.Add(Ready(Unit("둘", hp: 30)));
            int bossLife = battle.Boss.Hp + battle.Boss.Shield;
            battle.Player.Hand.Clear();
            battle.Player.Hand.Add(new Card
            {
                Id = "무희", InstanceId = "무희", Name = "무희", CardType = cardType, Hp = 10,
                Skill = new Skill { Damage = 4, TargetScope = "all", StatusEffect = new SkillStatus { Type = "burn", Duration = 2, Value = 3 } },
            });

            Assert.IsTrue(battle.PlayCard(0));
            CollectionAssert.AreEqual(new[] { 26, 26 }, battle.Boss.Board.Select(e => e.CurrentHp));
            Assert.IsTrue(battle.Boss.Board.All(e => e.Statuses.Find("burn") != null));
            Assert.AreEqual(bossLife - 4, battle.Boss.Hp + battle.Boss.Shield);
        }

        [Test]
        public void SpellTrapIgnoresUnits()
        {
            var battle = NewBattle();
            var trap = new Card { Name = "주문 함정", CardType = CardTypes.Trap, Skill = new Skill { TrapTrigger = "foePlaysSpell", Heal = 5 } };
            battle.Boss.Traps.Add(trap);
            battle.Player.Hand.Clear();
            battle.Player.Hand.Add(Unit("미끼"));
            battle.Player.Hand.Add(new Card { Name = "주문", CardType = CardTypes.Spell, Skill = new Skill { ManaGain = 1 } });

            Assert.IsTrue(battle.PlayCard(0));
            Assert.AreEqual(1, battle.Boss.Traps.Count);
            Assert.IsTrue(battle.PlayCard(0));
            Assert.AreEqual(0, battle.Boss.Traps.Count);
        }

        [Test]
        public void PlayerCannotActDuringTheBossTurn()
        {
            var battle = NewBattle();
            battle.Player.Hand.Insert(0, Unit("공짜"));
            foreach (var step in battle.EndPlayerTurn())
            {
                Assert.IsFalse(battle.PlayCard(0), step.ToString());
            }
            Assert.IsTrue(battle.IsOver || battle.ActiveSide == SideKey.Player);
        }
    }
}
