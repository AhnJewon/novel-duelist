using System;
using System.Collections.Generic;
using System.Linq;
using System.Net.Http;
using System.Threading;
using System.Threading.Tasks;
using NovelDuelist.Core;

namespace NovelDuelist.Data
{
    /// <summary>사람의 주문을 받아 카드 한 장을 만든다. 저장은 하지 않는다.</summary>
    public sealed class CardPlanner
    {
        private static readonly object IdLock = new object();
        private static long _lastId;

        private readonly LlmClient _llm;
        private readonly Random _random;

        public CardPlanner(HttpClient http, Random random = null)
        {
            _llm = new LlmClient(http);
            _random = random ?? new Random();
        }

        /// <param name="progress">지금 하는 일을 화면에 알린다.</param>
        public async Task<ForgedCard> Forge(ForgeRequest request, AiSettings settings, IReadOnlyList<Archetype> archetypes,
            Action<string> progress, CancellationToken cancel)
        {
            var target = settings.Target();
            request = ForgeLinks.Complete(request, archetypes);
            var brief = DesignBrief.Roll(request, target.IsLarge, _random);
            string system = ForgePrompt.System(brief, archetypes, target.IsLarge);
            string user = ForgePrompt.User(brief);

            progress?.Invoke($"{target.Provider.Label}가 카드를 기획하고 있습니다…");
            var first = await _llm.Ask(target, system, user, cancel);
            var plan = PlanReader.Read(first.Text);
            var ideas = plan?.Ideas ?? new List<EffectIdea>();
            var problems = Problems(plan, first, brief);
            if (problems.Count > 0)
            {
                progress?.Invoke("기획에서 어긋난 곳을 고쳐 달라고 하고 있습니다…");
                plan = await Revise(plan, problems, target, system, user, brief, cancel);
            }
            if (plan == null) throw new AiException("AI의 답에서 카드를 읽지 못했습니다. 다시 해 보거나 더 큰 모델을 써 보세요.");
            // 다시 물어 버린 첫 답에도 AI가 쓰고 싶어 한 효과가 적혀 있다.
            plan.Ideas = ideas.Concat(plan.Ideas).GroupBy(i => i.Name).Select(same => same.First()).ToList();
            var similar = archetypes.FirstOrDefault(a => a.Id == plan.SameAs);
            return CardForge.Assemble(plan, brief, archetypes, NextId("custom"), _random, similar);
        }

        /// <summary>시각으로 만들되, 같은 순간에 만든 둘이 같은 id를 갖지 않게 한다.</summary>
        internal static string NextId(string prefix)
        {
            lock (IdLock)
            {
                _lastId = Math.Max(_lastId + 1, DateTimeOffset.UtcNow.ToUnixTimeMilliseconds());
                return $"{prefix}-{_lastId}";
            }
        }

        /// <summary>한 번만 다시 묻고 둘 가운데 나은 것을 쓴다. 두 번째 답이 늘 더 좋지는 않다.</summary>
        private async Task<CardPlan> Revise(CardPlan plan, List<string> problems, LlmTarget target, string system, string user,
            DesignBrief brief, CancellationToken cancel)
        {
            LlmAnswer second;
            try
            {
                second = await _llm.Ask(target, system, user + ForgePrompt.Retry(problems), cancel);
            }
            catch (AiException) when (plan != null)
            {
                return plan;
            }
            var revised = PlanReader.Read(second.Text);
            if (revised == null) return plan;
            return plan == null || Problems(revised, second, brief).Count <= problems.Count ? revised : plan;
        }

        private static List<string> Problems(CardPlan plan, LlmAnswer answer, DesignBrief brief)
        {
            if (plan == null) return new List<string> { "답을 JSON으로 읽을 수 없었다. 설명 없이 JSON 객체 하나만 출력하라." };
            var problems = PlanReview.FindProblems(plan, brief);
            if (answer.Truncated) problems.Add("답이 길어 도중에 끊겼다. 글을 짧게 써라.");
            return problems;
        }
    }
}
