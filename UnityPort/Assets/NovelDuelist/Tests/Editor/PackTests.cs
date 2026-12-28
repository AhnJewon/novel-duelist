using System;
using System.Collections.Generic;
using System.IO;
using System.Linq;
using System.Net.Http;
using System.Text;
using System.Threading;
using System.Threading.Tasks;
using Newtonsoft.Json.Linq;
using NovelDuelist.Core;
using NovelDuelist.Data;
using NUnit.Framework;

namespace NovelDuelist.Tests
{
    public class PackTests
    {
        private const int Rolls = 400;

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

        private static Archetype Theme(string id, params string[] elements) => new Archetype
        {
            Id = id, Name = id, Keyword = id, Keywords = { id }, Element = elements[0], Elements = elements.ToList(),
            Combos = { new ArchetypeCombo { Action = "freeze" } },
        };

        private static PackOrder Focus(PackFocus focus, Archetype archetype = null, string concept = null) => new PackOrder
        {
            Theme = PackTheme.Get("archetype_focus"), Focus = focus, Archetype = archetype, NewConcept = concept,
        };

        // ── 추첨 ─────────────────────────────────────────────────

        private static ForgedCard Forged(PackSlot slot, string name = null, Archetype founded = null)
        {
            var archetype = slot.FoundsArchetype ? founded : slot.Archetype;
            return new ForgedCard
            {
                Archetype = archetype, IsNewArchetype = slot.FoundsArchetype && founded != null, ArtSeeds = "small wolf",
                Card = new Card
                {
                    Id = Guid.NewGuid().ToString("N"), Name = name ?? "카드 " + slot.Index, CardType = slot.CardType, Rarity = slot.Rarity,
                    Element = slot.Element ?? "fire", Cost = slot.Cost ?? 2, ThemeId = archetype?.Id, Races = new List<string> { "beast" }, Copies = 1,
                    Skill = new Skill(),
                },
            };
        }

        /// <summary>AI 없이 팩 하나를 끝까지 뽑는다.</summary>
        private List<PackSlot> Draw(PackOrder order, int seed, Archetype founded = null, Action<PackSlot, ForgedCard> each = null)
        {
            var pack = new CardPack(order, _collection, new Random(seed));
            var slots = new List<PackSlot>();
            while (!pack.IsDone)
            {
                var slot = pack.Current;
                Assert.AreSame(slot, pack.Current, "채우기 전에는 같은 칸이어야 한다");
                var forged = slot.Duplicate == null ? Forged(slot, founded: founded) : null;
                pack.Accept(forged);
                each?.Invoke(slot, forged);
                slots.Add(slot);
            }
            Assert.IsNull(pack.Current);
            return slots;
        }

        private IEnumerable<List<PackSlot>> DrawMany(PackOrder order, Archetype founded = null) =>
            Enumerable.Range(0, Rolls).Select(seed => Draw(order, seed, founded));

        [Test]
        public void Every_pack_has_five_cards_and_ends_with_a_rare_or_better()
        {
            foreach (var theme in PackTheme.All)
            {
                foreach (var slots in DrawMany(new PackOrder { Theme = theme }))
                {
                    Assert.AreEqual(CardPack.Size, slots.Count);
                    Assert.GreaterOrEqual(RarityRules.Rank(slots.Last().Duplicate?.Rarity ?? slots.Last().Rarity), RarityRules.Rank("rare"));
                    Assert.IsTrue(slots.All(s => theme.Elements.Contains(s.Duplicate?.Element ?? s.Element)));
                }
            }
        }

        [Test]
        public void Every_card_type_and_condition_can_come_out()
        {
            var slots = DrawMany(new PackOrder()).SelectMany(s => s).ToList();
            CollectionAssert.AreEquivalent(new[] { CardTypes.Unit, CardTypes.Spell, CardTypes.Structure, CardTypes.Trap }, slots.Select(s => s.CardType).Distinct());
            var conditions = slots.Select(s => s.EvolveCondition).Where(c => c != null).Distinct().ToList();
            Assert.Greater(conditions.Count, 5);
            Assert.IsTrue(conditions.All(ComboText.IsTrigger));
            // 저절로 진화할 때 늘 거짓인 조건과, 진화할 몸이 서 있어 이루어질 수 없는 조건
            CollectionAssert.DoesNotContain(conditions, "charged");
            CollectionAssert.DoesNotContain(conditions, "boardEmpty");
        }

