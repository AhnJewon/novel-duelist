using System.Collections.Generic;

namespace NovelDuelist.Core
{
    /// <summary>AI가 기획한 카드. 아직 규칙에 맞추지 않은 값이다.</summary>
    public sealed class CardPlan
    {
        public Card Card = new Card { Skill = new Skill() };

        /// <summary>그림에 무엇이 나오는지 적은 영어 구절.</summary>
        public string ArtSeeds;

        /// <summary>그림의 장소와 배경. 영어 구절이다.</summary>
        public string ArtPlace;

        /// <summary>그림의 구도와 동작. 영어 구절이다.</summary>
        public string ArtPose;

        /// <summary>그림에 나오는 인물이나 괴물의 수. 적지 않았으면 null이다.</summary>
        public int? Subjects;

        /// <summary>새 카드군과 사실상 같다고 AI가 고른, 이미 있는 카드군의 id.</summary>
        public string SameAs;

        /// <summary>AI가 제안한 새 카드군. 없으면 null이다.</summary>
        public Archetype NewArchetype;

        /// <summary>AI가 제안한 새 종족. 없으면 null이다.</summary>
        public RaceSpec NewRace;

        /// <summary>AI가 쓰고 싶어 했지만 게임에 없는 효과.</summary>
        public List<EffectIdea> Ideas = new List<EffectIdea>();
    }

    /// <summary>연성을 마친 카드. 확인 화면과 저장이 같은 것을 쓴다.</summary>
    public sealed class ForgedCard
    {
        public Card Card;
        public Archetype Archetype;
        public bool IsNewArchetype;
        public string ArtSeeds;
        public string ArtPlace;
        public string ArtPose;
        public int Subjects;

        /// <summary>이 카드와 함께 만든 종족. 카드를 저장할 때 보관함에 더한다. 만들지 않았으면 null이다.</summary>
        public RaceSpec NewRace;

        /// <summary>이 카드의 종족이 무엇인지. 새로 만든 종족은 아직 보관함에 없을 수 있다.</summary>
        internal List<RaceSpec> Races = new List<RaceSpec>();

        /// <summary>AI가 쓰고 싶어 했지만 게임에 없는 효과. 카드에는 들어 있지 않다.</summary>
        public List<EffectIdea> Ideas = new List<EffectIdea>();

        /// <summary>AI의 기획에서 무엇을 바꿨는가.</summary>
        public List<string> Notes = new List<string>();
    }
}
