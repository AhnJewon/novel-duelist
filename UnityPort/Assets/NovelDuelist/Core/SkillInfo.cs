using System;
using System.Linq;

namespace NovelDuelist.Core
{
    /// <summary>스킬에 어떤 효과가 켜져 있는지, 그 크기가 얼마인지 읽는다 (효과 표는 EffectCatalog).</summary>
    public static class SkillInfo
    {
        private const int MaxActivatedUses = 2;
        private const double LightEffectUnits = 0.5;

        /// <summary>기동 효과를 한 턴에 몇 번 쓸 수 있는가. 대가 없는 가벼운 효과 하나짜리만 두 번이다.</summary>
        public static int ActivatedUsesPerTurn(Skill activated)
        {
            if (activated == null) return 0;
            return IsLight(activated) ? MaxActivatedUses : 1;
        }

        /// <summary>피해 경감이 이어지는 턴 수. 카드에 적혀 있지 않으면 2턴이다.</summary>
        public static int ReductionTurns(Skill skill) => skill.ReductionTurns > 0 ? skill.ReductionTurns : 2;

        private static bool IsLight(Skill s)
        {
            if (ActivationCost.Read(s) != ActivationCostKind.None) return false;
            var effects = EffectCatalog.ActiveIn(s).ToList();
            return effects.Count == 1 && effects[0].Units != null && effects[0].Units(s) <= LightEffectUnits;
        }

        /// <summary>함정의 "특정 키워드를 가진 카드" 조건이 쓰는 이름으로 스킬을 조회한다.</summary>
        public static bool HasField(Skill s, string key)
        {
            if (s == null) return false;
            switch (key)
            {
                case "statusEffect": return s.HasStatus;
                case "damage": return s.Damage > 0;
                case "shield": return s.Shield > 0;
                case "heal": return s.Heal > 0;
                case "drawCards": return s.DrawCards > 0;
                case "manaGain": return s.ManaGain > 0;
                case "multiHit": return s.MultiHit > 0;
                case "critChance": return s.CritChance > 0;
                case "lifestealPercent": return s.LifestealPercent > 0;
                case "executeThreshold": return s.ExecuteThreshold > 0;
                case "pierceShield": return s.PierceShield;
                case "directAttack": return s.DirectAttack;
                case "isAoeSpell": return s.IsAoeSpell;
                case "doubleCastNext": return s.DoubleCastNext;
                case "invulnerableTurns": return s.InvulnerableTurns > 0;
                case "damageReduction": return s.DamageReduction > 0;
                case "thornsPercent": return s.ThornsPercent > 0;
                case "maxHpGain": return s.MaxHpGain > 0;
                case "attackDown": return s.AttackDown > 0;
                case "silence": return s.Silence;
                case "destroy": return s.Destroy > 0;
                case "destroyStructure": return s.DestroyStructure > 0;
                case "disableStructure": return s.DisableStructure > 0;
                case "discardCard": return s.DiscardCard;
                case "searchDeck": return s.SearchDeck > 0;
                case "summonToken": return s.SummonToken > 0;
                case "evolve": return s.Evolve > 0;
                case "transform": return s.Transform > 0;
                case "elementShift": return s.ElementShift > 0;
                case "fuseSummon": return s.FuseSummon > 0;
                default: return false;
            }
        }
    }

    public enum ActivationCostKind { None, DiscardHand, SacrificeMinion, SacrificeStructure, PayHp }

    public static class ActivationCost
    {
        public static ActivationCostKind Read(Skill skill)
        {
            switch (skill?.ActivationCost)
            {
                case "discardHand": return ActivationCostKind.DiscardHand;
                case "sacrificeMinion": return ActivationCostKind.SacrificeMinion;
                case "sacrificeStructure": return ActivationCostKind.SacrificeStructure;
                case "payHp": return ActivationCostKind.PayHp;
                default: return ActivationCostKind.None;
            }
        }

        /// <summary>대가를 치르는 효과는 그만큼 싸게 담을 수 있다.</summary>
        public static double Discount(Skill skill)
        {
            switch (Read(skill))
            {
                case ActivationCostKind.DiscardHand: return 0.75;
                case ActivationCostKind.SacrificeMinion: return 0.6;
                case ActivationCostKind.SacrificeStructure: return 0.7;
                case ActivationCostKind.PayHp: return 0.8;
                default: return 1;
            }
        }

        public static string Describe(Skill skill)
        {
            switch (Read(skill))
            {
                case ActivationCostKind.DiscardHand: return "[비용: 손패 1장]";
                case ActivationCostKind.SacrificeMinion: return "[비용: 내 소환수 1체]";
                case ActivationCostKind.SacrificeStructure: return "[비용: 내 필드 1장]";
                case ActivationCostKind.PayHp: return $"[비용: 내 체력 {BattleRules.PayHpCost}]";
                default: return "";
            }
        }
    }

    public static class Elements
    {
        public static readonly string[] All = { "fire", "water", "lightning", "holy", "dark", "nature" };

        public static bool IsKnown(string element) => Array.IndexOf(All, element) >= 0;

        public static string NameOf(string element)
        {
            switch (element)
            {
                case "fire": return "불";
                case "water": return "물";
                case "lightning": return "번개";
                case "holy": return "신성";
                case "dark": return "암흑";
                case "nature": return "자연";
                default: return element ?? "";
            }
        }
    }
}
