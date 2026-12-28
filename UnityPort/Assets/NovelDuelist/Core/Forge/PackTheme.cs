using System.Collections.Generic;
using System.Linq;

namespace NovelDuelist.Core
{
    /// <summary>
    /// 카드팩의 종류 (원본 card-pack.js의 PACK_THEMES, THEME_CONCEPTS).
    /// 이름, 설명, 소재는 글만 고치면 된다. 화면과 추첨은 이 표를 읽는다.
    /// </summary>
    public sealed class PackTheme
    {
        public string Key;
        public string Name;
        public string Description;
        public string[] Elements;

        /// <summary>어느 카드군을 뽑을지 사람이 고르는 팩인가.</summary>
        public bool PicksArchetype;

        /// <summary>
        /// 카드 종류마다의 소재. 카드군이 없는 카드에만 참고로 준다. 카드군이 있으면 그 카드군의 세계가 먼저다.
        /// 여러 속성을 다루는 팩은 비워 둔다. 팩 이름을 소재로 주면 "차원"으로 시작하는 카드만 나온다(원본 DECISIONS #102).
        /// </summary>
        public Dictionary<string, string[]> Inspirations = new Dictionary<string, string[]>();

        public static readonly IReadOnlyList<PackTheme> All = new[]
        {
            new PackTheme
            {
                Key = "fire_dark", Name = "칠흑의 화염", Description = "불과 어둠의 소환수와 공격 주문이 나옵니다.",
                Elements = new[] { "fire", "dark" },
                Inspirations = new Dictionary<string, string[]>
                {
                    [CardTypes.Unit] = new[] { "검은 불꽃을 두른 용을 섬기는 검사", "그림자에 숨어 피를 마시는 귀족", "꺼지지 않는 숯불을 품은 사냥개" },
                    [CardTypes.Spell] = new[] { "하늘에서 떨어지는 불의 심판", "영혼을 거두는 검은 낫질", "피로 불을 지피는 의식" },
                    [CardTypes.Structure] = new[] { "심연의 마왕을 모신 제단", "쉬지 않고 타오르는 포탑", "재로 뒤덮인 화산 분지" },
                    [CardTypes.Trap] = new[] { "발목을 휘감는 불의 올가미", "어둠 속에서 등을 찌르는 배신", "불씨가 숨겨진 폐허" },
                },
            },
            new PackTheme
            {
                Key = "water_holy", Name = "서리와 성역", Description = "얼려서 묶고 빛으로 지키는 카드가 나옵니다.",
                Elements = new[] { "water", "holy" },
                Inspirations = new Dictionary<string, string[]>
                {
                    [CardTypes.Unit] = new[] { "서리 궁전을 다스리는 여왕", "성역의 문을 지키는 천사", "빙하 밑에서 잠을 깬 거북" },
                    [CardTypes.Spell] = new[] { "모든 것을 멈추는 눈보라", "상처를 씻는 새벽빛", "밀물을 불러오는 성가" },
                    [CardTypes.Structure] = new[] { "시간을 되돌리는 빛의 신전", "상처를 씻어 주는 샘", "얼음으로 쌓은 요새" },
                    [CardTypes.Trap] = new[] { "얼어붙은 심판의 봉인", "성역을 침범한 자를 묶는 사슬", "발밑에서 갈라지는 얇은 얼음" },
                },
            },
            new PackTheme
            {
                Key = "lightning_nature", Name = "천둥과 대자연", Description = "번개의 연타와 숲의 성장, 맹독이 나옵니다.",
                Elements = new[] { "lightning", "nature" },
                Inspirations = new Dictionary<string, string[]>
                {
                    [CardTypes.Unit] = new[] { "벼락의 창을 든 여전사", "독화살을 겨누는 숲의 궁수", "이끼로 뒤덮인 바위 거인" },
                    [CardTypes.Spell] = new[] { "숲을 가로지르는 번개 폭풍", "하룻밤에 자라나는 숲", "맹독 꽃가루를 실은 바람" },
                    [CardTypes.Structure] = new[] { "마나가 맺히는 세계수의 뿌리", "번개를 모으는 첨탑", "폭풍이 멎지 않는 고원" },
                    [CardTypes.Trap] = new[] { "가시덩굴에 숨은 매복", "침입자에게 내리치는 벼락", "밟으면 터지는 포자밭" },
                },
            },
            new PackTheme
            {
                Key = "allround", Name = "차원의 마스터", Description = "여섯 속성과 모든 종류의 카드가 고루 나옵니다.", Elements = Core.Elements.All,
            },
            new PackTheme
            {
                Key = "archetype_focus", Name = "카드군 집중", Description = "고른 카드군과 어느 덱에나 넣는 카드가 나옵니다. 새 카드군을 만들 수도 있습니다.",
                Elements = Core.Elements.All, PicksArchetype = true,
            },
        };

        public static PackTheme Get(string key) => All.FirstOrDefault(t => t.Key == key) ?? All.First(t => t.Key == "allround");
    }
}