        [Test]
        public void The_deck_style_of_an_archetype_tilts_the_card_types()
        {
            double Share(string action)
            {
                var theme = Theme("a", Elements.All);
                theme.Combos[0].Action = action;
                var slots = DrawMany(Focus(PackFocus.Existing, theme)).SelectMany(s => s)
                    .Where(s => s.Archetype != null && s.EvolvesFrom == null && s.EvolveCondition == null).ToList();
                return slots.Count(s => s.CardType == CardTypes.Trap) / (double)slots.Count;
            }
            Assert.Greater(Share("freeze"), 2 * Share("specialSummon"));
            Assert.IsTrue(DeckStyle.All.All(s => s.TypeTilt.Length == 4 && s.TypeTilt.All(t => t > 0)));
        }

        [Test]
        public void Focus_gives_only_the_chosen_archetype_and_staples()
        {
            var chosen = Theme("서리", "water", "holy");
            var slots = DrawMany(Focus(PackFocus.Existing, chosen)).SelectMany(s => s).ToList();
            Assert.IsTrue(slots.All(s => !s.FoundsArchetype && (s.Archetype == null || s.Archetype == chosen)));
            Assert.IsTrue(slots.Where(s => s.Archetype != null).All(s => chosen.Elements.Contains(s.Element)));
            Assert.AreEqual(0.65, slots.Count(s => s.Archetype != null) / (double)slots.Count, 0.05);
            Assert.IsTrue(slots.Where(s => s.Duplicate != null).All(s => (s.Duplicate.ThemeId ?? "") == (s.Archetype?.Id ?? "")));
        }

        [Test]
        public void Focus_without_a_choice_uses_the_archetype_with_most_cards()
        {
            var favorite = CardPack.FavoriteArchetype(_collection);
            var counts = _collection.Archetypes.ToDictionary(a => a, a => _collection.Cards.Count(c => c.ThemeId == a.Id));
            Assert.AreEqual(counts.Values.Max(), counts[favorite]);
            Assert.IsTrue(Draw(Focus(PackFocus.Existing), 1).Concat(Draw(Focus(PackFocus.Existing), 2)).Any(s => s.Archetype == favorite));
            Assert.IsTrue(DrawMany(Focus(PackFocus.None)).SelectMany(s => s).All(s => s.Archetype == null && !s.FoundsArchetype));
        }

        [Test]
        public void An_archetype_with_many_elements_is_not_drawn_more_often()
        {
            var shipped = new CardLibrary { Cards = new List<Card>(), StarterDeck = new List<string>() };
            shipped.Archetypes = Elements.All.Select(e => Theme("mono-" + e, e)).Append(Theme("multi", Elements.All)).ToList();
            _collection = new CardCollection(shipped);
            var drawn = DrawMany(new PackOrder()).SelectMany(s => s).Where(s => s.Archetype != null).ToList();
            Assert.AreEqual(1 / 7.0, drawn.Count(s => s.Archetype.Id == "multi") / (double)drawn.Count, 0.05);
        }

        [Test]
        public void A_new_archetype_is_founded_first_and_fills_the_rest_of_the_pack()
        {
            var founded = Theme("해적", "water");
            foreach (var slots in DrawMany(Focus(PackFocus.New, concept: "  바다를 떠도는 해적들  "), founded))
            {
                Assert.IsTrue(slots[0].FoundsArchetype);
                Assert.AreEqual(1, slots.Count(s => s.FoundsArchetype));
                Assert.AreEqual(Affiliation.New, slots[0].Request.Affiliation);
                Assert.AreEqual("바다를 떠도는 해적들", slots[0].Request.ArchetypeConcept);
                Assert.IsNull(slots[0].Element, "적은 컨셉과 다른 속성을 강요하지 않는다");
                Assert.IsTrue(slots.Skip(1).All(s => s.Archetype == null || s.Archetype == founded));
            }
            // 만들지 못했으면 고르지 않은 카드군을 대신 주지 않는다.
            Assert.IsTrue(DrawMany(Focus(PackFocus.New)).All(slots => slots.Skip(1).All(s => s.Archetype == null)));
        }

