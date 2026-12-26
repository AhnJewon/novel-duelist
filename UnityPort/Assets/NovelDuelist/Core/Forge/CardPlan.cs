using System.Collections.Generic;

namespace NovelDuelist.Core
{
    /// <summary>AI가 기획한 카드. 아직 규칙에 맞추지 않은 값이다.</summary>
    public sealed class CardPlan
    {
        public Card Card = new Card { Skill = new Skill() };

        /// <summary>그림에 무엇이 나오는지 적은 영어 구절.</summary>
        public string ArtSeeds;

        /// <summary>AI가 제안한 새 카드군. 없으면 null이다.</summary>
        public Archetype NewArchetype;
    }

    /// <summary>연성을 마친 카드. 확인 화면과 저장이 같은 것을 쓴다.</summary>
    public sealed class ForgedCard
    {
        public Card Card;
        public Archetype Archetype;
        public bool IsNewArchetype;
        public string ArtSeeds;
        public int Subjects;

        /// <summary>AI의 기획에서 무엇을 바꿨는가.</summary>
        public List<string> Notes = new List<string>();
    }
}
