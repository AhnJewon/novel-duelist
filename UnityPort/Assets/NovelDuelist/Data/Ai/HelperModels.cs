using System;
using System.Collections.Generic;
using System.Linq;
using System.Net.Http;
using System.Threading;
using System.Threading.Tasks;
using Newtonsoft.Json.Linq;
using NovelDuelist.Core;

namespace NovelDuelist.Data
{
    /// <summary>
    /// 카드 기획을 돕는 작은 모델 둘 (원본 tag-slm.js, embedding-service.js). TIPO는 그림 태그와 작가를, bge-m3는 비슷한 카드군을 찾는다.
    /// 기획 AI를 클라우드로 바꿔도 이 둘은 늘 내 컴퓨터에서 돈다. 없어도 게임은 돌아가야 하므로 부르는 쪽이 AiException을 받아 넘긴다.
    /// </summary>
    public sealed class HelperModels
    {
        public const string DefaultUrl = "http://127.0.0.1:8080/v1";
        public const string Tipo = "tipo";
        public const string Embedding = "bge-m3";

        /// <summary>
        /// 이만큼 비슷하고 속성이 같으면 같은 카드군이다. 원본이 bge-m3로 재어 정한 값이다.
        /// 속성을 먼저 보지 않으면 "화염 기사단"과 "서리 기사단"이 한 카드군이 된다.
        /// </summary>
        private const double SameArchetype = 0.72;

        /// <summary>셋 가운데 하나는 빈칸이거나 이름이 아니다. 한 번 묻는 데 1초도 걸리지 않는다.</summary>
        private const int ArtistAttempts = 3;

        private static readonly TimeSpan ListTimeout = TimeSpan.FromSeconds(5);

        /// <summary>처음 부를 때는 모델을 올리는 시간이 든다.</summary>
        private static readonly TimeSpan AskTimeout = TimeSpan.FromSeconds(60);

        private readonly HttpClient _http;

        public HelperModels(HttpClient http)
        {
            _http = http;
        }

        /// <summary>글을 쓰지 못해 기획 AI로 고를 수 없는 모델인가.</summary>
        public static bool IsHelper(string model) =>
            model.StartsWith(Tipo, StringComparison.OrdinalIgnoreCase) || model.StartsWith("bge-", StringComparison.OrdinalIgnoreCase);

        // ── 그림 태그 ────────────────────────────────────────────

        public sealed class TagIdeas
        {
            public List<string> Tags;
            public List<string> Unwanted;

            /// <summary>카드에 어울리는 작가. 고르게 하지 않았거나 쓸 만한 이름이 없으면 null이다.</summary>
            public string Artist;
        }

        public async Task<TagIdeas> SuggestTags(string url, IReadOnlyCollection<string> scenery, string concept, string rating, bool wantsArtist,
            CancellationToken cancel)
        {
            await Require(url, Tipo, cancel);
            var ideas = new TagIdeas();
            string answer = await Continue(url, TagModel.ExpandPrompt(scenery, rating), 0.9, 0.95, 80, 256, null, cancel);
            ideas.Tags = TagModel.Clean(answer, scenery, concept, out ideas.Unwanted);
            // 온도를 낮춰 흔한 작가가 나오게 한다. 드문 이름은 깨진 글자이거나 NovelAI가 모른다.
            for (int i = 0; wantsArtist && ideas.Artist == null && i < ArtistAttempts; i++)
                ideas.Artist = TagModel.CleanArtist(await Continue(url, TagModel.ArtistPrompt(scenery.Concat(ideas.Tags), rating), 0.7, 0.9, 40, 24,
                    new JArray("\n", "<|"), cancel));
            return ideas;
        }

