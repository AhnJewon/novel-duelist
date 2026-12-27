using System;
using System.Collections.Generic;
using System.IO;
using System.Linq;
using System.Net;
using System.Net.Sockets;
using System.Threading;
using System.Threading.Tasks;
using Newtonsoft.Json.Linq;
using NovelDuelist.Core;
using NovelDuelist.Data;
using NUnit.Framework;

namespace NovelDuelist.Tests
{
    public class DuelTests
    {
        private const int MaxActions = 2000;

        private static CardLibrary Library() => CardJson.ParseLibrary(File.ReadAllText(TestPaths.StarterLibrary));

        private static Duelist Starter(string name)
        {
            var library = Library();
            return new Duelist { Name = name, Deck = library.Cards.ToList(), Archetypes = library.Archetypes };
        }

        /// <summary>정산 대조에 쓰는 카드로 짠 덱. 거의 모든 효과가 섞여 있다.</summary>
        private static Duelist Wild(string name, Random random)
        {
            var library = Library();
            var pool = JArray.Parse(File.ReadAllText(TestPaths.Settlements)).Select(r => CardJson.Parse<Card>(r["plan"].ToString()))
                .Where(c => CardNaming.IsCardType(c.CardType) && Elements.IsKnown(c.Element)).ToList();
            var deck = Enumerable.Range(0, 16).Select(i =>
            {
                var card = pool[random.Next(pool.Count)].Clone();
                card.Id = $"wild-{i}";
                card.ThemeId = library.Archetypes[random.Next(library.Archetypes.Count)].Id;
                return card;
            }).ToList();
            foreach (var archetype in library.Archetypes)
                archetype.Combos = Enumerable.Range(0, 2).Select(_ => new ArchetypeCombo
                {
                    Action = ComboAction.All[random.Next(ComboAction.All.Count)].Key, Trigger = "always", Scaling = "perAlly",
                }).ToList();
            return new Duelist { Name = name, Deck = deck, Archetypes = library.Archetypes };
        }

        private static (DuelMatch Host, DuelMatch Guest) Match(Duelist host, Duelist guest, uint seed)
        {
            var (first, second) = Connect();
            var pair = (new DuelMatch(first, true, host, seed), new DuelMatch(second, false, guest, 0));
            Pump(pair.Item1, () => pair.Item1.Battle != null);
            Pump(pair.Item2, () => pair.Item2.Battle != null);
            return pair;
        }

        private static (DuelLink Host, DuelLink Guest) Connect()
        {
            int port = FreePort();
            var hosting = DuelLink.Host(port, CancellationToken.None);
            var joining = DuelLink.Join($"127.0.0.1:{port}", CancellationToken.None);
            Assert.IsTrue(Task.WaitAll(new Task[] { hosting, joining }, 10000));
            return (hosting.Result, joining.Result);
        }

        private static int FreePort()
        {
            var probe = new TcpListener(IPAddress.Loopback, 0);
            probe.Start();
            int port = ((IPEndPoint)probe.LocalEndpoint).Port;
            probe.Stop();
            return port;
        }

        private static void Pump(DuelMatch match, Func<bool> done)
        {
            Assert.IsTrue(SpinWait.SpinUntil(() =>
            {
                match.Update();
                return match.Problem != null || done();
            }, 10000), "상대의 소식이 오지 않았다");
        }

        /// <summary>할 수 있는 일 가운데 아무거나 고른다.</summary>
        private static BattleAction Choose(BattleEngine battle, Random random)
        {
            var options = new List<BattleAction>();
            foreach (var card in battle.Me.Hand.Where(c => battle.CanPlay(battle.Me, c).Ok))
            {
                var targets = battle.PickableTargets(card, out int need);
                options.Add(new BattleAction { Kind = ActionKind.Play, Card = card.InstanceId, Targets = targets.OrderBy(_ => random.Next()).Take(need).ToList() });
            }
            for (int i = 0; i < battle.Me.Board.Count; i++)
            {
                foreach (string target in battle.AttackTargets(i))
                    options.Add(new BattleAction { Kind = ActionKind.Attack, Slot = i, Targets = new List<string> { target } });
                if (battle.CanActivate(battle.Me, battle.Me.Board[i]).Ok) options.Add(new BattleAction { Kind = ActionKind.Activate, Slot = i });
            }
            if (options.Count == 0 || random.Next(8) == 0) return new BattleAction { Kind = ActionKind.EndTurn };
            return options[random.Next(options.Count)];
        }

