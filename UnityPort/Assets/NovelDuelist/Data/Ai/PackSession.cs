using System;
using System.Collections.Generic;
using System.Linq;
using System.Net.Http;
using System.Threading;
using System.Threading.Tasks;
using NovelDuelist.Core;

namespace NovelDuelist.Data
{
    /// <summary>팩에서 나온 카드 한 장. 공개 화면이 이것을 그린다.</summary>
    public sealed class PulledCard
    {
        /// <summary>몇 번째 칸인가. 0부터 센다.</summary>
        public int Slot { get; internal set; }
        public Card Card { get; internal set; }

        /// <summary>카드군이 없으면 null이다.</summary>
        public Archetype Archetype { get; internal set; }
        public bool IsNewArchetype { get; internal set; }

        /// <summary>이미 가진 카드가 또 나왔다. 그림은 보관함의 것을 쓴다.</summary>
        public bool IsDuplicate { get; internal set; }

        /// <summary>보관함에 둘 크기로 줄인 그림. 그리지 않았으면 null이다.</summary>
        public byte[] Art { get; internal set; }

        /// <summary>그리려다 그리지 못한 까닭. 화면에 그대로 보일 수 있다.</summary>
        public string ArtProblem { get; internal set; }

        /// <summary>이 카드로 진화하는 카드. 이 카드가 나올 때 그 카드의 EvolvesTo가 채워지므로 화면도 다시 그린다.</summary>
        public PulledCard EvolvedFrom { get; internal set; }

        /// <summary>이 카드와 함께 만든 종족. 만들지 않았으면 null이다.</summary>
        public RaceSpec NewRace { get; internal set; }

        /// <summary>AI가 쓰고 싶어 했지만 게임에 없는 효과. 카드가 나올 때 CollectionStore.RecordIdeas에 넘긴다.</summary>
        public IReadOnlyList<EffectIdea> Ideas { get; internal set; } = new EffectIdea[0];

        /// <summary>AI의 기획에서 무엇을 바꿨는가.</summary>
        public IReadOnlyList<string> Notes { get; internal set; } = new string[0];

        internal ForgedCard Forged;
        internal string Concept;
        internal ArtPlanner.Draft Draft;
    }

    /// <summary>보관함에 넣은 결과.</summary>
    public sealed class KeepResult
    {
        /// <summary>새로 얻은 카드.</summary>
        public List<Card> Added = new List<Card>();

        /// <summary>한 장 더 얻은 카드.</summary>
        public List<Card> Copied = new List<Card>();

        /// <summary>이미 세 장을 가져서 가루가 된 카드.</summary>
        public List<Card> Full = new List<Card>();

        /// <summary>Full의 카드가 바뀐 가루.</summary>
        public int Dust;

        /// <summary>출전 덱에 넣은 장수.</summary>
        public int InDeck;
    }

    /// <summary>
    /// 카드팩 하나를 열고 보관함에 넣는다. 화면은 Open과 Keep만 부른다.
    /// 앞 카드의 그림을 그리는 동안 다음 카드를 기획한다. 그림은 NovelAI가, 기획은 내 컴퓨터가 하기 때문이다.
    /// </summary>
    public sealed class PackSession
    {
        private readonly CardPack _pack;
        private readonly PackOrder _order;
        private readonly CardPlanner _planner;
        private readonly ArtPlanner _artPlanner;
        private readonly NovelAiClient _novelAi;
        private readonly Func<byte[], byte[]> _shrink;
        private readonly Random _random;
        private readonly List<PulledCard> _cards = new List<PulledCard>();

        /// <summary>기획은 끝났지만 아직 공개하지 않은 카드. 멈췄다가 이어 열 때 버리지 않는다.</summary>
        private readonly Queue<PulledCard> _waiting = new Queue<PulledCard>();
        private PulledCard _evolveBase;
        private bool _isOpening;