        [Test]
        public void An_evolution_pair_is_one_being_that_does_not_get_weaker()
        {
            int pairs = 0;
            for (int seed = 0; seed < Rolls; seed++)
            {
                (PackSlot Slot, ForgedCard Card) before = default;
                Draw(new PackOrder(), seed, Theme("새 무리", "fire"), (slot, forged) =>
                {
                    if (slot.EvolvesFrom != null)
                    {
                        pairs++;
                        Assert.AreSame(before.Card, slot.EvolvesFrom);
                        Assert.IsFalse(slot.FoundsArchetype || before.Slot.FoundsArchetype);
                        Assert.AreEqual((CardTypes.Unit, CardTypes.Unit), (before.Slot.CardType, slot.CardType));
                        Assert.AreEqual((before.Slot.Archetype, before.Slot.Element), (slot.Archetype, slot.Element));
                        Assert.GreaterOrEqual(RarityRules.Rank(slot.Rarity), RarityRules.Rank(before.Slot.Rarity));
                        Assert.Less(before.Slot.Cost, slot.Cost);
                        Assert.AreEqual((forged.Card.Name, before.Slot.EvolveCondition), (before.Card.Card.EvolvesTo, before.Card.Card.EvolveCondition));
                        Assert.IsNull(slot.Duplicate ?? before.Slot.Duplicate);
                        Assert.AreEqual("beast", DesignBrief.Roll(slot.Request, true, new Random(seed)).Race);
                    }
                    before = (slot, forged);
                });
            }
            Assert.AreEqual(0.35, pairs / (double)Rolls, 0.08);
        }

        [Test]
        public void A_duplicate_is_a_card_the_slot_could_have_made()
        {
            var owned = (from e in Elements.All from r in RarityRules.All select new Card
            {
                Id = e + r.Key, Name = e + r.Key, CardType = CardTypes.Unit, Element = e, Rarity = r.Key, Cost = 1, Hp = 14, Copies = 1,
            }).ToList();
            _collection.Import(owned, new Archetype[0], new string[0]);
            var theme = PackTheme.Get("fire_dark");
            var duplicates = DrawMany(new PackOrder { Theme = theme }).SelectMany(s => s).Where(s => s.Duplicate != null).ToList();
            Assert.Greater(duplicates.Count, 100);
            Assert.IsTrue(duplicates.All(s => s.Duplicate.Rarity == s.Rarity && s.Archetype == null && theme.Elements.Contains(s.Duplicate.Element)));
            Assert.IsTrue(duplicates.All(s => !s.FoundsArchetype && s.EvolvesFrom == null && s.EvolveCondition == null && s.Request == null));
        }

        [Test]
        public void A_duplicate_never_exceeds_three_copies_even_within_one_pack()
        {
            var card = new Card
            {
                Id = "own", Name = "길잡이", CardType = CardTypes.Unit, Element = "fire", Rarity = "common", Cost = 1, Hp = 14, Copies = 2,
            };
            _collection.Import(new[] { card }, new Archetype[0], new string[0]);
            var counts = DrawMany(Focus(PackFocus.None)).Select(slots => slots.Count(s => s.Duplicate != null)).ToList();
            Assert.AreEqual(1, counts.Max());
            _collection.Acquire(card, null, out _);
            Assert.IsTrue(DrawMany(Focus(PackFocus.None)).All(slots => slots.All(s => s.Duplicate == null)));
        }

        // ── 지시문 ───────────────────────────────────────────────

        private static string Prompt(ForgeRequest request) =>
            ForgePrompt.System(DesignBrief.Roll(request, true, new Random(1)), new List<Archetype>(), true);

        [Test]
        public void The_prompt_tells_what_the_slot_decided()
        {
            StringAssert.Contains("어느 덱에나", Prompt(new ForgeRequest { Affiliation = Affiliation.None, IsStaple = true }));
            StringAssert.Contains("눈 덮인 산의 무녀들", Prompt(new ForgeRequest { Affiliation = Affiliation.New, ArchetypeConcept = "눈 덮인 산의 무녀들" }));
            StringAssert.Contains("- name(카드군 이름): 이 무리를 부르는 짧은 이름", Prompt(new ForgeRequest { Affiliation = Affiliation.New, ArchetypeConcept = "눈 덮인 산의 무녀들" }),
                "이름을 따로 시키지 않으면 컨셉의 첫 문장이 이름이 된다");
            StringAssert.Contains("덜 자란", Prompt(new ForgeRequest { GrowsLater = true }));
            string grown = Prompt(new ForgeRequest
            {
                EvolvesFrom = new ForgedCard { ArtSeeds = "tiny white wolf", Card = new Card { Name = "눈늑대 새끼", Skill = new Skill() } },
            });
            StringAssert.Contains("[눈늑대 새끼]", grown);
            StringAssert.Contains("tiny white wolf", grown);
            StringAssert.DoesNotContain("# 진화", Prompt(new ForgeRequest()));
        }

