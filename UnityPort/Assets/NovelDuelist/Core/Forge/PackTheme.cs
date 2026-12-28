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
                Key = "fire_dark", Name = "칠흑의 화염", Description = "재와 그림자 속에서 벼려 낸 불과 어둠의 팩입니다. 날카로운 소환수와 파괴적인 주문이 자주 나옵니다.",
                Elements = new[] { "fire", "dark" },
                Inspirations = new Dictionary<string, string[]>
                {
                    [CardTypes.Unit] = new[]
                    {
                        "검은 불꽃이 깃든 대검의 기사", "그림자 장막 뒤에 숨어 피를 탐하는 귀족", "꺼지지 않는 숯불을 심장에 품은 사냥개",
                        "화산재로 빚어 낸 붉은 갑주의 파수병", "밤안개 속에서 등불을 들고 영혼을 이끄는 뱃사공",
                    },
                    [CardTypes.Spell] = new[]
                    {
                        "하늘이 갈라지며 쏟아지는 유성의 심판", "혼을 베어 내는 검은 낫의 일격", "자신의 피를 제물로 불길을 키우는 비의",
                        "재로 변한 전장을 되살리는 암흑의 호령", "그림자가 적의 발밑에서 솟아오르는 기습",
                    },
                    [CardTypes.Structure] = new[]
                    {
                        "심연의 군주를 모신 검은 흑요석 제단", "쉬지 않고 불화살을 쏘아대는 용광로 포탑", "재와 유황이 가라앉지 않는 분화구 분지",
                        "꺼지지 않는 화롯불을 두른 밤의 성소", "연기와 쇳소리가 울리는 지하 대장간",
                    },
                    [CardTypes.Trap] = new[]
                    {
                        "발목을 감아 태워 버리는 잿빛 불의 올가미", "어둠 속에서 등을 노리는 계약자의 배신", "밟는 순간 불씨가 치솟는 무너진 폐허",
                        "꺼진 등불이 갑자기 터져 나오는 화약 함정", "피 냄새를 맡고 닫히는 쇠 덫",
                    },
                },
            },
            new PackTheme
            {
                Key = "water_holy", Name = "서리와 성역", Description = "얼어붙은 고요와 새벽빛이 깃든 물과 신성의 팩입니다. 적을 묶고 아군을 지키는 카드가 자주 나옵니다.",
                Elements = new[] { "water", "holy" },
                Inspirations = new Dictionary<string, string[]>
                {
                    [CardTypes.Unit] = new[]
                    {
                        "서리 궁전을 지키는 얼음 창병", "성역의 종탑을 수호하는 빛의 기사", "빙하 아래에서 깨어난 오래된 거북",
                        "새벽빛으로 상처를 감싸는 순례자", "파도 위로 은빛 활을 당기는 해안의 파수꾼",
                    },
                    [CardTypes.Spell] = new[]
                    {
                        "전장의 숨을 멈추게 하는 눈보라", "상처를 씻어 내는 새벽의 빛줄기", "밀물을 불러 적을 밀어내는 성가",
                        "맑은 종소리로 저주를 털어 내는 기도", "얼음 거울로 공격을 되돌리는 결계술",
                    },
                    [CardTypes.Structure] = new[]
                    {
                        "멈춘 시간을 품은 빛의 대성당", "맑은 물로 상처를 아물게 하는 성스러운 샘", "깎아지른 빙벽으로 쌓아 올린 요새",
                        "파도 소리가 울려 퍼지는 등대의 탑", "겨울 안개가 깃든 고요한 회랑",
                    },
                    [CardTypes.Trap] = new[]
                    {
                        "움직임을 얼려 버리는 심판의 봉인", "성역에 발을 들인 자를 휘감는 빛의 사슬", "발밑에서 갈라져 떨어지는 얇은 얼음",
                        "종이 울리며 적을 눈멀게 하는 성소 경계", "고요한 물결 아래 숨은 소용돌이",
                    },
                },
            },
            new PackTheme
            {
                Key = "lightning_nature", Name = "천둥과 대자연", Description = "번개가 스치는 숲과 살아 숨 쉬는 땅의 팩입니다. 빠른 연타와 성장, 맹독 카드가 자주 나옵니다.",
                Elements = new[] { "lightning", "nature" },
                Inspirations = new Dictionary<string, string[]>
                {
                    [CardTypes.Unit] = new[]
                    {
                        "벼락의 창을 꼬나쥔 하늘의 전사", "독화살을 먹인 숲의 사냥꾼", "이끼와 바위가 한 몸이 된 거인",
                        "구름 위에서 날갯짓으로 바람을 부르는 매", "뿌리 사이를 기어 다니는 가시 갑충",
                    },
                    [CardTypes.Spell] = new[]
                    {
                        "울창한 숲을 가로지르는 낙뢰 폭풍", "하룻밤 만에 덩굴이 솟아나는 급속 성장", "맹독 꽃가루를 흩뿌리는 계절풍",
                        "대지의 맥박으로 아군을 일으키는 공명", "먹구름을 끌어모아 내려치는 벼락 줄기",
                    },
                    [CardTypes.Structure] = new[]
                    {
                        "마나 이슬이 맺히는 고목의 뿌리", "먹구름에서 번개를 빨아들이는 피뢰 첨탑", "폭풍이 그치지 않는 바위 고원",
                        "빛나는 포자가 떠다니는 깊은 이끼 동굴", "바람결에 소리가 실리는 협곡의 돌문",
                    },
                    [CardTypes.Trap] = new[]
                    {
                        "가시덩굴 속에 몸을 숨긴 매복", "침입자의 정수리로 꽂히는 벼락 함정", "건드리면 터져 퍼지는 맹독 포자밭",
                        "감긴 덩굴이 발을 잡아끄는 숲길 올가미", "전류가 흘러넘치는 젖은 돌다리",
                    },
                },
            },
            new PackTheme
            {
                Key = "allround", Name = "만상의 서고", Description = "여섯 원소와 네 가지 카드 종류가 고루 담기는 기본 팩입니다. 뜻밖의 새 카드군을 만날 수도 있습니다.", Elements = Core.Elements.All,
            },
            new PackTheme
            {
                Key = "archetype_focus", Name = "카드군 집중", Description = "고른 카드군의 카드와 어느 덱에나 넣는 카드가 함께 나옵니다. 원하는 컨셉을 적어 새 카드군을 만들 수도 있습니다.",
                Elements = Core.Elements.All, PicksArchetype = true,
            },
        };

        public static PackTheme Get(string key) => All.FirstOrDefault(t => t.Key == key) ?? All.First(t => t.Key == "allround");
    }
}
