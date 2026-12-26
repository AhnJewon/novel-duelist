using System.Collections.Generic;

namespace NovelDuelist.Core
{
    /// <summary>
    /// 플레이버 팩이 더하거나 바꾸는 상태이상 규칙 (원본 local-flavor.js의 applyPackToTables).
    /// 여기 있는 칸만 바꿀 수 있다. 전투 규칙과 카드의 값은 팩이 건드리지 못한다.
    /// </summary>
    public sealed class StatusRules
    {
        /// <summary>새 상태이상</summary>
        public Dictionary<string, StatusSpec> StatusEffects;

        /// <summary>기본 상태이상의 동작을 바꾼다.</summary>
        public Dictionary<string, StatusTweak> StatusTweaks;
        public Dictionary<string, CycleTweak> Cycles;
    }

    public sealed class StatusTweak
    {
        public string ForcedTarget;
        public OnHitGain OnHitGain;
    }

    /// <summary>적힌 칸만 바꾼다.</summary>
    public sealed class CycleTweak
    {
        public int? NextTurns;
        public BirthTweak Payoff;
    }

    public sealed class BirthTweak
    {
        public string TokenName;
        public string Element;
        public int? Attack;
        public int? Defense;
        public int? Hp;
        public int? HostDamage;
        public int? BurstDamage;
        public bool? ToHostSide;
    }

    internal static class DictionaryExtensions
    {
        /// <summary>팩은 사람이 손으로 적는 파일이라 칸이 통째로 빠져 있을 수 있다.</summary>
        public static Dictionary<string, T> OrEmpty<T>(this Dictionary<string, T> table) => table ?? new Dictionary<string, T>();
    }
}
