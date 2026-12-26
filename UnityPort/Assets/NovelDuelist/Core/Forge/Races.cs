using System.Collections.Generic;
using System.Linq;

namespace NovelDuelist.Core
{
    /// <summary>기본 종족 (원본 races.js). 건축물은 개체가 아니라 장소라 종족이 없다.</summary>
    public sealed class RaceSpec
    {
        public string Key;
        public string Name;

        /// <summary>그림에 넣을 태그. 성별은 여기서 정하지 않는다.</summary>
        public string[] ArtTags;

        /// <summary>소환수에서 뽑힐 가중치. 나머지 6은 종족 없음이다.</summary>
        internal int Weight;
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
            new RaceSpec { Key = "construct", Name = "기물", Weight = 9, ArtTags = new[] { "robot", "mechanical parts", "joints" } },
            new RaceSpec { Key = "fae", Name = "요정", Weight = 9, ArtTags = new[] { "fairy", "fairy wings", "pointy ears" } },
            new RaceSpec { Key = "aberration", Name = "이형", Weight = 9, ArtTags = new[] { "monster", "extra eyes", "amorphous" } },
            new RaceSpec { Key = "dragon", Name = "용족", Weight = 8, ArtTags = new[] { "dragon horns", "dragon tail", "scales" } },
        };

        public static RaceSpec Get(string key) => All.FirstOrDefault(r => r.Key == key);
    }
}
