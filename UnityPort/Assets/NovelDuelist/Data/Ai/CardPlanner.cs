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
        private readonly LlmClient _llm;
        private readonly HelperModels _helpers;
        private readonly Random _random;

        public CardPlanner(HttpClient http, Random random = null)
        {
            _llm = new LlmClient(http);
            _helpers = new HelperModels(http);
            _random = random ?? new Random();
        }

        /// <param name="progress">지금 하는 일을 화면에 알린다.</param>
        public async Task<ForgedCard> Forge(ForgeRequest request, AiSettings settings, IReadOnlyList<Archetype> archetypes,
            Action<string> progress, CancellationToken cancel)
        {
            var target = settings.Target();
            var brief = DesignBrief.Roll(request, target.IsLarge, _random);
            string system = ForgePrompt.System(brief, archetypes, target.IsLarge);
            string user = ForgePrompt.User(brief);

            progress?.Invoke($"{target.Provider.Label}가 카드를 기획하고 있습니다…");
            var first = await _llm.Ask(target, system, user, cancel);
            var plan = PlanReader.Read(first.Text);
            var problems = Problems(plan, first, brief);
            if (problems.Count > 0)
            {
                progress?.Invoke("기획에서 어긋난 곳을 고쳐 달라고 하고 있습니다…");
                plan = await Revise(plan, problems, target, system, user, brief, cancel);
            }
            if (plan == null) throw new AiException("AI의 답에서 카드를 읽지 못했습니다. 다시 해 보거나 더 큰 모델을 써 보세요.");
            var similar = await FindSimilar(plan, request, settings, archetypes, cancel);
            return CardForge.Assemble(plan, brief, archetypes, $"custom-{DateTimeOffset.UtcNow.ToUnixTimeMilliseconds()}", _random, similar);
        }

        /// <summary>새 카드군이 이름만 다르고 뜻은 같은 것인지 본다. 비슷한 카드군이 불어나면 연계할 카드가 모이지 않는다.</summary>
        private async Task<Archetype> FindSimilar(CardPlan plan, ForgeRequest request, AiSettings settings, IReadOnlyList<Archetype> archetypes,
            CancellationToken cancel)
        {
            if (request.Affiliation != Affiliation.New || plan.NewArchetype == null || ArchetypeFactory.FindSame(plan.NewArchetype, archetypes) != null)
                return null;
            var same = archetypes.FirstOrDefault(a => a.Id == plan.SameAs);
            if (same != null) return same;
            try
            {
                return await _helpers.FindSimilar(settings.HelperUrl, plan.NewArchetype, request.Element ?? plan.Card.Element, archetypes, cancel);
            }
            catch (AiException)
            {
                // bge-m3가 없으면 이름과 키워드만으로 견준다.
                return null;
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
