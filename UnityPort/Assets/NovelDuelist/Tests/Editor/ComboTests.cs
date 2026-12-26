using System.IO;
using System.Linq;
using NovelDuelist.Core;
using NovelDuelist.Data;
using NUnit.Framework;

namespace NovelDuelist.Tests
{
    /// <summary>웹 기록 재생이 보지 못하는 연계의 자리: 화면에 적는 글, 숨은 정보, 원본과 다르게 고친 규칙.</summary>
    public class ComboTests
    {
        private static CardLibrary StarterLibrary() => CardJson.ParseLibrary(File.ReadAllText(TestPaths.StarterLibrary));

        private static Archetype ArchetypeWith(string action, string trigger = "always") => new Archetype
        {
            Id = "theme-test", Name = "시험단", Keyword = "시험", Keywords = { "시험" },
            Combos = { new ArchetypeCombo { Action = action, Trigger = trigger } },
        };

        private static BattleEngine BattleWith(Archetype archetype)
        {
            var library = StarterLibrary();
            library.Archetypes = new System.Collections.Generic.List<Archetype> { archetype };
            var battle = new BattleEngine(library, library.Cards, library.Bosses[0], 7);
            foreach (var side in new[] { battle.Player, battle.Boss })
            {
                side.Hand.Clear();
                side.Deck.Clear();
                side.Mana = side.MaxMana = BattleRules.MaxMana;
            }
            return battle;
        }

        private static Card Member(string name, int cost = 0) => new Card
        {
            Id = name, InstanceId = name, Name = name, Cost = cost, ThemeId = "theme-test", Attack = 1, Hp = 10,
        };

        private static void Play(BattleEngine battle, BattleSide side, Card card)
        {
            side.Hand.Add(card);
            Assert.IsTrue(battle.PlayCardFor(side, card, null, null));
        }

        [Test]
        public void EveryStarterArchetypeDescribesItsCombo()
        {
            var archetypes = StarterLibrary().Archetypes;
            Assert.AreEqual(8, archetypes.Count);
            foreach (var archetype in archetypes)
            {
                Assert.IsNotEmpty(archetype.Combos, archetype.Name);
                Assert.AreEqual(archetype.Combos.Count, ComboText.Describe(archetype).Count(), archetype.Name);
            }
        }

        [Test]
        public void DescriptionOnlyPromisesWhatTheComboReads()
        {
            var draw = ArchetypeWith("draw", "lowHp");
            draw.Combos[0].Scaling = "perAlly";
            draw.ComboStatuses.Add("shock");
            Assert.AreEqual("영혼 회수: 내 체력이 절반 이하일 때 카드 1장을 뽑는다", ComboText.Describe(draw).Single());

            var inflict = ArchetypeWith("inflict");
            inflict.ComboStatuses.AddRange(new[] { "shock", "burn" });
            Assert.AreEqual("상태 부여: 카드를 낼 때 상태이상을 건다 [감전, 화상]", ComboText.Describe(inflict).Single());
        }

        [Test]
        public void ComboFiresBeforeTheCardsOwnEffect()
        {
            var battle = BattleWith(ArchetypeWith("doubleCast"));
            var spell = Member("시험 주문");
            spell.CardType = CardTypes.Spell;
            spell.Skill = new Skill { Shield = 5 };
            Play(battle, battle.Player, spell);
            Assert.AreEqual(10, battle.Player.Shield);
        }

        [Test]
        public void WaitingComboExplainsItsCondition()
        {
            var battle = BattleWith(ArchetypeWith("draw", "charged"));
            Play(battle, battle.Player, Member("시험병"));
            StringAssert.Contains("연계 대기: 충전이 3 이상일 때", battle.Log.Last(l => l.Text.Contains("시험단")).Text);
        }

        [Test]
        public void RecycledTokenKeepsItsOwnHealth()
        {
            var battle = BattleWith(ArchetypeWith("recycle"));
            battle.Player.Board.Add(new Entity
            {
                Id = "t", InstanceId = "t", Name = "토큰", ThemeId = "theme-test", MaxHp = 14, CurrentHp = 3, Ephemeral = true,
            });
            Play(battle, battle.Player, Member("시험병"));

            var returned = battle.Player.Deck.Single();
            Assert.AreEqual("t", returned.InstanceId);
            Assert.AreEqual(14, new Entity(returned, 1).CurrentHp);
        }

        [Test]
        public void BossSearchDoesNotRevealTheCard()
        {
            var battle = BattleWith(ArchetypeWith("search"));
            battle.Boss.Deck.Add(Member("시험 비밀병기"));
            Play(battle, battle.Boss, Member("시험병"));

            Assert.AreEqual("시험 비밀병기", battle.Boss.Hand.Single().Name);
            Assert.IsFalse(battle.Log.Any(l => l.Text.Contains("비밀병기")));
        }

        [Test]
        public void EphemeralUnitAttacksAtOnceAndLeavesAtTurnEnd()
        {
            var battle = BattleWith(ArchetypeWith("ephemeral"));
            Play(battle, battle.Player, Member("시험병"));
            CollectionAssert.IsNotEmpty(battle.AttackTargets(0));
            battle.EndTurn(battle.Player);
            Assert.IsEmpty(battle.Player.Board);
        }
    }
}