        private static string LastLog(BattleEngine battle) =>
            string.Join("\n", battle.Log.Skip(battle.Log.Count - 10).Select(l => l.Text));

        private static void PlayOut(DuelMatch host, DuelMatch guest, Random random)
        {
            for (int i = 0; i < MaxActions && !host.Battle.IsOver; i++)
            {
                bool hostActs = host.Battle.ActiveSide == SideKey.Player;
                var (actor, other) = hostActs ? (host, guest) : (guest, host);
                var action = Choose(actor.Battle, random);
                Assert.IsTrue(actor.Do(action), $"{action.Kind} {action.Card} {action.Slot} [{string.Join(", ", action.Targets ?? new List<string>())}]\n{LastLog(actor.Battle)}");
                string expected = BattleState.Digest(actor.Battle);
                Pump(other, () => BattleState.Digest(other.Battle) == expected);
                Assert.IsNull(other.Problem, LastLog(actor.Battle));
            }
        }

        [Test]
        public void BothGamesStayTheSameUntilTheEnd()
        {
            var random = new Random(5);
            for (uint seed = 1; seed <= 40; seed++)
            {
                var (host, guest) = seed <= 5
                    ? Match(Starter("가"), Starter("나"), seed)
                    : Match(Wild("가", random), Wild("나", random), seed);
                using (host)
                using (guest)
                {
                    PlayOut(host, guest, random);
                    Assert.IsTrue(host.Battle.IsOver, $"시드 {seed}: 판이 끝나지 않았다");
                    Assert.AreNotEqual(host.Battle.Result, guest.Battle.Result);
                }
            }
        }

        [Test]
        public void EachPlayerSeesTheirOwnSide()
        {
            var (host, guest) = Match(Starter("가"), Starter("나"), 7);
            using (host)
            using (guest)
            {
                Assert.AreEqual("가", host.Battle.Me.Name);
                Assert.AreEqual("나", guest.Battle.Me.Name);
                Assert.AreEqual("가", guest.Battle.Foe.Name);
                Assert.IsFalse(guest.Do(new BattleAction { Kind = ActionKind.EndTurn }), "방을 연 쪽이 먼저다");
                Assert.IsTrue(guest.Do(new BattleAction { Kind = ActionKind.Surrender }));
                Pump(host, () => host.Battle.IsOver);
                Assert.AreEqual(BattleResult.Victory, host.Battle.Result);
                Assert.AreEqual(BattleResult.Defeat, guest.Battle.Result);
            }
        }

        [Test]
        public void SameNamedArchetypesKeepTheirOwnCombos()
        {
            var guest = Starter("나");
            foreach (var archetype in guest.Archetypes) archetype.Combos = new List<ArchetypeCombo> { new ArchetypeCombo { Action = "shieldHeal" } };
            var battle = new BattleEngine(Starter("가").Admit("host"), guest.Admit("guest"), 3, SideKey.Player);
            var card = battle.Boss.Hand.Concat(battle.Boss.Deck).First(c => c.ThemeId != null);
            Assert.AreEqual("shieldHeal", battle.ArchetypeOf(card).Combos.Single().Action);
        }

        [Test]
        public void OverpoweredDeckIsCutDown()
        {
            var cheat = Starter("나");
            cheat.Deck[0] = new Card
            {
                Id = "x", Name = "반칙", Element = "fire", Rarity = "common", Cost = -5, Attack = 999, Hp = 999, Defense = 999,
                Skill = new Skill { Damage = 999, Destroy = 9 },
            };
            var card = cheat.Admit("guest").Deck[0];
            Assert.Less(card.Attack, 20);
            Assert.GreaterOrEqual(card.Cost, 1);
            Assert.AreEqual(0, card.Skill.Destroy);
            Assert.LessOrEqual(PowerBudget.Used(card), PowerBudget.Allowed(card.Rarity, card.Cost, card.CardType));
        }

        [Test]
        public void StarterCardsAreNotChangedByAdmission()
        {
            var library = Library();
            foreach (var (card, admitted) in library.Cards.Zip(Starter("가").Admit("host").Deck, (a, b) => (a, b)))
                Assert.AreEqual($"{card.Cost} {card.Attack}/{card.Defense}/{card.Hp} {card.Skill.Description}",
                    $"{admitted.Cost} {admitted.Attack}/{admitted.Defense}/{admitted.Hp} {admitted.Skill.Description}");
        }

