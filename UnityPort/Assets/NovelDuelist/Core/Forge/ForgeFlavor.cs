using System;
using System.Collections.Generic;
using System.Linq;
using System.Text.RegularExpressions;

namespace NovelDuelist.Core
{
    /// <summary>
    /// 플레이버 팩이 카드 연성에 더하는 것: AI에게 줄 지시문과 그림 태그.
    /// 등급을 올린 팩은 그림에서 걸러 낼 낱말 목록을 반드시 갖고 있어야 하고, 없으면 그리지 않는다
    /// (원본 DECISIONS #129, #130).
    /// </summary>
    public sealed class ForgeFlavor
    {
        public sealed class Race
        {
            public string Name;
            public List<string> Tags;
        }

        private const string SafeRating = "safe";

        public static readonly ForgeFlavor None = new ForgeFlavor();

        /// <summary>카드를 기획하는 AI에게 덧붙이는 지시문</summary>
        public string Directive;

        /// <summary>그림의 등급. 적지 않으면 safe다.</summary>
        public string Rating;
        public List<string> Positive;
        public List<string> Negative;

        /// <summary>그림 프롬프트에서 걸러 낼 낱말. 무엇을 거르는지는 팩만 안다.</summary>
        public List<string> UnsafePositive;

        /// <summary>종족 키마다의 새 이름과 그림 태그</summary>
        public Dictionary<string, Race> Races;

        /// <summary>상태이상 종류마다의 새 이름. 화면에 쓰는 표를 함께 쓴다.</summary>
        public Dictionary<string, string> StatusNames { get; set; }

        public string NameOf(StatusSpec status) =>
            StatusNames.OrEmpty().TryGetValue(status.Type, out string name) && !string.IsNullOrEmpty(name) ? name : status.Name;

        public string NameOf(RaceSpec race) => Change(race)?.Name ?? race.Name;

        public IEnumerable<string> ArtTagsOf(RaceSpec race) => Change(race)?.Tags ?? (IEnumerable<string>)race.ArtTags;

        private Race Change(RaceSpec race) => Races.OrEmpty().TryGetValue(race.Key, out var change) ? change : null;

        // ── 그림 거르기 ──────────────────────────────────────────

        /// <summary>등급을 올리려면서 걸러 낼 낱말이 하나도 없는 팩. 그대로 그리면 아무것도 걸러지지 않는다.</summary>
        public bool LacksFilter => !IsSafe && !Terms().Any();

        /// <summary>태그 모델에 알릴 등급. 거를 수 없으면 등급을 올리지 않는다.</summary>
        public string TagRating => IsSafe || LacksFilter ? SafeRating : Rating;

        private bool IsSafe => string.IsNullOrEmpty(Rating) || Rating == SafeRating;

        /// <summary>
        /// 쉼표로 나눈 태그 가운데 걸러 낼 낱말이 든 것을 뺀다. 사람이 직접 고친 프롬프트도 보내기 직전에 여기를 지난다.
        /// </summary>
        /// <param name="removed">뺀 태그. 조용히 빼지 않고 화면에 알린다.</param>
        /// <exception cref="InvalidOperationException">거를 수 없으면 보내지 않는다.</exception>
        public string Filter(string prompt, out List<string> removed)
        {
            removed = new List<string>();
            if (IsSafe) return prompt;
            if (LacksFilter) throw new InvalidOperationException("플레이버 팩에 걸러 낼 낱말 목록이 없습니다.");

            var patterns = Terms().Select(t =>
                new Regex($@"(^|[^a-z0-9_]){string.Join(@"[\s_]+", t.Split(' ').Select(Regex.Escape))}([^a-z0-9_]|$)")).ToList();
            var kept = new List<string>();
            foreach (string raw in (prompt ?? "").Split(','))
            {
                string tag = raw.Trim();
                string plain = Normalize(Regex.Replace(tag, @"[{}\[\]()]", " "));
                if (plain.Length == 0) continue;
                (patterns.Any(p => p.IsMatch(plain)) ? removed : kept).Add(tag);
            }
            return string.Join(", ", kept);
        }

        private IEnumerable<string> Terms() =>
            (UnsafePositive ?? new List<string>()).Select(Normalize).Where(t => t.Length > 0);

        private static string Normalize(string text) => Regex.Replace((text ?? "").Replace('_', ' '), @"\s+", " ").Trim().ToLowerInvariant();
    }
}
