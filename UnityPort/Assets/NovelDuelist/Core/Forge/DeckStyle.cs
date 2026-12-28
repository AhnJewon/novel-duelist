using System.Collections.Generic;
using System.Linq;

namespace NovelDuelist.Core
{
    /// <summary>카드군이 어떤 모양의 덱인가 (원본 archetype-identity.js의 ARCHETYPE_PLAYSTYLES).</summary>
    public sealed class DeckStyle
    {
        public string Key;
        public string Label;
        public string Summary;
        public string CostGuide;

        /// <summary>마나 1부터의 추첨 가중치에 곱한다. 기울일 뿐 0으로 만들지 않는다.</summary>
        internal double[] CostTilt;

        /// <summary>카드팩의 종류 추첨에 곱한다. 소환수, 주문, 건축물, 함정 순서다.</summary>
        internal double[] TypeTilt;

        /// <summary>이 덱 모양을 만드는 연계들.</summary>
        internal string[] Actions;

        public static readonly IReadOnlyList<DeckStyle> All = new[]
        {
            new DeckStyle
            {
                Key = "turtle", Label = "방어 버티기", Summary = "높은 체력과 방어막으로 버티다가 상대가 지쳤을 때 역습한다",
                CostGuide = "2~4 마나 중심. 공격력보다 체력과 방어력에 몰아준다", CostTilt = new[] { 0.7, 1.4, 1.4, 1.3, 0.8, 0.5 },
                TypeTilt = new[] { 0.85, 0.9, 2.6, 1.2 },
                Actions = new[] { "shieldHeal", "archetypeGuard", "vanguard", "shieldToBlade", "cleanse", "stockpile", "recycle" },
            },
            new DeckStyle
            {
                Key = "swarm", Label = "저코스트 전개", Summary = "1~3 마나 카드를 한 턴에 여러 장 뿌려 수로 밀어붙인다",
                CostGuide = "1~3 마나가 대부분이다", CostTilt = new[] { 2.2, 2.0, 1.3, 0.5, 0.25, 0.15 },
                TypeTilt = new[] { 1.35, 1.1, 0.3, 0.6 },
                Actions = new[] { "specialSummon", "draw", "doubleCast", "ephemeral" },
            },
            new DeckStyle
            {
                Key = "control", Label = "고코스트 장악", Summary = "한 장 한 장이 무겁고 강하다. 오래 버티며 후반에 압도한다",
                CostGuide = "4~6 마나 중심이다", CostTilt = new[] { 0.25, 0.45, 0.85, 1.7, 2.0, 2.2 },
                TypeTilt = new[] { 0.8, 1.5, 1.25, 1.15 },
                Actions = new[] { "manaCharge", "archetypeSalvage", "pact", "spread", "bury" },
            },
            new DeckStyle
            {
                Key = "ace", Label = "에이스 서포트", Summary = "강한 소환수 하나를 나머지 카드가 둘러싸고 지킨다",
                CostGuide = "에이스는 5~6 마나, 돕는 카드는 1~3 마나다", CostTilt = new[] { 1.4, 1.5, 1.2, 0.6, 1.5, 1.6 },
                TypeTilt = new[] { 1.15, 1.15, 1, 0.95 },
                Actions = new[] { "archetypeRally", "sacrificeStrike", "fusion", "evolve", "empower", "deckCast" },
            },
            new DeckStyle
            {
                Key = "burn", Label = "본체 직격", Summary = "상대 소환수를 무시하고 본체 체력을 직접 태운다",
                CostGuide = "1~4 마나. 피해 효율이 먼저다", CostTilt = new[] { 1.4, 1.5, 1.3, 1.1, 0.6, 0.35 },
                TypeTilt = new[] { 0.95, 2.2, 0.3, 0.9 },
                Actions = new[] { "chainDamage", "shieldBreak", "overload", "harvest", "discharge" },
            },
            new DeckStyle
            {
                Key = "toolbox", Label = "대응 함정", Summary = "상대의 수를 읽고 되받아친다. 상황마다 다른 해답을 꺼낸다",
                CostGuide = "2~4 마나 중심이다", CostTilt = new[] { 0.7, 1.3, 1.5, 1.4, 0.8, 0.45 },
                TypeTilt = new[] { 0.7, 1.2, 0.9, 3 },
                Actions = new[] { "freeze", "handDisrupt", "search", "plunder", "inflict", "transform", "echo", "stackDeck" },
            },
        };

        private static readonly DeckStyle Fallback = All.First(s => s.Key == "control");

        /// <summary>대표 연계가 덱의 모양을 정한다. 카드군이 없으면 가장 치우치지 않은 것을 쓴다.</summary>
        public static DeckStyle Of(Archetype archetype)
        {
            string action = archetype?.Combos.FirstOrDefault()?.Action;
            return All.FirstOrDefault(s => s.Actions.Contains(action)) ?? Fallback;
        }
    }
}
