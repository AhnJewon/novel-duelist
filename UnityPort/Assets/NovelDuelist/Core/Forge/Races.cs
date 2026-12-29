using System;
using System.Collections.Generic;
using System.Linq;
using System.Text.RegularExpressions;

namespace NovelDuelist.Core
{
    /// <summary>종족 (원본 races.js, race-service.js). 건축물은 개체가 아니라 장소라 종족이 없다.</summary>
    public sealed class RaceSpec
    {
        public string Key;
        public string Name;

        /// <summary>그림에 넣을 태그. 성별은 여기서 정하지 않는다.</summary>
        public string[] ArtTags;

        /// <summary>소환수에서 뽑힐 가중치. 나머지 6은 종족 없음이다.</summary>
        internal int Weight = Races.CustomWeight;
    }

    public static class Races
    {
        public const int MaxPerCard = 2;

        public static readonly IReadOnlyList<RaceSpec> All = new[]
        {
            new RaceSpec { Key = "human", Name = "인간", Weight = 26, ArtTags = new[] { "human" } },
            new RaceSpec { Key = "beast", Name = "수인", Weight = 13, ArtTags = new[] { "animal ears", "tail", "furry" } },
            new RaceSpec { Key = "undead", Name = "망자", Weight = 10, ArtTags = new[] { "undead", "pale skin", "glowing eyes" } },
            new RaceSpec { Key = "demon", Name = "마족", Weight = 10, ArtTags = new[] { "demon horns", "demon tail", "pointy ears" } },
            new RaceSpec { Key = "construct", Name = "기물", Weight = 9, ArtTags = new[] { "mechanical parts", "joints" } },
            new RaceSpec { Key = "fae", Name = "요정", Weight = 9, ArtTags = new[] { "fairy", "fairy wings", "pointy ears" } },
            new RaceSpec { Key = "aberration", Name = "이형", Weight = 9, ArtTags = new[] { "monster", "extra eyes", "amorphous" } },
            new RaceSpec { Key = "dragon", Name = "용족", Weight = 8, ArtTags = new[] { "dragon horns", "dragon tail", "scales" } },
        };

        /// <summary>기본 종족과 새로 만든 종족을 더한 수의 상한. 종족이 끝없이 늘면 같은 종족끼리 맞물리는 연계가 터질 일이 없다.</summary>
        public const int MaxKinds = 24;
        public const int MaxNameLength = 8;

        internal const int CustomWeight = 6;
        private const int MaxTags = 5;
        private const double SameLookOverlap = 0.5;

        /// <summary>성별과 인물 수는 카드의 몸이 정한다. 종족이 정하면 남자 카드가 여자로 그려진다.</summary>
        private static readonly Regex PersonTag = new Regex(@"^(\d\+?(girl|boy)s?|solo|no humans|male|female|girl|boy|man|woman)$");

        /// <summary>기본 종족에서만 찾는다.</summary>
        public static RaceSpec Get(string key) => Find(key, null);

        /// <param name="custom">새로 만든 종족. 없으면 null이다.</param>
        /// <returns>모르는 종족이면 null.</returns>
        public static RaceSpec Find(string key, IEnumerable<RaceSpec> custom) => AllWith(custom).FirstOrDefault(r => r.Key == key);

        public static IEnumerable<RaceSpec> AllWith(IEnumerable<RaceSpec> custom) => All.Concat(custom ?? new RaceSpec[0]);

        /// <summary>
        /// AI가 제안한 종족을 쓸 수 있게 다듬는다. 사실상 같은 종족이 이미 있으면 그것을 돌려준다.
        /// </summary>
        /// <param name="wantedName">사람이 적은 이름. 적었으면 생김새가 비슷한 종족이 있어도 새로 만든다.</param>
        /// <returns>이름이나 그림 태그가 없어 종족이 될 수 없으면 null.</returns>
        public static RaceSpec Create(RaceSpec draft, string wantedName, IReadOnlyList<RaceSpec> custom, List<string> notes)
        {
            bool named = !string.IsNullOrWhiteSpace(wantedName);
            string name = CleanName(named ? wantedName : draft?.Name);
            if (name == null) return null;
            var known = AllWith(custom).ToList();
            string key = CleanKey(draft?.Key);
            var same = known.FirstOrDefault(r => Stem(r.Name) == Stem(name)) ?? (named ? null : known.FirstOrDefault(r => r.Key == key));
            if (same != null)
            {
                notes.Add($"같은 종족이 이미 있어 그것을 썼습니다: {same.Name}");
                return same;
            }
            var tags = CleanTags(draft?.ArtTags);
            if (tags.Length == 0) return null;
            var alike = known.OrderByDescending(r => Overlap(r.ArtTags, tags)).First();
            if (!named && Overlap(alike.ArtTags, tags) >= SameLookOverlap)
            {
                notes.Add($"생김새가 거의 같은 종족이 이미 있어 그것을 썼습니다: {name} → {alike.Name}");
                return alike;
            }
            if (known.Count >= MaxKinds)
            {
                notes.Add($"종족은 {MaxKinds}가지까지라 가장 비슷한 종족을 썼습니다: {name} → {alike.Name}");
                return alike;
            }
            string free = key ?? "race";
            for (int i = 2; known.Any(r => r.Key == free); i++) free = $"{key ?? "race"}_{i}";
            return new RaceSpec { Key = free, Name = name, ArtTags = tags };
        }

        private static string CleanName(string name)
        {
            string plain = Regex.Replace(name ?? "", @"[^\p{L}\p{N} ]", "").Trim();
            return plain.Length == 0 ? null : plain.Substring(0, Math.Min(MaxNameLength, plain.Length)).Trim();
        }

        private static string CleanKey(string key)
        {
            string plain = Regex.Replace((key ?? "").Trim().ToLowerInvariant().Replace(' ', '_'), "[^a-z0-9_]", "");
            return plain.Length < 3 ? null : plain.Substring(0, Math.Min(24, plain.Length));
        }

        /// <summary>"용족"과 "용"은 같은 말이다.</summary>
        private static string Stem(string name)
        {
            string plain = name.Replace(" ", "").ToLowerInvariant();
            string stem = Regex.Replace(plain, "(종족|족속|일족|족|류|인|계)$", "");
            return stem.Length > 0 ? stem : plain;
        }

        private static string[] CleanTags(IEnumerable<string> tags) => (tags ?? new string[0])
            .SelectMany(t => (t ?? "").Split(',')).Select(t => Regex.Replace(t.Replace('_', ' '), @"\s+", " ").Trim().ToLowerInvariant())
            // 그림을 그리는 쪽은 영어 태그만 알아듣는다.
            .Where(t => t.Length > 1 && t.All(c => c < 128) && !PersonTag.IsMatch(t)).Distinct().Take(MaxTags).ToArray();

        private static double Overlap(string[] a, string[] b)
        {
            int shared = a.Intersect(b).Count(), all = a.Union(b).Count();
            return all == 0 ? 0 : (double)shared / all;
        }
    }
}