        [Test]
        public void An_inspiration_is_a_hint_and_leaves_the_rolls_alone()
        {
            var plain = DesignBrief.Roll(new ForgeRequest(), true, new Random(3));
            var hinted = DesignBrief.Roll(new ForgeRequest { Inspiration = "방어막을 두른 용" }, true, new Random(3));
            Assert.AreEqual((plain.Role, plain.Race, plain.Rarity), (hinted.Role, hinted.Race, hinted.Rarity));
            StringAssert.Contains("소재: 방어막을 두른 용", ForgePrompt.User(hinted));
        }

        [Test]
        public void An_evolved_card_never_shares_its_name_with_the_earlier_form()
        {
            var request = new ForgeRequest { EvolvesFrom = new ForgedCard { Card = new Card { Name = "서리 기사", Skill = new Skill() } } };
            var plan = PlanReader.Read("{\"name\":\"서리 기사\",\"element\":\"water\",\"skill\":{\"damage\":8}}");
            Assert.AreNotEqual("서리 기사", CardForge.Assemble(plan, DesignBrief.Roll(request, true, new Random(1)), new List<Archetype>(), "x", new Random(1)).Card.Name);
        }

        // ── 팩 열기 ──────────────────────────────────────────────

        /// <summary>주소를 보고 답하는 가짜 AI. 기획은 순서대로 다른 이름을 준다.</summary>
        private sealed class Studio
        {
            public readonly FakeAiServer Server = new FakeAiServer();
            public readonly List<string> Log = new List<string>();
            public int FailingPlan = -1;
            public bool FailArt;

            /// <summary>그리기 직전에 부른다.</summary>
            public Func<CancellationToken, Task> OnDraw = _ => Task.CompletedTask;
            public Func<int, Task> OnPlan = _ => Task.CompletedTask;
            private int _plans;

            public Studio() => Server.Route = Reply;

            public int Count(string kind)
            {
                lock (Log) return Log.Count(l => l == kind);
            }

            private void Note(string kind)
            {
                lock (Log) Log.Add(kind);
            }

            private async Task<byte[]> Reply(string url, string body, CancellationToken cancel)
            {
                if (url.Contains("novelai"))
                {
                    Note("그림");
                    await OnDraw(cancel);
                    return FailArt ? null : FakeAiServer.Zip(new byte[] { 1, 2, 3 });
                }
                // TIPO는 꺼져 있다.
                if (!url.EndsWith("/api/chat")) return null;
                Note("기획");
                int number = Interlocked.Increment(ref _plans);
                await OnPlan(number);
                if (number == FailingPlan) return null;
                string card = "{\"name\":\"시험 카드 " + (char)('가' + 28 * number) + "\",\"element\":\"fire\",\"visualSeeds\":\"old knight\",\"attack\":8,\"defense\":4,\"hp\":18,"
                    + "\"archetype\":{\"name\":\"파도 해적단\",\"keywords\":[\"파도\"],\"elements\":[\"water\"],\"concept\":\"먼바다를 떠도는 해적들이다.\",\"combos\":[{\"action\":\"draw\"}]},"
                    + "\"skill\":{\"name\":\"시험\",\"damage\":9,\"shield\":8,\"drawCards\":1}}";
                return Encoding.UTF8.GetBytes(new JObject { ["message"] = new JObject { ["content"] = card }, ["done_reason"] = "stop" }.ToString());
            }
        }

        private PackSession Session(Studio studio, PackOrder order = null, int seed = 1) =>
            new PackSession(new HttpClient(studio.Server), order ?? Focus(PackFocus.None), _collection, png => png.Reverse().ToArray(), new Random(seed));

        private static AiSettings Settings(string novelAiKey = "test-key") => new AiSettings { NovelAiKey = novelAiKey };

        private static List<PulledCard> Open(PackSession session, AiSettings settings, CancellationToken cancel = default)
        {
            var opened = new List<PulledCard>();
            session.Open(settings, null, opened.Add, cancel).GetAwaiter().GetResult();
            return opened;
        }