        private async Task<string> Continue(string url, string prompt, double temperature, double topP, int topK, int maxTokens, JArray stop,
            CancellationToken cancel)
        {
            var body = new JObject
            {
                ["model"] = Tipo, ["prompt"] = prompt, ["temperature"] = temperature, ["top_p"] = topP, ["top_k"] = topK, ["max_tokens"] = maxTokens,
            };
            if (stop != null) body["stop"] = stop;
            var json = await Send(AiTransport.Post(Trim(url) + "/completions", body), Tipo, AskTimeout, cancel);
            return (string)json.SelectToken("choices[0].text");
        }

        // ── 비슷한 카드군 ────────────────────────────────────────

        /// <returns>뜻이 거의 같은 카드군. 없으면 null.</returns>
        public async Task<Archetype> FindSimilar(string url, Archetype draft, string element, IEnumerable<Archetype> archetypes, CancellationToken cancel)
        {
            var rivals = archetypes.Where(a => a.Element == element || (a.Elements != null && a.Elements.Contains(element))).ToList();
            if (rivals.Count == 0) return null;
            await Require(url, Embedding, cancel);
            var body = new JObject
            {
                ["model"] = Embedding,
                ["input"] = new JArray(new[] { draft }.Concat(rivals).Select(a => Describe(a, element))),
            };
            var json = await Send(AiTransport.Post(Trim(url) + "/embeddings", body), Embedding, AskTimeout, cancel);
            var vectors = (json["data"] as JArray ?? new JArray()).OrderBy(d => (int?)d["index"] ?? 0)
                .Select(d => d["embedding"]?.ToObject<double[]>()).ToList();
            if (vectors.Count != rivals.Count + 1 || vectors.Any(v => v == null || v.Length != vectors[0].Length))
                throw new AiException($"{Embedding}의 답을 읽지 못했습니다.");
            var (best, similarity) = rivals.Select((a, i) => (a, Cosine(vectors[0], vectors[i + 1]))).OrderByDescending(r => r.Item2).First();
            return similarity >= SameArchetype ? best : null;
        }

        /// <summary>기준값을 잴 때와 같은 글이어야 한다. 글이 달라지면 SameArchetype도 다시 재야 한다.</summary>
        private static string Describe(Archetype a, string element) =>
            string.Join(" / ", new[] { a.Name, a.Keyword ?? a.Keywords.FirstOrDefault(), element, a.Combos.FirstOrDefault()?.Action, a.Concept ?? a.Description }
                .Where(t => !string.IsNullOrWhiteSpace(t)));

        private static double Cosine(double[] a, double[] b)
        {
            double Dot(double[] x, double[] y) => x.Zip(y, (p, q) => p * q).Sum();
            double size = Math.Sqrt(Dot(a, a) * Dot(b, b));
            return size == 0 ? 0 : Dot(a, b) / size;
        }

        // ── 통신 ─────────────────────────────────────────────────

        /// <summary>
        /// 모델이 있는지 먼저 본다. 모델 하나만 켠 llama-server는 이름을 보지 않고 답해서, 묻지 않으면 큰 모델이 태그를 한참 이어 쓴다.
        /// </summary>
        private async Task Require(string url, string model, CancellationToken cancel)
        {
            var json = await Send(AiTransport.Get(Trim(url) + "/models"), model, ListTimeout, cancel);
            if (!(json["data"] as JArray ?? new JArray()).Any(m => (string)m["id"] == model))
                throw new AiException($"{Trim(url)}에 {model} 모델이 없습니다.");
        }

        private async Task<JObject> Send(HttpRequestMessage request, string who, TimeSpan timeout, CancellationToken cancel)
        {
            using (var limit = CancellationTokenSource.CreateLinkedTokenSource(cancel))
            {
                limit.CancelAfter(timeout);
                try
                {
                    return await AiTransport.SendForJson(_http, request, who, limit.Token);
                }
                catch (OperationCanceledException e) when (!cancel.IsCancellationRequested)
                {
                    throw new AiException($"{who}가 제때 답하지 않았습니다.", 0, e);
                }
            }
        }

        private static string Trim(string url) => (string.IsNullOrWhiteSpace(url) ? DefaultUrl : url.Trim()).TrimEnd('/');
    }
}
