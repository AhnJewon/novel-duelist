using System;
using System.Collections.Generic;
using System.Linq;

namespace NovelDuelist.Core
{
    /// <summary>카드 효과 하나의 값과 크기.</summary>
    public sealed class EffectSpec
    {
        public string Key;
        public string Label;

        /// <summary>한 단위 크기일 때의 값. 단위보다 크면 비례해서 비싸진다.</summary>
        public double BaseCost;
        public string MinRarity;

        internal Func<Skill, bool> IsOn;
        internal Action<Skill> Clear;

        /// <summary>크기를 단위로 환산한다. 크기 개념이 없는 효과는 null이다.</summary>
        internal Func<Skill, double> Units;

        /// <summary>수치를 조금씩 깎을 수 있는 효과만 갖는다.</summary>
        internal Func<Skill, double> Read;
        internal Action<Skill, double> Write;
        internal bool IsRatio;

        internal double CostIn(Skill skill)
        {
            double cost = Units == null ? BaseCost : BaseCost * Math.Max(1, Units(skill));
            return Key == "statusEffect" && EffectCatalog.SticksToBody(skill) ? cost * EffectCatalog.BodyStatusMultiplier : cost;
        }
    }

    /// <summary>
    /// 구현된 효과의 표 (원본 config.js의 EFFECT_COSTS, EFFECT_MAGNITUDE).
    /// 새 효과는 여기 등록해야 예산에 잡힌다. 순서는 원본과 같아야 한다. 값이 같을 때 앞의 것을 먼저 깎는다.
    /// </summary>
    public static class EffectCatalog
    {
        internal const double BodyStatusMultiplier = 2.5;
        public const string TrapTrigger = "trapTrigger";

        public static readonly IReadOnlyList<EffectSpec> All = new[]
        {
            Amount("damage", "피해", 1, "common", s => s.Damage, (s, v) => s.Damage = v, s => s.Damage * Math.Max(1, s.MultiHit) / 10.0),
            Amount("shield", "방어막", 1, "common", s => s.Shield, (s, v) => s.Shield = v, s => s.Shield / 8.0),
            Amount("heal", "치유", 1, "common", s => s.Heal, (s, v) => s.Heal = v, s => s.Heal / 8.0),
            Effect("statusEffect", "상태이상", 2, "common", s => s.HasStatus, s => s.StatusEffect = null,
                s => s.StatusEffect.Value * Math.Max(1, s.StatusEffect.Duration) / 16.0),
            Amount("drawCards", "드로우", 2, "rare", s => s.DrawCards, (s, v) => s.DrawCards = v, s => s.DrawCards / 1.5),
            Amount("manaGain", "마나 수급", 2, "rare", s => s.ManaGain, (s, v) => s.ManaGain = v, s => s.ManaGain / 1.5),
            Effect("multiHit", "연타", 2, "rare", s => s.MultiHit > 1, s => s.MultiHit = 1),
            Ratio("critChance", "치명타", 2, "rare", s => s.CritChance, (s, v) => s.CritChance = v, 35),
            Effect("passiveEffect", "지속 패시브", 3, "rare", s => s.PassiveEffect != null && s.PassiveEffect.HasPerTurn, ClearPerTurn,
                s => (s.PassiveEffect.ManaPerTurn * 8 + s.PassiveEffect.EndTurnShield + s.PassiveEffect.EndTurnAoeShield
                    + s.PassiveEffect.EndTurnAoeHeal) / 12.0),
            Effect("aura", "전장 오라", 2, "common", s => s.PassiveEffect?.Aura != null, ClearAura,
                s => (s.PassiveEffect.Aura.AttackBonus + s.PassiveEffect.Aura.DefenseBonus
                    + s.PassiveEffect.Aura.DamageReduction / 8.0) / 2.5),
            Effect("directAttack", "직접 공격", 3, "rare", s => s.DirectAttack, s => s.DirectAttack = false),
            Effect("isAoeSpell", "광역", 3, "rare", s => s.IsAoeSpell, s => s.IsAoeSpell = false),
            Ratio("lifestealPercent", "흡혈", 3, "rare", s => s.LifestealPercent, (s, v) => s.LifestealPercent = v, 35),
            Effect("pierceShield", "실드 관통", 3, "rare", s => s.PierceShield, s => s.PierceShield = false),
            Ratio("executeThreshold", "처형", 4, "epic", s => s.ExecuteThreshold, (s, v) => s.ExecuteThreshold = v, 25),
            Effect("doubleCastNext", "더블캐스트", 4, "epic", s => s.DoubleCastNext, s => s.DoubleCastNext = false),
            Count("destroy", "파괴", 5, "epic", s => s.Destroy, (s, v) => s.Destroy = v),
            Count("destroyStructure", "필드 파괴", 2, "common", s => s.DestroyStructure, (s, v) => s.DestroyStructure = v),
            Count("disableStructure", "필드 무효화", 2, "common", s => s.DisableStructure, (s, v) => s.DisableStructure = v),
            Effect("fuseSummon", "융합 소환", 3, "rare", s => s.FuseSummon > 0, s => s.FuseSummon = 0),
            Count("evolve", "진화", 3, "rare", s => s.Evolve, (s, v) => s.Evolve = v),
            Count("transform", "변신", 3, "rare", s => s.Transform, (s, v) => s.Transform = v),
            Count("elementShift", "속성 변경", 2, "common", s => s.ElementShift, (s, v) => s.ElementShift = v),
            Count("searchDeck", "덱 서치", 3, "rare", s => s.SearchDeck, (s, v) => s.SearchDeck = v),
            Effect("discardCard", "패 파기", 2, "rare", s => s.DiscardCard, s => s.DiscardCard = false),
            Count("summonToken", "토큰 소환", 3, "rare", s => s.SummonToken, (s, v) => s.SummonToken = v),
            Effect(TrapTrigger, "함정 발동조건", 0, "common", s => !string.IsNullOrEmpty(s.TrapTrigger), s => s.TrapTrigger = null),
            Amount("damageReduction", "피해 경감", 2, "rare", s => s.DamageReduction, (s, v) => s.DamageReduction = v, s => s.DamageReduction / 20.0),
            Ratio("thornsPercent", "가시 반사", 3, "rare", s => s.ThornsPercent, (s, v) => s.ThornsPercent = v, 15),
            Amount("maxHpGain", "최대 체력 증가", 3, "rare", s => s.MaxHpGain, (s, v) => s.MaxHpGain = v, s => s.MaxHpGain / 5.0),
            Amount("attackDown", "공격력 약화", 2, "rare", s => s.AttackDown, (s, v) => s.AttackDown = v, s => s.AttackDown / 3.0),
            Effect("silence", "효과 무효화", 3, "epic", s => s.Silence, s => s.Silence = false),
            Count("invulnerableTurns", "무적", 5, "legendary", s => s.InvulnerableTurns, (s, v) => s.InvulnerableTurns = v),
        };