        [Test]
        public void A_pack_opens_five_drawn_cards_in_order()
        {
            var studio = new Studio();
            var session = Session(studio);
            var opened = Open(session, Settings());
            Assert.IsTrue(session.IsComplete);
            CollectionAssert.AreEqual(Enumerable.Range(0, CardPack.Size), opened.Select(c => c.Slot));
            CollectionAssert.AreEqual(session.Cards, opened);
            Assert.IsTrue(opened.All(c => c.Art.SequenceEqual(new byte[] { 3, 2, 1 }) && c.ArtProblem == null));
            Assert.AreEqual(CardPack.Size, opened.Select(c => c.Card.Id).Distinct().Count());
        }

        [Test]
        public void The_next_card_is_planned_while_the_current_one_is_drawn()
        {
            var secondPlan = new TaskCompletionSource<bool>();
            var studio = new Studio();
            studio.OnPlan = number =>
            {
                if (number == 2) secondPlan.TrySetResult(true);
                return Task.CompletedTask;
            };
            bool overlapped = false;
            studio.OnDraw = async _ =>
            {
                if (studio.Count("그림") == 1) overlapped = await Task.WhenAny(secondPlan.Task, Task.Delay(5000)) == secondPlan.Task;
            };
            Open(Session(studio), Settings());
            Assert.IsTrue(overlapped);
        }

        [Test]
        public void Art_is_skipped_without_a_key_or_for_unwanted_rarities()
        {
            var studio = new Studio();
            Assert.IsTrue(Open(Session(studio), Settings(null)).All(c => c.Art == null && c.ArtProblem == null));
            Assert.AreEqual(0, studio.Count("그림"));

            var settings = Settings();
            settings.PackArtRarities = new List<string> { "common" };
            foreach (var card in Open(Session(studio), settings)) Assert.AreEqual(card.Card.Rarity == "common", card.Art != null);
        }

        [Test]
        public void A_failed_picture_does_not_stop_the_pack()
        {
            var opened = Open(Session(new Studio { FailArt = true }), Settings());
            Assert.AreEqual(CardPack.Size, opened.Count);
            Assert.IsTrue(opened.All(c => c.Art == null && !string.IsNullOrEmpty(c.ArtProblem)));
        }

        [Test]
        public void A_pack_whose_flavor_cannot_filter_is_never_drawn()
        {
            var studio = new Studio();
            var order = Focus(PackFocus.None);
            order.Flavor = new ForgeFlavor { Rating = "deep" };
            Assert.IsTrue(Open(Session(studio, order), Settings()).All(c => c.Art == null && c.ArtProblem != null));
            Assert.AreEqual(0, studio.Count("그림"));
        }

        [Test]
        public void A_failed_plan_keeps_the_open_cards_and_the_pack_goes_on_from_there()
        {
            var session = Session(new Studio { FailingPlan = 3 });
            Assert.Throws<AiException>(() => Open(session, Settings()));
            Assert.AreEqual(2, session.Cards.Count);
            var before = session.Cards.ToList();
            CollectionAssert.AreEqual(new[] { 2, 3, 4 }, Open(session, Settings()).Select(c => c.Slot));
            CollectionAssert.AreEqual(before, session.Cards.Take(2));
        }

        [Test]
        public void Stopping_while_drawing_loses_no_planned_card()
        {
            var studio = new Studio();
            using (var stop = new CancellationTokenSource())
            {
                studio.OnDraw = cancel =>
                {
                    if (studio.Count("그림") == 2) stop.Cancel();
                    cancel.ThrowIfCancellationRequested();
                    return Task.CompletedTask;
                };
                var session = Session(studio);
                Assert.Catch<OperationCanceledException>(() => Open(session, Settings(), stop.Token));
                Assert.AreEqual(1, session.Cards.Count);
                studio.OnDraw = _ => Task.CompletedTask;
                Open(session, Settings());
                CollectionAssert.AreEqual(Enumerable.Range(0, CardPack.Size), session.Cards.Select(c => c.Slot));
                Assert.IsTrue(session.Cards.All(c => c.Art != null));
                Assert.AreEqual(CardPack.Size, session.Cards.Select(c => c.Card.Name).Distinct().Count());
            }
        }

        // ── 보관함에 넣기 ────────────────────────────────────────

        private CardCollection Reload() => new CardCollection(Shipped(), _store.Load(out _));

