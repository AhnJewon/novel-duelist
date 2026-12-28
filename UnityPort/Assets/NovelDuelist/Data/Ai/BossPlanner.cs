using System;
using System.Collections.Generic;
using System.Net.Http;
using System.Threading;
using System.Threading.Tasks;
using Newtonsoft.Json.Linq;
using NovelDuelist.Core;

namespace NovelDuelist.Data
{
    /// <summary>사람의 주문을 받아 보스 하나를 만든다. 저장은 하지 않는다.</summary>
    public sealed class BossPlanner
    {
        private readonly LlmClient _llm;
        private readonly Random _random;

        public BossPlanner(HttpClient http, Random random = null)
        {
            _llm = new LlmClient(http);
            _random = random ?? new Random();
        }

        /// <param name="progress">지금 하는 일을 화면에 알린다.</param>
        /// <exception cref="AiException">보스를 기획하지 못했다.</exception>
        /// <exception cref="OperationCanceledException">사람이 멈췄다.</exception>
        public async Task<ForgedBoss> Forge(BossRequest request, AiSettings settings, Action<string> progress, CancellationToken cancel)
        {
            var target = settings.Target();
            var brief = BossBrief.Roll(request, _random);
            string system = BossPrompt.System(brief);
            string user = BossPrompt.User(brief);

            progress?.Invoke($"{target.Provider.Label}가 보스를 기획하고 있습니다…");
            var first = await _llm.Ask(target, system, user, cancel);
            var plan = Read(first.Text);
            var problems = Problems(plan, first, brief);
            if (problems.Count > 0)
            {
                progress?.Invoke("기획에서 어긋난 곳을 고쳐 달라고 하고 있습니다…");
                plan = await Revise(plan, problems, target, system, user, brief, cancel);
            }
            if (plan == null) throw new AiException("AI의 답에서 보스를 읽지 못했습니다. 다시 해 보거나 더 큰 모델을 써 보세요.");
            return Assemble(plan, brief);
        }

        /// <summary>AI에게 묻지 않고 고른 것과 기본값만으로 만든다. 모델이 없어도 보스를 만들 수 있다.</summary>
        public ForgedBoss WithoutAi(BossRequest request) => Assemble(new BossPlan(), BossBrief.Roll(request, _random));

        private ForgedBoss Assemble(BossPlan plan, BossBrief brief) =>
            BossForge.Assemble(plan, brief, CardPlanner.NextId(BossForge.IdPrefix), _random);

        /// <summary>한 번만 다시 묻고 둘 가운데 나은 것을 쓴다.</summary>
        private async Task<BossPlan> Revise(BossPlan plan, List<string> problems, LlmTarget target, string system, string user,
            BossBrief brief, CancellationToken cancel)
        {
            LlmAnswer second;
            try
            {
                second = await _llm.Ask(target, system, user + BossPrompt.Retry(problems), cancel);
            }
            catch (AiException) when (plan != null)
            {
                return plan;
            }
            var revised = Read(second.Text);
            if (revised == null) return plan;
            return plan == null || Problems(revised, second, brief).Count <= problems.Count ? revised : plan;
        }

        private static List<string> Problems(BossPlan plan, LlmAnswer answer, BossBrief brief)
        {
            if (plan == null) return new List<string> { "답을 JSON으로 읽을 수 없었다. 설명 없이 JSON 객체 하나만 출력하라." };
            var problems = BossForge.FindProblems(plan, brief);
            if (answer.Truncated) problems.Add("답이 길어 도중에 끊겼다. 글을 짧게 써라.");
            return problems;
        }

        /// <returns>보스를 읽을 수 없으면 null.</returns>
        internal static BossPlan Read(string answer)
        {
            var json = LenientJson.Find(answer, o => o["name"] != null && (o["dialogueOnStart"] != null || o["visualSeeds"] != null));
            if (json == null) return null;
            // 보스를 "boss" 안에 한 겹 더 감싸 적는 일이 있다.
            if (json["name"] == null && json["boss"] is JObject inner) json = inner;
            var plan = LenientJson.Fill(new BossPlan(), json);
            plan.ArtSeeds = PlanReader.Joined(json["visualSeeds"]);
            plan.ArtPlace = PlanReader.Joined(json["place"]);
            plan.ArtPose = PlanReader.Joined(json["pose"]);
            plan.Element = plan.Element?.Trim().ToLowerInvariant();
            plan.Sex = plan.Sex?.Trim().ToLowerInvariant();
            return plan;
        }
    }
}
