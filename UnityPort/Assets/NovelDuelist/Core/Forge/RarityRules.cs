using System;
using System.Linq;

namespace NovelDuelist.Core
{
    public readonly struct IntRange
    {
        public readonly int Min;
        public readonly int Max;

        public IntRange(int min, int max)
        {
            Min = min;
            Max = max;
        }

        public override string ToString() => Min == Max ? $"{Min}" : $"{Min}~{Max}";

        /// <summary>아래쪽 끝은 두고 위쪽 끝만 낮춘다. 1이면 그대로, 0이면 아래쪽 끝 하나만 남는다.</summary>
        public IntRange Upto(double share) => new IntRange(Min, Min + (int)((Max - Min) * share));

        public int Clamp(int value) => Math.Min(Max, Math.Max(Min, value));
    }

    /// <summary>
    /// 등급별 수치 범위와 예산 (원본 config.js의 RARITY_BALANCE_CAPS, RARITY_POWER).
    /// 등급은 코스트를 가두지 않는다. 같은 코스트에서 얼마나 강한가만 정한다.
    /// </summary>
    public sealed class RarityRules
    {
        public string Key;
        public IntRange Attack;
        public IntRange Defense;
        public IntRange Hp;
        public IntRange Damage;
        public IntRange Shield;
        public IntRange Heal;
        public IntRange Buff;
        public double BaseBudget;
        public double BudgetPerMana;
        public int MaxCost;

        public int ClampCost(int cost) => new IntRange(1, MaxCost).Clamp(cost);

        /// <summary>약한 등급부터.</summary>
        public static readonly RarityRules[] All =
        {
            new RarityRules
            {
                Key = "common", Attack = new IntRange(6, 10), Defense = new IntRange(2, 6), Hp = new IntRange(14, 22),
                Damage = new IntRange(8, 12), Shield = new IntRange(6, 10), Heal = new IntRange(6, 10), Buff = new IntRange(1, 2),
                BaseBudget = 1.5, BudgetPerMana = 1.7, MaxCost = 5,
            },
            new RarityRules
            {
                Key = "rare", Attack = new IntRange(10, 15), Defense = new IntRange(4, 8), Hp = new IntRange(20, 28),
                Damage = new IntRange(12, 18), Shield = new IntRange(10, 16), Heal = new IntRange(10, 16), Buff = new IntRange(2, 3),
                BaseBudget = 2.2, BudgetPerMana = 2.0, MaxCost = 5,
            },
            new RarityRules
            {
                Key = "epic", Attack = new IntRange(14, 20), Defense = new IntRange(6, 12), Hp = new IntRange(26, 34),
                Damage = new IntRange(16, 24), Shield = new IntRange(14, 20), Heal = new IntRange(14, 22), Buff = new IntRange(3, 4),
                BaseBudget = 2.8, BudgetPerMana = 2.4, MaxCost = 6,
            },
            new RarityRules
            {
                Key = "legendary", Attack = new IntRange(18, 26), Defense = new IntRange(8, 14), Hp = new IntRange(30, 40),
                Damage = new IntRange(20, 28), Shield = new IntRange(18, 26), Heal = new IntRange(18, 26), Buff = new IntRange(4, 5),
                BaseBudget = 3.5, BudgetPerMana = 2.7, MaxCost = 6,
            },
        };

        /// <summary>모르는 등급은 커먼으로 본다.</summary>
        public static RarityRules Get(string rarity) => All.FirstOrDefault(r => r.Key == rarity) ?? All[0];

        public static int Rank(string rarity) => Array.IndexOf(All, Get(rarity));
    }
}
