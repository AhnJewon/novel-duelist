using System;
using System.Linq;

namespace NovelDuelist.Core
{
    /// <summary>
    /// 보스의 전술 성향 (원본 boss-forge.js의 BOSS_ARCHETYPES). 카드군과는 다른 축이다.
    /// 전투에서 달라지는 것은 체력과 방어막뿐이다. 원본의 설명에 적힌 필살기, 흡혈, 반사는 콤보와 함께 사라진 기능이라 옮기지 않았다.
    /// </summary>
    public sealed class BossStyle
    {
        public string Key { get; private set; }
        public string Name { get; private set; }

        /// <summary>고르는 칸 아래에 보일 말. 실제로 달라지는 것만 적는다.</summary>
        public string Description { get; private set; }

        /// <summary>AI에게 알려 줄 인상. 이름과 대사와 생김새에만 쓰인다.</summary>
        internal string Impression { get; private set; }
        public IntRange Hp { get; private set; }
        public int Shield { get; private set; }

        public static readonly BossStyle[] All =
        {
            new BossStyle
            {
                Key = "juggernaut", Name = "거수", Description = "체력이 가장 높고 방어막도 두껍다. 오래 걸리는 싸움이다.",
                Impression = "산처럼 거대하고 느리지만 멈추지 않는 존재", Hp = new IntRange(240, 360), Shield = 35,
            },
            new BossStyle
            {
                Key = "tactician", Name = "책략가", Description = "체력이 가장 낮다. 짧게 끝나는 싸움이다.",
                Impression = "몸은 약하지만 부하와 속임수로 상대를 농락하는 존재", Hp = new IntRange(120, 170), Shield = 15,
            },
            new BossStyle
            {
                Key = "berserker", Name = "광전사", Description = "방어막이 가장 얇고 체력은 중간이다.",
                Impression = "피에 굶주려 방어를 버리고 달려드는 존재", Hp = new IntRange(160, 220), Shield = 10,
            },
            new BossStyle
            {
                Key = "archmage", Name = "대마도사", Description = "체력은 중간이고 방어막이 조금 있다.",
                Impression = "원소를 마음대로 다루는 오만한 마법의 지배자", Hp = new IntRange(150, 210), Shield = 25,
            },
            new BossStyle
            {
                Key = "fortress", Name = "요새", Description = "체력과 방어막이 모두 높다.",
                Impression = "무너지지 않는 성벽 같은 수호자", Hp = new IntRange(190, 280), Shield = 30,
            },
        };

        /// <summary>모르는 키면 null이다.</summary>
        public static BossStyle Get(string key) => All.FirstOrDefault(s => s.Key == key);

        internal static BossStyle Pick(Random random) => All[random.Next(All.Length)];
    }
}
