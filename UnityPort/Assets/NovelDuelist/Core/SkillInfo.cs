using System;
using System.Collections.Generic;

namespace NovelDuelist.Core
{
    /// <summary>스킬에 어떤 효과가 켜져 있는지, 그 크기가 얼마인지 읽는다 (원본 config.js의 EFFECT_COSTS / EFFECT_MAGNITUDE).</summary>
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

        private static bool IsLight(Skill s)
        {
            if (ActivationCost.Read(s) != ActivationCostKind.None) return false;
            var units = new List<double>(ActiveEffectUnits(s));
            return units.Count == 1 && units[0] <= LightEffectUnits;
        }

        /// <summary>켜진 효과마다 크기를 단위로 환산해 돌려준다. 크기 개념이 없는 효과는 무한대다(가볍다고 볼 수 없다).</summary>
        private static IEnumerable<double> ActiveEffectUnits(Skill s)
        {
            const double unscaled = double.PositiveInfinity;
            int hits = Math.Max(1, s.MultiHit);
            if (s.Damage > 0) yield return s.Damage * hits / 10.0;
            if (s.Shield > 0) yield return s.Shield / 8.0;
            if (s.Heal > 0) yield return s.Heal / 8.0;
            if (s.HasStatus) yield return s.StatusEffect.Value * Math.Max(1, s.StatusEffect.Duration) / 16.0;
            if (s.DrawCards > 0) yield return s.DrawCards / 1.5;
            if (s.ManaGain > 0) yield return s.ManaGain / 1.5;
            if (s.MultiHit > 1) yield return unscaled;
            if (s.CritChance > 0) yield return s.CritChance * 100 / 35;
            if (s.LifestealPercent > 0) yield return s.LifestealPercent * 100 / 35;
            if (s.ExecuteThreshold > 0) yield return s.ExecuteThreshold * 100 / 25;
            if (s.ThornsPercent > 0) yield return s.ThornsPercent * 100 / 15;
            if (s.DamageReduction > 0) yield return s.DamageReduction / 20.0;
            if (s.MaxHpGain > 0) yield return s.MaxHpGain / 5.0;
            if (s.AttackDown > 0) yield return s.AttackDown / 3.0;

            foreach (int count in new[] { s.Destroy, s.DestroyStructure, s.DisableStructure, s.Evolve, s.Transform, s.ElementShift, s.SearchDeck, s.SummonToken, s.InvulnerableTurns })
                if (count > 0) yield return count;

            if (s.DirectAttack) yield return unscaled;
            if (s.IsAoeSpell) yield return unscaled;
            if (s.PierceShield) yield return unscaled;
            if (s.DoubleCastNext) yield return unscaled;
            if (s.Silence) yield return unscaled;
            if (s.DiscardCard) yield return unscaled;
            if (s.FuseSummon > 0) yield return unscaled;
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
        public static bool IsKnown(string element)
        {
            switch (element)
            {
                case "fire":
                case "water":
                case "lightning":
                case "holy":
                case "dark":
                case "nature":
                    return true;
                default:
                    return false;
            }
        }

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