        public static IEnumerable<EffectSpec> ActiveIn(Skill skill) => All.Where(e => e.IsOn(skill));

        /// <summary>켜진 효과 가운데 함정 발동조건을 뺀 것. 조건은 능력이 아니다.</summary>
        public static IEnumerable<EffectSpec> AbilitiesIn(Skill skill) => ActiveIn(skill).Where(e => e.Key != TrapTrigger);

        /// <summary>소환수에게만 걸리던 지속 피해를 본체에 거는 카드인가. 막을 방법이 없어 훨씬 비싸다.</summary>
        internal static bool SticksToBody(Skill skill)
        {
            if (!skill.BodyStatus || !skill.HasStatus) return false;
            var spec = StatusCatalog.Get(skill.StatusEffect.Type);
            return spec != null && spec.EntityOnly && !IsBlockedOnBody(spec);
        }

        /// <summary>본체에는 걸리지 않거나, 걸려도 아무 일이 없는 상태이상인가.</summary>
        internal static bool IsBlockedOnBody(StatusSpec spec) =>
            spec.BlocksTurn || spec.MeaninglessOnBody || StatusCycle.IsCycle(spec.Type);

        private static EffectSpec Effect(string key, string label, double cost, string minRarity,
            Func<Skill, bool> isOn, Action<Skill> clear, Func<Skill, double> units = null) =>
            new EffectSpec { Key = key, Label = label, BaseCost = cost, MinRarity = minRarity, IsOn = isOn, Clear = clear, Units = units };

        private static EffectSpec Amount(string key, string label, double cost, string minRarity,
            Func<Skill, int> get, Action<Skill, int> set, Func<Skill, double> units) =>
            new EffectSpec
            {
                Key = key, Label = label, BaseCost = cost, MinRarity = minRarity, Units = units,
                IsOn = s => get(s) > 0, Clear = s => set(s, 0), Read = s => get(s), Write = (s, v) => set(s, (int)v),
            };

        private static EffectSpec Count(string key, string label, double cost, string minRarity, Func<Skill, int> get, Action<Skill, int> set) =>
            Amount(key, label, cost, minRarity, get, set, s => get(s));

        private static EffectSpec Ratio(string key, string label, double cost, string minRarity,
            Func<Skill, double> get, Action<Skill, double> set, double percentPerUnit) =>
            new EffectSpec
            {
                Key = key, Label = label, BaseCost = cost, MinRarity = minRarity, Units = s => get(s) * 100 / percentPerUnit,
                IsOn = s => get(s) > 0, Clear = s => set(s, 0), Read = get, Write = set, IsRatio = true,
            };

        private static void ClearPerTurn(Skill skill) =>
            skill.PassiveEffect = skill.PassiveEffect.Aura == null ? null : new PassiveEffect { Aura = skill.PassiveEffect.Aura };

        private static void ClearAura(Skill skill)
        {
            skill.PassiveEffect.Aura = null;
            if (!skill.PassiveEffect.HasPerTurn) skill.PassiveEffect = null;
        }
    }
}