        /// <param name="shrink">받은 그림을 저장할 크기로 줄인다. 읽을 수 없는 그림이면 null을 돌려준다. 화면에서는 CardArt.Shrink를 넘긴다.</param>
        public PackSession(HttpClient http, PackOrder order, CardCollection collection, Func<byte[], byte[]> shrink, Random random = null)
        {
            _random = random ?? new Random();
            _order = order;
            _pack = new CardPack(order, collection, new Random(_random.Next()));
            // 기획과 그림이 겹쳐 돌기 때문에 난수를 따로 쓴다.
            _planner = new CardPlanner(http, new Random(_random.Next()));
            _artPlanner = new ArtPlanner(http, new Random(_random.Next()));
            _novelAi = new NovelAiClient(http);
            _shrink = shrink;
        }

        /// <summary>지금까지 공개한 카드. 칸 순서다.</summary>
        public IReadOnlyList<PulledCard> Cards => _cards;
        public bool IsComplete => _cards.Count == CardPack.Size;
        public bool IsKept { get; private set; }

        /// <summary>
        /// 남은 칸을 모두 연다. 멈추거나 실패해도 공개한 카드는 남고, 다시 부르면 이어서 연다.
        /// 그림을 그리지 못한 것은 실패로 치지 않고 ArtProblem에 적는다.
        /// </summary>
        /// <param name="progress">지금 하는 일을 화면에 알린다.</param>
        /// <param name="opened">카드 한 장이 다 만들어질 때마다 부른다.</param>
        /// <exception cref="AiException">카드를 기획하지 못했다.</exception>
        /// <exception cref="OperationCanceledException">사람이 멈췄다.</exception>
        public async Task Open(AiSettings settings, Action<string> progress, Action<PulledCard> opened, CancellationToken cancel)
        {
            if (_isOpening || IsKept) throw new InvalidOperationException("이미 열고 있거나 다 쓴 팩입니다.");
            _isOpening = true;
            Task<PulledCard> planning = null;
            using (var stop = CancellationTokenSource.CreateLinkedTokenSource(cancel))
            {
                try
                {
                    while (!IsComplete)
                    {
                        cancel.ThrowIfCancellationRequested();
                        if (_waiting.Count == 0)
                        {
                            var task = planning ?? Plan(settings, progress, stop.Token);
                            planning = null;
                            _waiting.Enqueue(await task);
                        }
                        var card = _waiting.Peek();
                        if (NeedsArt(card, settings))
                        {
                            Report(progress, card, "그림 프롬프트를 만들고 있습니다…");
                            // TIPO도 내 컴퓨터에서 돈다. 기획과 겹치면 서로 늦어지므로 끝난 뒤에 다음 기획을 시킨다.
                            card.Draft ??= await _artPlanner.Write(card.Forged, card.Concept, settings, _order.Flavor, cancel);
                        }
                        // 화면에는 그림보다 오래 걸리는 기획의 진행이 남는다.
                        if (planning == null && _waiting.Count == 1 && !_pack.IsDone) planning = Plan(settings, progress, stop.Token);
                        if (card.Draft != null && card.Art == null) await Draw(card, settings, cancel);
                        _waiting.Dequeue();
                        _cards.Add(card);
                        opened?.Invoke(card);
                    }
                }
                finally
                {
                    stop.Cancel();
                    if (planning != null) await Settle(planning);
                    _isOpening = false;
                }
            }
        }

        /// <summary>그만두는 동안 끝난 기획은 살리고, 실패한 기획은 다음에 다시 시킨다.</summary>
        private async Task Settle(Task<PulledCard> planning)
        {
            try
            {
                _waiting.Enqueue(await planning);
            }
            catch (Exception e) when (e is AiException || e is OperationCanceledException)
            {
            }
        }