        [Test]
        public void UnusableDeckIsExplained()
        {
            var small = Starter("가");
            small.Deck.RemoveRange(0, small.Deck.Count - 3);
            StringAssert.Contains("4장", Assert.Throws<FormatException>(() => small.Admit("host")).Message);
        }

        [Test]
        public void TamperedActionStopsTheDuel()
        {
            var (first, second) = Connect();
            using (var guest = new DuelMatch(second, false, Starter("나"), 0))
            using (first)
            {
                first.Send($"{{\"duelist\":{CardJson.Write(Starter("가"))},\"seed\":3,\"rules\":\"{DuelMatch.RulesDigest()}\"}}");
                Pump(guest, () => guest.Battle != null);
                Assert.IsNull(guest.Problem);
                first.Send("{\"action\":{\"kind\":1,\"slot\":0,\"targets\":[\"face\"]},\"digest\":\"0\"}");
                Pump(guest, () => false);
                StringAssert.Contains("달라져", guest.Problem);
            }
        }

        [TestCase(true)]
        [TestCase(false)]
        public void DifferentPackRulesStopTheDuelBeforeItStarts(bool samePack)
        {
            var rules = new StatusRules { StatusEffects = new Dictionary<string, StatusSpec> { ["tide"] = new StatusSpec { Name = "밀물" } } };
            var (first, second) = Connect();
            try
            {
                StatusCatalog.Use(rules);
                using (var host = new DuelMatch(first, true, Starter("가"), 3))
                {
                    if (!samePack) StatusCatalog.Use(null);
                    using (var guest = new DuelMatch(second, false, Starter("나"), 0))
                    {
                        Pump(host, () => host.Battle != null);
                        Pump(guest, () => guest.Battle != null);
                        Assert.AreEqual(samePack, host.Battle != null && guest.Battle != null);
                        if (samePack) return;
                        StringAssert.Contains("팩이 달라", host.Problem);
                        StringAssert.Contains("팩이 달라", guest.Problem);
                    }
                }
            }
            finally
            {
                StatusCatalog.Use(null);
            }
        }

        [TestCase("이건 JSON이 아니다")]
        [TestCase("{\"duelist\":{\"deck\":[null,null,null,null]}}")]
        [TestCase("{\"action\":{\"kind\":3}}")]
        [TestCase("null")]
        public void NonsenseFromTheOtherSideIsAnError(string text)
        {
            var (first, second) = Connect();
            using (var guest = new DuelMatch(second, false, Starter("나"), 0))
            using (first)
            {
                first.Send(text);
                Pump(guest, () => false);
                Assert.IsNotNull(guest.Problem);
            }
        }

        [Test]
        public void LeavingIsNoticed()
        {
            var (host, guest) = Match(Starter("가"), Starter("나"), 1);
            guest.Dispose();
            Pump(host, () => false);
            StringAssert.Contains("끊겼습니다", host.Problem);
        }

        [Test]
        public void StrangerDoesNotTakeTheRoom()
        {
            int port = FreePort();
            var hosting = DuelLink.Host(port, CancellationToken.None);
            using (var stranger = new TcpClient("127.0.0.1", port))
            {
                stranger.GetStream().Write(new byte[] { 71, 69, 84, 32, 47 }, 0, 5);
                using (var guest = DuelLink.Join($"127.0.0.1:{port}", CancellationToken.None).Result)
                using (var host = hosting.Result)
                {
                    guest.Send("안녕");
                    string text = null;
                    Assert.IsTrue(SpinWait.SpinUntil(() => host.TryReceive(out text), 5000));
                    Assert.AreEqual("안녕", text);
                }
            }
        }

        [Test]
        public void WaitingCanBeCancelled()
        {
            using (var cancel = new CancellationTokenSource())
            {
                var hosting = DuelLink.Host(FreePort(), cancel.Token);
                cancel.Cancel();
                Assert.CatchAsync<OperationCanceledException>(() => hosting);
            }
        }

        [TestCase("")]
        [TestCase("1.2.3.4:문")]
        [TestCase("1.2.3.4:99999")]
        public void BadAddressIsExplained(string address) =>
            StringAssert.Contains("주소", Assert.ThrowsAsync<DuelException>(() => DuelLink.Join(address, CancellationToken.None)).Message);
    }
}
