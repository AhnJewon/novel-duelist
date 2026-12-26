using System.Collections.Generic;

namespace NovelDuelist.Core
{
    /// <summary>끝날 때 다음 단계로 넘어가거나 토큰을 낳는 상태이상 (원본 status-cycles.js).</summary>
    public sealed class StatusCycle
    {
        public string Next;
        public int NextTurns;

        public string TokenName;
        public int Attack;
        public int Defense;
        public int Hp;
        public int HostDamage;
        public int BurstDamage;

        /// <summary>태어난 토큰이 숙주 편에 서는가 (공생). 아니면 상대편에 선다 (기생).</summary>
        public bool ToHostSide;

        /// <summary>자리가 없을 때 이만큼 기다린 뒤 숙주 안에서 터진다.</summary>
        public const int HoldTurns = 1;

        private static readonly Dictionary<string, StatusCycle> Table = new Dictionary<string, StatusCycle>
        {
            ["parasite"] = new StatusCycle { Next = "gestation", NextTurns = 2 },
            ["symbiosis"] = new StatusCycle { Next = "fruition", NextTurns = 2 },
            ["gestation"] = new StatusCycle { TokenName = "기생체", Attack = 6, Defense = 2, Hp = 12, HostDamage = 6, BurstDamage = 10 },
            ["fruition"] = new StatusCycle { TokenName = "공생체", Attack = 5, Defense = 2, Hp = 10, HostDamage = 4, BurstDamage = 6, ToHostSide = true },
        };

        public static StatusCycle Get(string type) =>
            type != null && Table.TryGetValue(type, out var cycle) ? cycle : null;

        public static bool IsCycle(string type) => Get(type) != null;
    }
}