        [Test]
        public void Only_picked_cards_are_kept_with_their_art_and_archetype()
        {
            var session = Session(new Studio(), Focus(PackFocus.New));
            Open(session, Settings());
            var founder = session.Cards[0];
            Assert.IsTrue(founder.IsNewArchetype);
            int before = _collection.Cards.Count;
            Assert.IsFalse(_collection.Archetypes.Contains(founder.Archetype), "고르기 전에는 보관함을 바꾸지 않는다");

            var result = session.Keep(new[] { founder }, _collection, _store, toDeck: false);
            Assert.AreEqual((1, 0, 0, 0), (result.Added.Count, result.Copied.Count, result.Full.Count, result.InDeck));
            var reloaded = Reload();
            Assert.AreEqual(before + 1, reloaded.Cards.Count);
            Assert.AreEqual(founder.Archetype.Name, reloaded.ArchetypeOf(reloaded.Find(founder.Card.Id)).Name);
            CollectionAssert.AreEqual(founder.Art, _store.LoadArt(founder.Card.Id));
            Assert.Throws<InvalidOperationException>(() => session.Keep(session.Cards, _collection, _store, false));
        }

        [Test]
        public void An_archetype_nobody_picked_is_not_kept()
        {
            var session = Session(new Studio(), Focus(PackFocus.New));
            Open(session, Settings(null));
            session.Keep(session.Cards.Where(c => c.Archetype == null), _collection, _store, false);
            Assert.IsFalse(_collection.Archetypes.Any(a => a.Id == session.Cards[0].Archetype.Id));
        }

        /// <summary>진화 짝이 나온 팩을 연다.</summary>
        private PackSession OpenPair(out PulledCard young, out PulledCard grown)
        {
            for (int seed = 0; ; seed++)
            {
                var session = Session(new Studio(), seed: seed);
                Open(session, Settings(null));
                grown = session.Cards.FirstOrDefault(c => c.EvolvedFrom != null);
                young = grown?.EvolvedFrom;
                if (grown != null) return session;
            }
        }

        [Test]
        public void An_evolution_is_kept_only_with_its_partner()
        {
            var session = OpenPair(out var young, out var grown);
            Assert.AreSame(session.Cards[grown.Slot - 1], young);
            Assert.AreEqual(grown.Card.Name, young.Card.EvolvesTo);
            session.Keep(new[] { young, grown }, _collection, _store, false);
            Assert.AreEqual(grown.Card.Name, Reload().Find(young.Card.Id).EvolvesTo);

            _collection = new CardCollection(Shipped());
            session = OpenPair(out young, out grown);
            session.Keep(new[] { young }, _collection, _store, false);
            var alone = Reload().Find(young.Card.Id);
            Assert.IsNull(alone.EvolvesTo ?? alone.EvolveCondition);
        }

        [Test]
        public void The_same_card_again_adds_a_copy_up_to_three()
        {
            Card Pull(string id) => new Card { Id = id, Name = "길잡이", CardType = CardTypes.Unit, Element = "fire", Rarity = "common", Cost = 1, Hp = 14, Copies = 1 };
            Assert.AreEqual(Acquired.New, _collection.Acquire(Pull("a"), null, out var owned));
            Assert.AreEqual(Acquired.Copy, _collection.Acquire(Pull("a"), null, out _));
            Assert.AreEqual(Acquired.Copy, _collection.Acquire(Pull("b"), null, out var same));
            Assert.AreEqual(Acquired.Full, _collection.Acquire(Pull("c"), null, out _));
            Assert.AreEqual(("a", 3), (same.Id, CardCollection.Owned(_collection.Find("a"))));
            Assert.AreSame(owned, same);

            var other = Pull("d");
            other.ThemeId = "다른 카드군";
            Assert.AreEqual(Acquired.New, _collection.Acquire(other, null, out _));
        }

        [Test]
        public void Kept_cards_go_to_the_deck_while_there_is_room()
        {
            int room = CardCollection.MaxDeckSize - _collection.Deck.Count;
            var session = Session(new Studio());
            Open(session, Settings(null));
            var result = session.Keep(session.Cards, _collection, _store, toDeck: true);
            Assert.AreEqual(Math.Min(room, CardPack.Size), result.InDeck);
            Assert.AreEqual(_collection.Deck, Reload().Deck);
        }
    }
}