        private async Task<PulledCard> Plan(AiSettings settings, Action<string> progress, CancellationToken cancel)
        {
            var slot = _pack.Current;
            var pulled = new PulledCard { Slot = slot.Index };
            if (slot.Duplicate != null)
            {
                pulled.Card = slot.Duplicate;
                pulled.Archetype = slot.Archetype;
                pulled.IsDuplicate = true;
                _pack.Accept(null);
                return pulled;
            }
            var forged = await _planner.Forge(slot.Request, settings, _pack.Archetypes, text => Report(progress, pulled, text), cancel);
            cancel.ThrowIfCancellationRequested();
            _pack.Accept(forged);
            pulled.Card = forged.Card;
            pulled.Archetype = forged.Archetype;
            pulled.IsNewArchetype = forged.IsNewArchetype;
            pulled.NewRace = forged.NewRace;
            pulled.Ideas = forged.Ideas;
            pulled.Notes = forged.Notes;
            pulled.Forged = forged;
            pulled.Concept = slot.Request.ArchetypeConcept ?? slot.Request.Inspiration;
            if (slot.EvolvesFrom != null) pulled.EvolvedFrom = _evolveBase;
            if (slot.EvolveCondition != null) _evolveBase = pulled;
            return pulled;
        }

        private static bool NeedsArt(PulledCard card, AiSettings settings) =>
            !card.IsDuplicate && !string.IsNullOrWhiteSpace(settings.NovelAiKey) && settings.DrawsInPack(card.Card.Rarity);

        private async Task Draw(PulledCard card, AiSettings settings, CancellationToken cancel)
        {
            try
            {
                string prompt = ArtPlanner.Allow(card.Draft.Prompt, _order.Flavor, out _);
                byte[] png = await _novelAi.Draw(settings, prompt, card.Draft.Negative, _random.Next(), cancel);
                card.Art = _shrink(png) ?? throw new AiException("NovelAI가 보낸 그림을 읽지 못했습니다.");
                card.ArtProblem = null;
            }
            catch (AiException e)
            {
                card.ArtProblem = e.Message;
            }
        }

        private static void Report(Action<string> progress, PulledCard card, string text) =>
            progress?.Invoke($"{card.Slot + 1}/{CardPack.Size} {text}");

        // ── 보관함에 넣기 ────────────────────────────────────────

        /// <summary>고른 카드를 보관함에 넣고 저장한다. 한 팩에 한 번만 된다.</summary>
        /// <exception cref="System.IO.IOException">보관함에는 넣었지만 파일로 저장하지 못했다. UnauthorizedAccessException도 같다.</exception>
        public KeepResult Keep(IEnumerable<PulledCard> picked, CardCollection collection, CollectionStore store, bool toDeck)
        {
            if (_isOpening || IsKept) throw new InvalidOperationException("열고 있거나 이미 넣은 팩입니다.");
            IsKept = true;
            var cards = picked.Distinct().OrderBy(c => c.Slot).ToList();
            var result = new KeepResult();
            int dust = collection.Dust;
            // 뒤 카드가 앞 카드의 종족을 이어 쓰므로, 앞 카드를 고르지 않아도 종족은 따라온다.
            var races = _cards.Select(c => c.NewRace).ToList();
            var art = new List<(string Id, byte[] File)>();
            foreach (var pulled in cards)
            {
                var kind = collection.Acquire(pulled.Card, pulled.Archetype, out var owned, races);
                (kind == Acquired.New ? result.Added : kind == Acquired.Copy ? result.Copied : result.Full).Add(owned);
                if (kind == Acquired.New && pulled.Art != null) art.Add((owned.Id, pulled.Art));
                if (toDeck && kind != Acquired.Full && collection.AddToDeck(owned)) result.InDeck++;
            }
            result.Dust = collection.Dust - dust;
            foreach (var card in result.Added.Where(c => c.EvolvesTo != null && collection.Cards.All(other => other.Name != c.EvolvesTo)))
            {
                // 진화형을 고르지 않았으면 없는 카드로 진화한다고 적혀 있게 된다.
                card.EvolvesTo = null;
                card.EvolveCondition = null;
            }
            foreach (var (id, file) in art) store.SaveArt(id, file);
            store.Save(collection.ToSave());
            return result;
        }
    }
}
